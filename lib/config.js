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

const CONFIG_PATH = path.join(getDataDir(), 'config.json');

const DEFAULT_CONFIG = {
  agents: {
    claude: { 
      enabled: true, 
      type: 'cli',  // 'cli' 或 'desktop'
      model: 'claude-sonnet-4', 
      timeout: 120000 
    },
    codex: { 
      enabled: true, 
      type: 'desktop',  // 'cli' 或 'desktop'（桌面应用模式）
      model: 'mimo-v2.5-pro',
      timeout: 180000,
      autoLaunch: true,  // 自动启动桌面应用
    },
    opencode: { 
      enabled: true, 
      type: 'cli',  // 'cli' 或 'desktop'
      timeout: 120000,
    }
  },
  server: { port: 3001, host: '0.0.0.0' },
  security: { token: null, enableAuth: false },
  healthCheck: { interval: 30000 }
};

class Config {
  constructor() {
    this.config = this.load();
  }

  load() {
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        const data = fs.readFileSync(CONFIG_PATH, 'utf8');
        return { ...DEFAULT_CONFIG, ...JSON.parse(data) };
      }
    } catch (e) {
      console.error('配置加载错误:', e);
    }
    return { ...DEFAULT_CONFIG };
  }

  save() {
    try {
      const dir = path.dirname(CONFIG_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.config, null, 2));
      return true;
    } catch (e) {
      console.error('配置保存错误:', e);
      return false;
    }
  }

  get(configPath) {
    return configPath.split('.').reduce((obj, key) => obj?.[key], this.config);
  }

  set(configPath, value) {
    const keys = configPath.split('.');
    const last = keys.pop();
    const target = keys.reduce((obj, key) => {
      if (!obj[key]) obj[key] = {};
      return obj[key];
    }, this.config);
    target[last] = value;
    return this.save();
  }

  getAll() {
    return { ...this.config };
  }
}

module.exports = new Config();
