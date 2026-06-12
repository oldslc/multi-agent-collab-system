/**
 * Custom Desktop Apps Manager
 * Manages user-added desktop applications with exe identification
 */
const fs = require('fs');
const path = require('path');

// 确定数据目录：Electron 环境用 AppData
function getDataDir() {
  if (process.resourcesPath && __dirname.includes('app.asar')) {
    const appData = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'multi-agent-collab', 'data');
  }
  return path.join(__dirname, '..', 'data');
}

const CONFIG_PATH = path.join(getDataDir(), 'custom-apps.json');

// Known exe identification rules
const KNOWN_AGENTS = {
  'codex-plus-plus-manager.exe': {
    id: 'codex_custom',
    name: 'Codex++',
    defaultPort: 57321,
    processName: 'codex-plus-plus-manager.exe',
    healthEndpoint: '/v1/models',
    role: '任务执行专家，负责代码执行、部署任务',
    color: '#10B981',
    icon: '⚡',
  },
  'opencode.exe': {
    id: 'opencode_custom',
    name: 'OpenCode',
    defaultPort: 18765,
    processName: 'opencode.exe',
    healthEndpoint: '/health',
    role: '编程助手专家，负责代码审查、测试编写',
    color: '#F59E0B',
    icon: '🔧',
  },
  'claude.exe': {
    id: 'claude_custom',
    name: 'Claude Code',
    defaultPort: 18766,
    processName: 'claude.exe',
    healthEndpoint: '/health',
    role: '代码专家，负责架构设计、代码生成',
    color: '#3B82F6',
    icon: '🧠',
  },
  'cursor.exe': {
    id: 'cursor',
    name: 'Cursor',
    defaultPort: 18767,
    processName: 'cursor.exe',
    healthEndpoint: '/health',
    role: 'AI代码编辑器',
    color: '#8B5CF6',
    icon: '✏️',
  },
  'windsurf.exe': {
    id: 'windsurf',
    name: 'Windsurf',
    defaultPort: 18768,
    processName: 'windsurf.exe',
    healthEndpoint: '/health',
    role: 'AI编程助手',
    color: '#06B6D4',
    icon: '🌊',
  },
};

class CustomAppsManager {
  constructor() {
    this.apps = new Map();
    this.load();
  }

  /**
   * Load custom apps from persistent storage
   */
  load() {
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        for (const [id, app] of Object.entries(data)) {
          this.apps.set(id, app);
        }
        console.log(`[CustomApps] 加载了 ${this.apps.size} 个自定义应用`);
      }
    } catch (e) {
      console.error('[CustomApps] 加载配置失败:', e.message);
    }
  }

  /**
   * Save custom apps to persistent storage
   */
  save() {
    try {
      const dir = path.dirname(CONFIG_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = Object.fromEntries(this.apps);
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), 'utf8');
      return true;
    } catch (e) {
      console.error('[CustomApps] 保存配置失败:', e.message);
      return false;
    }
  }

  /**
   * Identify agent type from exe filename
   * @param {string} exePath - Path to the exe file
   * @returns {object|null} Known agent info or null
   */
  identifyExe(exePath) {
    const filename = path.basename(exePath).toLowerCase();
    return KNOWN_AGENTS[filename] || null;
  }

  /**
   * Add a custom desktop app
   * @param {object} config - App configuration
   * @returns {object} Result with success flag and app data
   */
  addApp(config) {
    const { exePath, name, args, autoStart, apiPort } = config;

    if (!exePath) {
      return { success: false, error: 'exe路径不能为空' };
    }

    // Try to identify the exe
    const knownAgent = this.identifyExe(exePath);
    const filename = path.basename(exePath);

    // Generate a unique ID
    const appId = config.id || (knownAgent ? knownAgent.id : `custom_${filename.replace('.exe', '').replace(/[^a-zA-Z0-9]/g, '_')}`);

    // Build the app config
    const appConfig = {
      id: appId,
      name: name || (knownAgent ? knownAgent.name : filename.replace('.exe', '')),
      exePath: exePath,
      processName: filename,
      args: args || '',
      autoStart: autoStart !== false,
      apiPort: apiPort || (knownAgent ? knownAgent.defaultPort : null),
      healthEndpoint: knownAgent ? knownAgent.healthEndpoint : '/health',
      role: knownAgent ? knownAgent.role : '自定义桌面应用',
      color: knownAgent ? knownAgent.color : '#6B7280',
      icon: knownAgent ? knownAgent.icon : '📦',
      isKnownAgent: !!knownAgent,
      addedAt: Date.now(),
    };

    this.apps.set(appId, appConfig);
    this.save();

    console.log(`[CustomApps] 添加应用: ${appConfig.name} (${appId})`);
    return { success: true, app: appConfig };
  }

  /**
   * Remove a custom desktop app
   * @param {string} appId - App ID to remove
   * @returns {boolean} Success flag
   */
  removeApp(appId) {
    if (this.apps.has(appId)) {
      this.apps.delete(appId);
      this.save();
      console.log(`[CustomApps] 移除应用: ${appId}`);
      return true;
    }
    return false;
  }

  /**
   * Update a custom desktop app
   * @param {string} appId - App ID to update
   * @param {object} updates - Fields to update
   * @returns {object} Result with success flag
   */
  updateApp(appId, updates) {
    const app = this.apps.get(appId);
    if (!app) {
      return { success: false, error: '应用不存在' };
    }

    // Merge updates
    Object.assign(app, updates);
    this.apps.set(appId, app);
    this.save();

    return { success: true, app };
  }

  /**
   * Get all custom apps as array
   * @returns {Array} List of custom apps
   */
  getAll() {
    return Array.from(this.apps.values());
  }

  /**
   * Get a specific custom app
   * @param {string} appId - App ID
   * @returns {object|null} App config or null
   */
  getApp(appId) {
    return this.apps.get(appId) || null;
  }

  /**
   * Get all known agent identification rules
   * @returns {object} Known agents map
   */
  getKnownAgents() {
    return { ...KNOWN_AGENTS };
  }

  /**
   * Identify exe and return suggested config without saving
   * @param {string} exePath - Path to exe
   * @returns {object} Suggested configuration
   */
  identifyAndSuggest(exePath) {
    const filename = path.basename(exePath).toLowerCase();
    const known = KNOWN_AGENTS[filename];

    if (known) {
      return {
        isKnown: true,
        suggestion: {
          name: known.name,
          defaultPort: known.defaultPort,
          role: known.role,
          icon: known.icon,
          processName: known.processName,
          healthEndpoint: known.healthEndpoint,
        },
      };
    }

    return {
      isKnown: false,
      suggestion: {
        name: filename.replace('.exe', '').replace(/[-_]/g, ' '),
        defaultPort: null,
        role: '自定义桌面应用',
        icon: '📦',
        processName: filename,
        healthEndpoint: '/health',
      },
    };
  }
}

module.exports = new CustomAppsManager();
