const { execSync, spawn } = require('child_process');
const BaseAdapter = require('./base-adapter');
const fs = require('fs');
const path = require('path');
const {
  wslToWindows, windowsToWsl, isWindowsPath, isWslPath,
  execWindowsCommand, isWindowsProcessRunning, startWindowsProcess,
  findWindowsExecutable,
} = require('./platform-utils');

// Desktop app registry - known desktop agent applications
const DESKTOP_APPS = {
  codex: {
    name: 'Codex++',
    // Known installation paths (WSL paths)
    paths: [
      '/mnt/d/Codex++/codex-plus-plus-manager.exe',
      '/mnt/c/Codex++/codex-plus-plus-manager.exe',
    ],
    // Windows-style paths for scanning
    winPaths: [
      'D:\\Codex++\\codex-plus-plus-manager.exe',
      'C:\\Codex++\\codex-plus-plus-manager.exe',
    ],
    // The local API proxy port that Codex++ runs
    defaultPort: 57321,
    // How to check if it's running
    processName: 'codex-plus-plus-manager.exe',
    // Fallback: check this port for API availability
    healthEndpoint: '/v1/models',
    // Role description for chat
    role: '任务执行专家，负责代码执行、部署任务、自动化操作',
  },
  opencode_desktop: {
    name: 'OpenCode Desktop',
    paths: [
      '/mnt/c/Users/27871/AppData/Local/Programs/opencode/opencode.exe',
      '/mnt/c/Users/27871/AppData/Local/Programs/@opencode-aidesktop/OpenCode.exe',
    ],
    winPaths: [
      'C:\\Users\\27871\\AppData\\Local\\Programs\\opencode\\opencode.exe',
      'C:\\Users\\27871\\AppData\\Local\\Programs\\@opencode-aidesktop\\OpenCode.exe',
    ],
    defaultPort: 18765,
    processName: 'opencode.exe',
    healthEndpoint: '/health',
    role: '编程助手专家，负责代码审查、测试编写、质量检查',
  },
};

class DesktopAdapter extends BaseAdapter {
  constructor(config) {
    super({ ...config, name: config.agentId || 'codex' });
    this.agentId = config.agentId || 'codex';
    
    // 优先使用传入的appInfo，否则从DESKTOP_APPS查找
    if (config.appInfo) {
      this.appInfo = config.appInfo;
    } else {
      this.appInfo = DESKTOP_APPS[this.agentId] || null;
    }
    
    // 如果没有appInfo，从config构建一个
    if (!this.appInfo) {
      this.appInfo = {
        name: config.name || this.agentId,
        paths: config.exePath ? [config.exePath] : [],
        winPaths: config.exePath ? [wslToWindows(config.exePath)] : [],
        defaultPort: config.apiPort || config.defaultPort || 57321,
        processName: config.exePath ? path.basename(config.exePath) : '',
        healthEndpoint: config.healthEndpoint || '/v1/models',
        role: config.role || '桌面应用',
      };
    }
    
    this.apiUrl = config.apiUrl || `http://localhost:${this.appInfo.defaultPort}`;
    this.model = config.model || 'mimo-v2.5-pro';
    this.exePath = config.exePath || null;
    this.autoLaunch = config.autoLaunch !== false; // default true
    this._discovered = false;
    this._processRunning = false;
  }

