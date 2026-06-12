const EventEmitter = require('events');

class BaseAdapter extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.name = config.name;
    // Platform: 'wsl' | 'windows' | 'auto'
    this.platform = config.platform || 'auto';
    this.timeout = config.timeout || 120000;
  }

  async send(prompt, options = {}) {
    throw new Error('子类必须实现 send() 方法');
  }

  async healthCheck() {
    throw new Error('子类必须实现 healthCheck() 方法');
  }

  parseUsage(output) {
    return { input_tokens: 0, output_tokens: 0 };
  }

  /**
   * Get the resolved platform ('wsl' or 'windows').
   * Subclasses can override detectPlatform() for custom detection.
   */
  getResolvedPlatform() {
    if (this.platform && this.platform !== 'auto') {
      return this.platform;
    }
    return this.detectPlatform();
  }

  /**
   * Override in subclass for auto-detection logic.
   * Default returns 'wsl'.
   */
  detectPlatform() {
    return 'wsl';
  }

  /**
   * Shared HTTP helper: fetch with timeout via AbortController.
   * @param {string} url
   * @param {object} init - fetch options (method, headers, body, etc.)
   * @param {number} timeoutMs - default 120000
   * @returns {Response}
   */
  async _fetchWithTimeout(url, init = {}, timeoutMs = this.timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      return res;
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('API调用超时');
      throw new Error(`API调用失败: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Build full API URL from a base apiUrl.
   * Normalises missing /v1 and appends the given path suffix.
   */
  _buildApiUrl(base, suffix = '/chat/completions') {
    if (!base.includes('/v1')) return `${base}/v1${suffix}`;
    if (!base.endsWith(suffix)) return `${base}${suffix}`;
    return base;
  }

  /**
   * Build standard headers (Content-Type + optional Bearer auth).
   */
  _buildHeaders(apiKey) {
    const h = { 'Content-Type': 'application/json' };
    if (apiKey) h['Authorization'] = `Bearer ${apiKey}`;
    return h;
  }
}

module.exports = BaseAdapter;
