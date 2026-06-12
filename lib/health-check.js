const { exec } = require('child_process');
const http = require('http');

class HealthChecker {
  constructor() {
    this.statuses = {
      hermes: 'online',
      claude: 'offline',
      codex: 'offline',
      opencode: 'offline',
    };
    this.listeners = [];
  }

  onStatusChange(fn) {
    this.listeners.push(fn);
  }

  notifyChange(agentId, newStatus) {
    const oldStatus = this.statuses[agentId];
    if (oldStatus !== newStatus) {
      this.statuses[agentId] = newStatus;
      this.listeners.forEach(fn => fn(agentId, newStatus, oldStatus));
    }
  }

  async checkClaude() {
    return new Promise((resolve) => {
      exec('claude --version', { timeout: 5000 }, (err, stdout) => {
        if (!err && stdout) {
          resolve('online');
        } else {
          resolve('offline');
        }
      });
    });
  }

  async checkCodex() {
    return new Promise((resolve) => {
      const req = http.get('http://localhost:57321', { timeout: 3000 }, (res) => {
        resolve(res.statusCode < 500 ? 'online' : 'error');
        res.resume();
      });
      req.on('error', () => resolve('offline'));
      req.on('timeout', () => {
        req.destroy();
        resolve('offline');
      });
    });
  }

  async checkOpenCode() {
    return new Promise((resolve) => {
      exec('pgrep -f opencode', { timeout: 3000 }, (err, stdout) => {
        if (!err && stdout.trim()) {
          resolve('online');
        } else {
          resolve('offline');
        }
      });
    });
  }

  async checkAll() {
    // Hermes is always online (self)
    this.notifyChange('hermes', 'online');

    const [claudeStatus, codexStatus, opencodeStatus] = await Promise.all([
      this.checkClaude(),
      this.checkCodex(),
      this.checkOpenCode(),
    ]);

    this.notifyChange('claude', claudeStatus);
    this.notifyChange('codex', codexStatus);
    this.notifyChange('opencode', opencodeStatus);

    return { ...this.statuses };
  }

  getStatuses() {
    return { ...this.statuses };
  }
}

module.exports = HealthChecker;