  // Auto-discover the desktop application (platform-aware)
  async discover() {
    if (this._discovered && this.exePath) return this.exePath;

    // 1. Check configured path first (WSL path)
    if (this.exePath && fs.existsSync(this.exePath)) {
      this._discovered = true;
      return this.exePath;
    }

    // 2. If exePath is a Windows path, convert and check
    if (this.exePath && isWindowsPath(this.exePath)) {
      const wslP = windowsToWsl(this.exePath);
      if (fs.existsSync(wslP)) {
        this.exePath = wslP;
        this._discovered = true;
        return this.exePath;
      }
    }

    // 3. Search known WSL paths
    const allPaths = [
      ...(this.appInfo.paths || []),
      ...(this.appInfo.winPaths || []).map(p => windowsToWsl(p)),
    ];
    for (const p of allPaths) {
      if (p && fs.existsSync(p)) {
        this.exePath = p;
        this._discovered = true;
        console.log(`[DesktopAdapter] 发现 ${this.appInfo.name}: ${p}`);
        return this.exePath;
      }
    }

    // 4. Use platform-utils findWindowsExecutable for broader search
    if (this.appInfo.processName) {
      const found = findWindowsExecutable(this.appInfo.processName, this.appInfo.winPaths || []);
      if (found) {
        this.exePath = found;
        this._discovered = true;
        console.log(`[DesktopAdapter] 通过平台搜索发现 ${this.appInfo.name}: ${found}`);
        return this.exePath;
      }
    }

    // 5. Legacy: Search Windows PATH via cmd.exe
    try {
      const result = execSync(
        `cmd.exe /c "where ${this.appInfo.processName} 2>nul"`,
        { timeout: 5000, stdio: 'pipe', encoding: 'utf8' }
      ).trim();
      if (result) {
        const winPath = result.split('\r\n')[0];
        const wslPath = windowsToWsl(winPath);
        if (fs.existsSync(wslPath)) {
          this.exePath = wslPath;
          this._discovered = true;
          console.log(`[DesktopAdapter] 通过PATH发现 ${this.appInfo.name}: ${wslPath}`);
          return this.exePath;
        }
      }
    } catch (e) {
      // Not found via PATH
    }

    console.log(`[DesktopAdapter] 未发现 ${this.appInfo.name}`);
    return null;
  }

  // Check if the desktop app process is running (platform-aware)
  async isProcessRunning() {
    const processName = this.appInfo.processName;
    if (!processName) return false;

    // Try PowerShell first (more reliable for Windows processes)
    try {
      const result = execWindowsCommand(
        `Get-Process ${processName.replace('.exe', '')} -ErrorAction SilentlyContinue | Select-Object -First 1 Id`
      );
      const running = result.trim().length > 0;
      this._processRunning = running;
      if (running) return true;
    } catch (e) {
      // PowerShell failed, try cmd.exe
    }

    // Fallback: cmd.exe tasklist
    try {
      const result = execSync(
        `cmd.exe /c "tasklist /FI \\"IMAGENAME eq ${processName}\\" /NH 2>nul"`,
        { timeout: 8000, stdio: 'pipe', encoding: 'utf8' }
      );
      const running = result.includes(processName);
      this._processRunning = running;
      return running;
    } catch (e) {
      return false;
    }
  }

  // Check if the API endpoint is reachable
  async isApiReachable() {
    try {
      const url = `${this.apiUrl}${this.appInfo.healthEndpoint}`;
      const response = await this._fetchWithTimeout(url, {}, 3000);
      return response.ok;
    } catch (e) {
      return false;
    }
  }

