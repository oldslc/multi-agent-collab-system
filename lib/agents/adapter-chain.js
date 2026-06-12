/**
 * AdapterChain - 统一降级链
 *
 * 按优先级依次尝试多个 adapter，一个失败自动切下一个。
 * 用法：
 *   const chain = new AdapterChain([claudeAdapter, codexAdapter, opencodeAdapter]);
 *   const result = await chain.send(prompt, options);
 */
class AdapterChain {
  constructor(adapters) {
    this.adapters = adapters.filter(Boolean);
  }

  /**
   * 按顺序尝试 adapter，第一个成功的返回结果
   */
  async send(prompt, options = {}) {
    const errors = [];

    for (const adapter of this.adapters) {
      try {
        console.log(`[Chain] 尝试 ${adapter.name || 'unknown'}...`);
        const result = await adapter.send(prompt, options);
        console.log(`[Chain] ${adapter.name} 成功`);
        return result;
      } catch (e) {
        console.log(`[Chain] ${adapter.name} 失败: ${e.message}`);
        errors.push({ adapter: adapter.name, error: e.message });
      }
    }

    throw new Error(
      `所有 adapter 都失败了:\n${errors.map(e => `  - ${e.adapter}: ${e.error}`).join('\n')}`
    );
  }

  /**
   * 获取第一个可用 adapter 的名称
   */
  getAvailableName() {
    return this.adapters[0]?.name || 'none';
  }

  /**
   * 列出所有 adapter
   */
  list() {
    return this.adapters.map(a => a.name || 'unknown');
  }
}

module.exports = AdapterChain;
