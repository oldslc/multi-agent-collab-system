/**
 * MessageBuffer - 共享消息缓冲区
 *
 * 用于讨论模式，让同一讨论中的所有 agent 实时看到彼此的回复。
 * 替代之前在 startAgentDiscussion 时冻结的 recentMessages 快照。
 */
class MessageBuffer {
  constructor(maxSize = 50) {
    this.messages = [];
    this.maxSize = maxSize;
    this.listeners = new Set();
  }

  /**
   * 追加消息，并通知所有通过 waitForNew() 等待的 listener
   */
  push(msg) {
    this.messages.push(msg);
    if (this.messages.length > this.maxSize) {
      this.messages.shift();
    }
    // 通知所有等待者
    for (const fn of this.listeners) {
      fn(msg);
    }
  }

  /**
   * 获取最近 n 条消息
   */
  getRecent(n = 20) {
    return this.messages.slice(-n);
  }

  /**
   * 获取全部消息
   */
  getAll() {
    return [...this.messages];
  }

  /**
   * 等待一条新消息到达（带超时）
   * agent 在决策前调用此方法，可以短暂等待同轮其他 agent 的回复
   *
   * @param {number} timeout - 超时毫秒数
   * @returns {Promise<object|null>} 新消息或 null（超时）
   */
  waitForNew(timeout = 5000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.listeners.delete(handler);
        resolve(null);
      }, timeout);
      const handler = (msg) => {
        clearTimeout(timer);
        this.listeners.delete(handler);
        resolve(msg);
      };
      this.listeners.add(handler);
    });
  }

  /**
   * 清空缓冲区
   */
  clear() {
    this.messages = [];
    this.listeners.clear();
  }
}

module.exports = MessageBuffer;