  // Launch the desktop application (platform-aware)
  async launch() {
    if (!this.exePath) {
      await this.discover();
    }
    if (!this.exePath) {
      throw new Error(`未找到 ${this.appInfo.name} 安装路径`);
    }

    console.log(`[DesktopAdapter] 正在启动 ${this.appInfo.name}...`);

    try {
      // Use platform-utils for launching
      const winPath = wslToWindows(this.exePath);
      
      // Launch via PowerShell (more reliable than cmd.exe)
      try {
        execWindowsCommand(`Start-Process "${winPath}"`, { timeout: 5000 });
      } catch (e) {
        // Fallback to cmd.exe
        execSync(
          `cmd.exe /c start "" "${winPath}"`,
          { timeout: 5000, stdio: 'pipe' }
        );
      }

      // Wait for the app to start and API to become available
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 2000));
        if (await this.isApiReachable()) {
          console.log(`[DesktopAdapter] ${this.appInfo.name} 已启动，API可用`);
          return true;
        }
      }

      // Even if API isn't reachable, process might be running
      if (await this.isProcessRunning()) {
        console.log(`[DesktopAdapter] ${this.appInfo.name} 进程已启动（API尚未就绪）`);
        return true;
      }

      throw new Error(`${this.appInfo.name} 启动超时`);
    } catch (e) {
      throw new Error(`启动 ${this.appInfo.name} 失败: ${e.message}`);
    }
  }

  // Ensure the desktop app is ready (running + API available)
  async ensureReady() {
    // First check if API is already reachable
    if (await this.isApiReachable()) {
      return { status: 'ready', method: 'api' };
    }

    // Check if process is running but API not ready
    if (await this.isProcessRunning()) {
      // Wait a bit for API
      await new Promise(r => setTimeout(r, 3000));
      if (await this.isApiReachable()) {
        return { status: 'ready', method: 'api' };
      }
      return { status: 'process_running', method: 'process' };
    }

    // Auto-launch if enabled
    if (this.autoLaunch) {
      await this.launch();
      if (await this.isApiReachable()) {
        return { status: 'ready', method: 'api' };
      }
      return { status: 'launched', method: 'process' };
    }

    return { status: 'not_running', method: 'none' };
  }

  async send(prompt, options = {}) {
    const start = Date.now();

    // Ensure desktop app is ready
    const readyStatus = await this.ensureReady();

    if (readyStatus.method === 'api') {
      return this.sendViaApi(prompt, options, start);
    } else {
      throw new Error(
        `${this.appInfo.name} API不可用。` +
        `请确保桌面应用已启动且API端口(${this.appInfo.defaultPort})可用。` +
        `状态: ${readyStatus.status}`
      );
    }
  }

  // Send via the desktop app's HTTP API (OpenAI-compatible)
  async sendViaApi(prompt, options, start) {
    try {
      const apiUrl = this._buildApiUrl(this.apiUrl, '/chat/completions');
      const response = await this._fetchWithTimeout(apiUrl, {
        method: 'POST',
        headers: this._buildHeaders(),
        body: JSON.stringify({
          model: this.model,
          messages: [
            {
              role: 'user',
              content: `你是${this.appInfo.name}，${this.appInfo.role}。请用中文回复。\n\n任务：${prompt}`,
            },
          ],
          max_tokens: options.maxTokens || 2000,
          temperature: options.temperature || 0.7,
        }),
      }, options.timeout || this.timeout);

      if (!response.ok) {
        const errBody = await response.text();
        let errDetail = '';
        try {
          const errJson = JSON.parse(errBody);
          errDetail = JSON.stringify(errJson.error || errJson);
        } catch (e) {
          errDetail = errBody.substring(0, 300);
        }
        throw new Error(
          `API错误 ${response.status}: ${errDetail} (prompt长度:${prompt.length})`
        );
      }

      const data = await response.json();
      const output = data.choices?.[0]?.message?.content || '无响应';

      return {
        success: true,
        output,
        usage: data.usage || { input_tokens: 0, output_tokens: 0 },
        duration: Date.now() - start,
        method: 'desktop_api',
        desktopApp: this.appInfo.name,
      };
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new Error(`${this.appInfo.name} API调用超时`);
      }
      throw new Error(`${this.appInfo.name} API调用失败: ${error.message}`);
    }
  }

  async healthCheck() {
    try {
      // Check discovery
      const discovered = await this.discover();
      if (!discovered) {
        return {
          status: 'not_found',
          message: `未找到 ${this.appInfo.name} 安装路径`,
          desktop: {
            app: this.appInfo.name,
            discovered: false,
            processRunning: false,
            apiReachable: false,
          },
        };
      }

      // Check process
      const processRunning = await this.isProcessRunning();

      // Check API
      const apiReachable = await this.isApiReachable();

      if (apiReachable) {
        // Get model count if possible
        let modelCount = 0;
        try {
          const modelsUrl = this._buildApiUrl(this.apiUrl, '/models');
          const resp = await this._fetchWithTimeout(modelsUrl, {}, 3000);
          if (resp.ok) {
            const data = await resp.json();
            modelCount = data.data?.length || 0;
          }
        } catch (e) {}

        return {
          status: 'online',
          message: `${this.appInfo.name} 桌面端可用 (${modelCount}个模型)`,
          desktop: {
            app: this.appInfo.name,
            discovered: true,
            exePath: this.exePath,
            processRunning: true,
            apiReachable: true,
            apiUrl: this.apiUrl,
            modelCount,
          },
        };
      }

      if (processRunning) {
        return {
          status: 'partial',
          message: `${this.appInfo.name} 进程运行中，但API不可达(端口${this.appInfo.defaultPort})`,
          desktop: {
            app: this.appInfo.name,
            discovered: true,
            exePath: this.exePath,
            processRunning: true,
            apiReachable: false,
          },
        };
      }

      return {
        status: 'offline',
        message: `${this.appInfo.name} 未运行 (路径: ${this.exePath || '未知'})`,
        desktop: {
          app: this.appInfo.name,
          discovered: true,
          exePath: this.exePath,
          processRunning: false,
          apiReachable: false,
        },
      };
    } catch (e) {
      return {
        status: 'error',
        message: `健康检查失败: ${e.message}`,
        desktop: {
          app: this.appInfo.name,
          discovered: false,
          processRunning: false,
          apiReachable: false,
        },
      };
    }
  }
}

