/**
 * API Adapter - For agents that expose OpenAI-compatible HTTP APIs
 * Works with any service that has /v1/chat/completions endpoint
 */
const BaseAdapter = require('./base-adapter');

class ApiAdapter extends BaseAdapter {
  constructor(config) {
    super({ ...config, name: config.agentId || config.name || 'api_agent' });
    this.agentId = config.agentId || 'api_agent';
    this.apiUrl = config.apiUrl || config.url || 'http://localhost:11434';
    this.model = config.model || 'default';
    this.apiKey = config.apiKey || null;
  }

  async send(prompt, options = {}) {
    const start = Date.now();
    const url = this._buildApiUrl(this.apiUrl, '/chat/completions');
    const headers = this._buildHeaders(this.apiKey);

    const response = await this._fetchWithTimeout(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: options.model || this.model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: options.maxTokens || 2000,
        temperature: options.temperature || 0.7,
      }),
    }, options.timeout || this.timeout);

    if (!response.ok) {
      const errBody = await response.text();
      let errDetail;
      try { errDetail = JSON.stringify(JSON.parse(errBody).error || JSON.parse(errBody)); }
      catch { errDetail = errBody.substring(0, 300); }
      throw new Error(`API错误 ${response.status}: ${errDetail}`);
    }

    const data = await response.json();
    return {
      success: true,
      output: data.choices?.[0]?.message?.content || '无响应',
      usage: data.usage || { input_tokens: 0, output_tokens: 0 },
      duration: Date.now() - start,
      method: 'api',
    };
  }

  async healthCheck() {
    try {
      const url = this._buildApiUrl(this.apiUrl, '/models');
      const headers = this._buildHeaders(this.apiKey);
      const response = await this._fetchWithTimeout(url, { method: 'GET', headers }, 5000);

      if (response.ok) {
        const data = await response.json();
        return {
          status: 'online',
          message: `API可用 (${data.data?.length || 0}个模型)`,
          models: data.data?.map(m => m.id) || [],
        };
      }
      return { status: 'error', message: `API返回 ${response.status}` };
    } catch (e) {
      return { status: 'offline', message: `API不可达: ${e.message}` };
    }
  }
}

module.exports = ApiAdapter;
