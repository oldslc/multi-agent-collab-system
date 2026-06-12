/**
 * Custom Adapter - For agents that use prompt templates
 * These agents are not backed by external processes but use system prompts
 * to define their behavior, typically routed through a local LLM
 */
const BaseAdapter = require('./base-adapter');

class CustomAdapter extends BaseAdapter {
  constructor(config) {
    super({ ...config, name: config.agentId || config.name || 'custom_agent' });
    this.agentId = config.agentId || 'custom_agent';
    this.promptTemplate = config.prompt_template || config.promptTemplate || '';
    this.apiUrl = config.apiUrl || config.url || null;
    this.model = config.model || 'default';
    this.apiKey = config.apiKey || null;
  }

  async send(prompt, options = {}) {
    const start = Date.now();

    // If there's an API URL, send via HTTP
    if (this.apiUrl) {
      return this.sendViaApi(prompt, options, start);
    }

    // Otherwise, return the formatted prompt (for display/manual use)
    const fullPrompt = this.buildPrompt(prompt);
    return {
      success: true,
      output: fullPrompt,
      usage: { input_tokens: 0, output_tokens: 0 },
      duration: Date.now() - start,
      method: 'custom_template',
    };
  }

  /**
   * Build the full prompt using the template
   */
  buildPrompt(userPrompt) {
    if (!this.promptTemplate) {
      return userPrompt;
    }

    return this.promptTemplate
      .replace(/\{task\}/g, userPrompt)
      .replace(/\{prompt\}/g, userPrompt)
      .replace(/\{input\}/g, userPrompt);
  }

  /**
   * Send via HTTP API with the prompt template applied
   */
  async sendViaApi(prompt, options, start) {
    try {
      const url = this._buildApiUrl(this.apiUrl);
      const headers = this._buildHeaders(this.apiKey);
      const fullPrompt = this.buildPrompt(prompt);

      const response = await this._fetchWithTimeout(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: options.model || this.model,
          messages: [{ role: 'user', content: fullPrompt }],
          max_tokens: options.maxTokens || 2000,
          temperature: options.temperature || 0.7,
        }),
      }, options.timeout || this.timeout);

      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`API错误 ${response.status}: ${errBody.substring(0, 200)}`);
      }

      const data = await response.json();
      const output = data.choices?.[0]?.message?.content || '无响应';

      return {
        success: true,
        output,
        usage: data.usage || { input_tokens: 0, output_tokens: 0 },
        duration: Date.now() - start,
        method: 'custom_api',
      };
    } catch (error) {
      throw new Error(error.message.startsWith('API') ? error.message : `API调用失败: ${error.message}`);
    }
  }

  async healthCheck() {
    if (!this.apiUrl) {
      return { status: 'online', message: '模板模式可用' };
    }

    try {
      const url = this._buildApiUrl(this.apiUrl, '/models');
      const headers = this._buildHeaders(this.apiKey);
      const response = await this._fetchWithTimeout(url, {
        method: 'GET',
        headers,
      }, 5000);

      if (response.ok) return { status: 'online', message: 'API可用' };
      return { status: 'error', message: `API返回 ${response.status}` };
    } catch (e) {
      return { status: 'offline', message: `API不可达: ${e.message}` };
    }
  }
}

module.exports = CustomAdapter;