// Static method: discover all desktop apps
DesktopAdapter.discoverAll = async function () {
  const results = {};
  // Built-in desktop apps
  for (const [id, appInfo] of Object.entries(DESKTOP_APPS)) {
    const adapter = new DesktopAdapter({ agentId: id });
    const exePath = await adapter.discover();
    const processRunning = exePath ? await adapter.isProcessRunning() : false;
    const apiReachable = exePath ? await adapter.isApiReachable() : false;

    results[id] = {
      id,
      name: appInfo.name,
      discovered: !!exePath,
      exePath: exePath || null,
      processRunning,
      apiReachable,
      defaultPort: appInfo.defaultPort,
      role: appInfo.role,
    };
  }
  
  // Custom desktop apps
  try {
    const customAppsManager = require('../custom-apps');
    const customApps = customAppsManager.getAll();
    for (const app of customApps) {
      if (!results[app.id]) {
        const adapter = new DesktopAdapter({
          agentId: app.id,
          exePath: app.exePath,
        });
        adapter.appInfo = {
          name: app.name,
          paths: [app.exePath],
          winPaths: [wslToWindows(app.exePath)],
          defaultPort: app.apiPort || 0,
          processName: app.processName,
          healthEndpoint: app.healthEndpoint || '/health',
          role: app.role || '自定义桌面应用',
        };
        
        const exePath = fs.existsSync(app.exePath) ? app.exePath : null;
        const processRunning = exePath ? await adapter.isProcessRunning() : false;
        const apiReachable = exePath && app.apiPort ? await adapter.isApiReachable() : false;

        results[app.id] = {
          id: app.id,
          name: app.name,
          discovered: !!exePath,
          exePath: exePath || null,
          processRunning,
          apiReachable,
          defaultPort: app.apiPort || null,
          role: app.role,
          isCustom: true,
        };
      }
    }
  } catch (e) {
    console.error('[DesktopAdapter] 加载自定义应用失败:', e.message);
  }
  
  return results;
};

// Static method: get registry info
DesktopAdapter.getRegistry = function () {
  return Object.entries(DESKTOP_APPS).map(([id, info]) => ({
    id,
    name: info.name,
    processName: info.processName,
    defaultPort: info.defaultPort,
    role: info.role,
    knownPaths: info.paths,
    knownWinPaths: info.winPaths,
  }));
};

module.exports = DesktopAdapter;
