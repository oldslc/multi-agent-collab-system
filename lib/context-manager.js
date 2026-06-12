/**
 * ContextManager - 上下文构建器
 *
 * 替代之前的 store.getMessages().slice(-20) + 300字符硬截断。
 * 按 token 预算动态裁剪，优先保留最近消息。
 */
class ContextManager {
  constructor(store) {
    this.store = store;
    // 中文约1.5字/token，英文约4字/token，取保守值 3 字符/token
    this.CHAR_PER_TOKEN = 3;
  }

  /**
   * 构建讨论上下文
   * 优先从 session 获取消息，回退到全局最近消息
   *
   * @param {string|null} sessionId - 会话 ID
   * @param {number} tokenBudget - token 预算
   * @returns {string} 格式化的上下文文本
   */
  buildDiscussionContext(sessionId, tokenBudget = 3000) {
    let messages;
    if (sessionId) {
      messages = this.store.getMessagesBySession(sessionId);
    }
    if (!messages || messages.length === 0) {
      messages = this.store.getMessages();
    }
    return this._formatMessages(messages, tokenBudget);
  }

  /**
   * 构建任务上下文 — 其他子任务的结果摘要
   *
   * @param {object} task - 任务对象
   * @param {object} currentSubtask - 当前子任务
   * @param {number} tokenBudget - token 预算
   * @returns {string} 格式化的上下文文本
   */
  buildTaskContext(task, currentSubtask, tokenBudget = 3000) {
    const others = task.subtasks.filter(s => s.id !== currentSubtask.id && s.result);
    if (others.length === 0) return '';

    const charBudget = tokenBudget * this.CHAR_PER_TOKEN;
    const parts = [];
    let totalChars = 0;

    for (const s of others) {
      const resultText = s.result || '';
      const maxResultLen = Math.min(600, Math.floor(charBudget * 0.4));
      const truncated = resultText.length > maxResultLen
        ? resultText.substring(0, maxResultLen) + '\n...(完整输出已省略)'
        : resultText;

      const block = `【${s.agent} 子任务#${s.id}】
任务: ${s.desc}
状态: ${s.status}
结果摘要:
${truncated}`;

      if (totalChars + block.length > charBudget) break;
      parts.push(block);
      totalChars += block.length;
    }

    return parts.join('\n\n---\n\n');
  }

  /**
   * 核心方法：按 token 预算格式化消息列表
   * 从最新消息向前填充，直到预算用完
   *
   * @param {Array} messages - 消息数组（按时间正序）
   * @param {number} tokenBudget - token 预算
   * @returns {string} 格式化的上下文文本
   */
  _formatMessages(messages, tokenBudget) {
    const charBudget = tokenBudget * this.CHAR_PER_TOKEN;
    const result = [];
    let totalChars = 0;

    // 从最新消息向前填充
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const rawText = m.text || '';
      // 单条消息超过 800 字符时截断
      const text = rawText.length > 800
        ? rawText.substring(0, 800) + '...(已截断)'
        : rawText;
      const line = `[${m.agentId}]: ${text}`;

      if (totalChars + line.length > charBudget) {
        // 预算不够了，但如果这是最后一条（最新消息），也要放进去
        if (result.length === 0) {
          result.unshift(line);
        }
        break;
      }
      result.unshift(line);
      totalChars += line.length;
    }

    return result.join('\n');
  }
}

module.exports = ContextManager;
