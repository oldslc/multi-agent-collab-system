/**
 * Agent Manager - Dynamic agent management with support for multiple agent types
 * 
 * Supports: CLI, Desktop, API, Custom (prompt-template), and Builtin agent types
 * Platform-aware: auto-detects WSL vs Windows for CLI commands
 */
const ClaudeAdapter = require('./claude-adapter');
const CodexAdapter = require('./codex-adapter');
const OpenCodeAdapter = require('./opencode-adapter');
const DesktopAdapter = require('./desktop-adapter');
const ApiAdapter = require('./api-adapter');
const CustomAdapter = require('./custom-adapter');
const AgentStore = require('./agent-store');
const { detectPlatform } = require('./platform-utils');

class AgentManager {
  constructor(config = {}) {
    this.legacyConfig = config; // Keep for backward compatibility
    this.store = new AgentStore();
    this.adapters = {};
    this.activeCalls = new Map(); // Track concurrent calls per agent

    this.initializeAdapters();
  }

  /**
   * Initialize adapters for all enabled agents from the store
   */
  initializeAdapters() {
    const agents = this.store.getAll();

    for (const agent of agents) {
      if (!agent.enabled) continue;

      try {
        const adapter = this.createAdapter(agent);
        if (adapter) {
          this.adapters[agent.id] = adapter;
        }
      } catch (error) {
        console.error(`[AgentManager] 初始化 ${agent.id} 适配器失败:`, error.message);
        this.adapters[agent.id] = this.createOfflineAdapter(agent.id, error.message);
      }
    }

    console.log(`[AgentManager] 已初始化 ${Object.keys(this.adapters).length} 个适配器`);
  }

  /**
   * Create the appropriate adapter based on agent type
   * Now platform-aware: passes platform config to all adapters
   */
  createAdapter(agent) {
    const agentConfig = {
      ...agent.config,
      agentId: agent.id,
      name: agent.name,
      role: agent.role,
      description: agent.description,
      skills: agent.skills,
      // Platform: from agent-level or config-level, default 'auto'
      platform: agent.platform || agent.config?.platform || 'auto',
    };

    switch (agent.type) {
      case 'cli':
        return this.createCliAdapter(agent.id, agentConfig);

      case 'desktop':
        // 传递完整的agent信息给DesktopAdapter
        return new DesktopAdapter({
          ...agentConfig,
          appInfo: agent.config.exePath ? {
            name: agent.name,
            paths: [agent.config.exePath],
            winPaths: [agent.config.winPath || agent.config.exePath],
            defaultPort: agent.config.apiPort || agent.config.defaultPort || 57321,
            processName: agent.config.processName || agent.config.exePath.split('/').pop().split('\\').pop(),
            healthEndpoint: agent.config.healthEndpoint || '/v1/models',
            role: agent.role,
          } : undefined,
        });

      case 'api':
        return new ApiAdapter(agentConfig);

      case 'custom':
        return new CustomAdapter(agentConfig);

      case 'builtin':
        // Builtin agents (hermes) don't have adapters
        return null;

      default:
        console.warn(`[AgentManager] 未知的agent类型 "${agent.type}"，回退到CLI模式`);
        return this.createCliAdapter(agent.id, agentConfig);
    }
  }

  /**
   * Create a CLI adapter based on agent ID
   * Now passes platform config through
   */
  createCliAdapter(agentId, config) {
    switch (agentId) {
      case 'claude':
        return new ClaudeAdapter(config);
      case 'codex':
        return new CodexAdapter(config);
      case 'opencode':
        return new OpenCodeAdapter(config);
      default:
        // For custom CLI agents, create a generic CLI adapter
        // that spawns the configured command
        return this.createGenericCliAdapter(config);
    }
  }

  /**
   * Create a generic CLI adapter for custom CLI agents
   * Now platform-aware: auto-detects or uses configured platform
   */
  createGenericCliAdapter(config) {
    const BaseAdapter = require('./base-adapter');
    const { spawnPlatformCommand, execPlatformCommand } = require('./platform-utils');

    return new (class GenericCliAdapter extends BaseAdapter {
      constructor(cfg) {
        super({ ...cfg, name: cfg.agentId || cfg.name });
        this.command = cfg.command || cfg.agentId;
        this.args = cfg.args || [];
        this.platform = cfg.platform || 'auto';
      }

      detectPlatform() {
        return detectPlatform(this.command, this.config);
      }

      async send(prompt, options = {}) {
        const platform = this.getResolvedPlatform();
        // 如果args中有占位符{prompt}，替换它；否则追加到末尾
        let args;
        if (this.args.includes('{prompt}')) {
          args = this.args.map(a => a === '{prompt}' ? prompt : a);
        } else {
          args = [...this.args, prompt];
        }
        const start = Date.now();

        return new Promise((resolve, reject) => {
          const proc = spawnPlatformCommand(this.command, args, {
            platform,
            cwd: options.workdir || process.env.HOME,
            timeout: options.timeout || this.timeout,
          });

          let stdout = '';
          let stderr = '';

          proc.stdout.on('data', (chunk) => {
            const text = chunk.toString();
            stdout += text;
            this.emit('stream', { agent: this.name, text });
          });

          proc.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
          });

          proc.on('close', (code) => {
            if (code === 0) {
              resolve({
                success: true,
                output: stdout,
                usage: {
                  input_tokens: Math.floor(prompt.length * 0.3),
                  output_tokens: Math.floor(stdout.length * 0.15),
                },
                duration: Date.now() - start,
                platform,
              });
            } else {
              reject(new Error(`${this.command} 退出码 ${code}: ${stderr}`));
            }
          });

          proc.on('error', (err) => {
            reject(new Error(`${this.command} 启动失败 (${platform}): ${err.message}`));
          });
        });
      }

      async healthCheck() {
        const platform = this.getResolvedPlatform();
        try {
          execPlatformCommand(this.command, ['--version'], {
            platform,
            timeout: 5000,
            stdio: 'pipe',
          });
          return { status: 'online', message: `${this.command} CLI 可用 (${platform})`, platform };
        } catch (e) {
          return { status: 'offline', message: `${this.command} CLI 不可用 (${platform}): ${e.message}`, platform };
        }
      }
    })(config);
  }

  /**
   * Create an offline adapter (fallback when agent init fails)
   */
  createOfflineAdapter(agentId, errorMessage) {
    const BaseAdapter = require('./base-adapter');

    return new (class OfflineAdapter extends BaseAdapter {
      constructor() {
        super({ name: agentId });
        this.errorMessage = errorMessage;
      }

      async send() {
        throw new Error(`${agentId} 不可用: ${this.errorMessage}`);
      }

      async healthCheck() {
        return { status: 'error', message: this.errorMessage };
      }
    })();
  }

  // ============================================================
  // Public API
  // ============================================================

  /**
   * Get all agents (from store)
   */
  getAllAgents() {
    return this.store.getAll();
  }

  /**
   * Get enabled agents
   */
  getEnabledAgents() {
    return this.store.getEnabled();
  }

  /**
   * Get a specific agent
   */
  getAgent(id) {
    return this.store.get(id);
  }

  /**
   * Add a new agent
   */
  addAgent(agentData) {
    const result = this.store.add(agentData);
    if (result.success) {
      // Initialize adapter for the new agent
      if (result.agent.enabled) {
        try {
          const adapter = this.createAdapter(result.agent);
          if (adapter) {
            this.adapters[result.agent.id] = adapter;
          }
        } catch (error) {
          console.error(`[AgentManager] 创建 ${result.agent.id} 适配器失败:`, error.message);
          this.adapters[result.agent.id] = this.createOfflineAdapter(result.agent.id, error.message);
        }
      }
    }
    return result;
  }

  /**
   * Update an existing agent
   */
  updateAgent(id, updates) {
    const result = this.store.update(id, updates);
    if (result.success) {
      // Re-create adapter if agent is enabled
      if (this.adapters[id]) {
        delete this.adapters[id];
      }
      if (result.agent.enabled) {
        try {
          const adapter = this.createAdapter(result.agent);
          if (adapter) {
            this.adapters[id] = adapter;
          }
        } catch (error) {
          console.error(`[AgentManager] 更新 ${id} 适配器失败:`, error.message);
          this.adapters[id] = this.createOfflineAdapter(id, error.message);
        }
      }
    }
    return result;
  }

  /**
   * Delete a custom agent
   */
  deleteAgent(id) {
    const result = this.store.delete(id);
    if (result.success) {
      delete this.adapters[id];
    }
    return result;
  }

  /**
   * Get the adapter for an agent
   */
  getAdapter(agentId) {
    return this.adapters[agentId] || null;
  }

  /**
   * Send a prompt to an agent
   */
  async sendToAgent(agentId, prompt, options = {}) {
    const adapter = this.getAdapter(agentId);
    if (!adapter) {
      throw new Error(`未知的Agent: ${agentId}`);
    }

    // Track concurrent calls
    const currentCalls = this.activeCalls.get(agentId) || 0;
    const agent = this.store.get(agentId);
    const maxConcurrent = agent?.maxConcurrent || 1;

    if (currentCalls >= maxConcurrent) {
      throw new Error(`${agentId} 已达到最大并发数 (${maxConcurrent})`);
    }

    this.activeCalls.set(agentId, currentCalls + 1);

    try {
      const result = await adapter.send(prompt, options);
      return result;
    } finally {
      this.activeCalls.set(agentId, (this.activeCalls.get(agentId) || 1) - 1);
    }
  }

  /**
   * Check health of all agents
   */
  async checkAllHealth() {
    const results = {};
    for (const [id, adapter] of Object.entries(this.adapters)) {
      try {
        results[id] = await adapter.healthCheck();
      } catch (e) {
        results[id] = { status: 'error', message: e.message };
      }
    }
    return results;
  }

  /**
   * Test a specific agent's connection
   */
  async testAgent(agentId) {
    const adapter = this.getAdapter(agentId);
    if (!adapter) {
      return { success: false, error: `Agent ${agentId} 没有适配器` };
    }

    try {
      const health = await adapter.healthCheck();
      return { success: true, health };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * Dispatch a task to the best matching agent
   */
  dispatchTask(taskText) {
    return this.store.dispatchForTask(taskText);
  }

  /**
   * Switch adapter type for an agent
   */
  async switchAdapterType(agentId, newType) {
    const result = this.updateAgent(agentId, { type: newType });
    if (result.success) {
      return { success: true, message: `${agentId} 已切换到 ${newType} 模式` };
    }
    return { success: false, message: result.error };
  }

  /**
   * Get the agent store (for external access)
   */
  getStore() {
    return this.store;
  }
}

module.exports = AgentManager;
