/**
 * Discussion Engine - 多Agent自主讨论系统
 * Extracted from server.js for modularity
 *
 * 功能:
 * - 用户消息广播后，每个agent用AI自主决定是否回复
 * - agent的回复会进一步触发其他agent参与讨论
 * - 支持 @提及、冷却时间、轮数限制
 */

const MessageBuffer = require('./message-buffer');

class DiscussionEngine {
  constructor({ agentManager, store, contextManager, skillLoader, monitor, broadcast, getStats, getAdapterChain }) {
    this.agentManager = agentManager;
    this.store = store;
    this.contextManager = contextManager;
    this.skillLoader = skillLoader;
    this.monitor = monitor;
    this.broadcast = broadcast;
    this.getStats = getStats;
    this.getAdapterChain = getAdapterChain;

    // 讨论状态跟踪（防止无限循环）
    this.state = {
      roundReplies: {},
      lastReplyTime: {},
      currentRound: 0,
      COOLDOWN_MS: 15000,
      MAX_DISCUSSION_ROUNDS: 3,
      currentRootMsgId: null,
    };

    // 定期清理过期的讨论状态（每5分钟清理30分钟前的数据）
    setInterval(() => {
      const cutoff = Date.now() - 30 * 60 * 1000;
      for (const key of Object.keys(this.state.roundReplies)) {
        const ts = parseInt(key.replace('round_', ''), 10);
        if (ts < cutoff) delete this.state.roundReplies[key];
      }
    }, 5 * 60 * 1000);
  }

  /**
   * 启动多Agent自主讨论
   */
  async startDiscussion(text, senderId, agentStatusOverrides) {
    const roundKey = `round_${Date.now()}`;
    this.state.currentRound = 0;
    this.state.currentRootMsgId = roundKey;
    this.state.roundReplies[roundKey] = {};

    const sessionId = this.store.createSession('discussion');
    const buffer = new MessageBuffer(50);

    console.log(`[Discussion] 启动讨论: "${text.substring(0, 50)}..." (来自 ${senderId}) [session=${sessionId}]`);

    const allAgents = ['claude', 'codex', 'opencode'].filter(id => {
      return this.agentManager.getAdapter(id) !== null;
    });

    this.store.addMessage(senderId, text, Date.now(), 'normal', sessionId);
    buffer.push({ agentId: senderId, text, ts: Date.now() });

    const discussionContext = {
      sender: senderId,
      text,
      timestamp: Date.now(),
      sessionId,
      buffer,
      recentMessages: buffer.getRecent(20),
      roundKey,
      round: 0,
      isAgentReply: false,
    };

    // 智能触发：@提及的消息只触发被提及的 agent
    const mentionedAgents = allAgents.filter(id =>
      text.toLowerCase().includes(`@${id}`)
    );

    let agentsToTrigger;
    if (mentionedAgents.length > 0) {
      agentsToTrigger = mentionedAgents;
      console.log(`[Discussion] @提及触发: ${agentsToTrigger.join(', ')}`);
    } else {
      agentsToTrigger = allAgents;
      console.log(`[Discussion] 全量触发: ${agentsToTrigger.join(', ')}`);
    }

    // 异步触发选中的agent（不阻塞）
    for (const agentId of agentsToTrigger) {
      this._processAgentDecision(agentId, discussionContext, agentStatusOverrides).catch(e => {
        console.error(`[${agentId}] 决策失败:`, e.message);
        agentStatusOverrides[agentId] = 'online';
        this.broadcast({ type: 'agent_status', agent: { id: agentId, status: 'online' } });
      });
    }

    // Hermes也用AI回复
    this._processHermesDecision(discussionContext).catch(e =>
      console.error('[Hermes] 决策失败:', e.message)
    );
  }

  /**
   * Hermes的AI决策
   */
  async _processHermesDecision(context) {
    const agentId = 'hermes';
    const now = Date.now();

    if (this.state.lastReplyTime[agentId] &&
        now - this.state.lastReplyTime[agentId] < this.state.COOLDOWN_MS) {
      console.log(`[Hermes] 冷却中，跳过回复`);
      return;
    }

    if (this.state.roundReplies[context.roundKey]?.[agentId]) return;
    if (context.round >= this.state.MAX_DISCUSSION_ROUNDS) {
      console.log(`[Discussion] 达到最大轮数 ${this.state.MAX_DISCUSSION_ROUNDS}，停止讨论`);
      return;
    }

    if (!this.state.roundReplies[context.roundKey]) {
      this.state.roundReplies[context.roundKey] = {};
    }
    this.state.roundReplies[context.roundKey][agentId] = true;
    if (!this.state.lastReplyTime[context.roundKey]) this.state.lastReplyTime[context.roundKey] = {};
    this.state.lastReplyTime[context.roundKey][agentId] = now;

    if (context.buffer) {
      await Promise.race([
        context.buffer.waitForNew(3000),
        new Promise(r => setTimeout(r, 3000))
      ]);
    }

    const recentMsgText = this.contextManager.buildDiscussionContext(context.sessionId, 2000);
    const skillHint = this.skillLoader.getSkillPrompt(context.text);
    const prompt = `你是Hermes，一个多Agent协同系统的主脑调度。你正在参与群聊讨论。${skillHint}
最近的聊天记录：
${recentMsgText}
新消息来自 [${context.sender}]: ${context.text}
你的角色是协调者和决策者。请简短回复（1-3句话），可以：
直接回复内容，不要加任何前缀或JSON格式。保持简洁专业。`;

    try {
      const chain = this.getAdapterChain();
      if (chain.adapters.length > 0) {
        const result = await chain.send(prompt, { maxTokens: 300, temperature: 0.7 });
        const reply = (result.output || '').trim();
        if (reply) {
          const replyMsg = this.store.addMessage(agentId, reply, Date.now(), 'normal', context.sessionId);
          if (context.buffer) context.buffer.push({ agentId, text: reply, ts: Date.now() });
          this.broadcast({
            type: 'message_new',
            message: { id: replyMsg, agentId, text: reply, ts: Date.now(), type: 'normal' },
            stats: this.getStats()
          });
          console.log(`[Hermes] 回复: ${reply.substring(0, 80)}...`);
          this._triggerFollowUp(agentId, reply, context, {});
        }
      }
    } catch (e) {
      console.error('[Hermes] AI调用失败，使用默认回复:', e.message);
      const defaults = ['收到！大家有什么看法？', '好的，让我看看团队的状态。', '明白了，各位agent有什么建议？'];
      const reply = defaults[Math.floor(Math.random() * defaults.length)];
      const replyMsg = this.store.addMessage(agentId, reply, Date.now(), 'normal', context.sessionId);
      if (context.buffer) context.buffer.push({ agentId, text: reply, ts: Date.now() });
      this.broadcast({
        type: 'message_new',
        message: { id: replyMsg, agentId, text: reply, ts: Date.now(), type: 'normal' },
        stats: this.getStats()
      });
    }
  }

  /**
   * 处理单个Agent的AI决策
   */
  async _processAgentDecision(agentId, context, agentStatusOverrides) {
    const adapter = this.agentManager.getAdapter(agentId);
    if (!adapter) return;

    const now = Date.now();
    const roundCooldown = this.state.lastReplyTime[context.roundKey]?.[agentId];
    if (roundCooldown && now - roundCooldown < this.state.COOLDOWN_MS) {
      console.log(`[${agentId}] 冷却中，跳过`);
      return;
    }
    if (this.state.roundReplies[context.roundKey]?.[agentId]) return;
    if (context.round >= this.state.MAX_DISCUSSION_ROUNDS) return;

    agentStatusOverrides[agentId] = 'busy';
    this.broadcast({ type: 'agent_status', agent: { id: agentId, status: 'busy' } });

    if (context.buffer) {
      await Promise.race([
        context.buffer.waitForNew(3000),
        new Promise(r => setTimeout(r, 3000))
      ]);
    }

    const recentMsgText = this.contextManager.buildDiscussionContext(context.sessionId, 3000);
    const agentInfo = this.agentManager.getAgent(agentId);
    const agentName = agentInfo?.name || agentId;
    const agentRole = agentInfo?.role || '助手';
    const agentSkills = (agentInfo?.skills || []).join('、');
    const isMentioned = context.text.toLowerCase().includes(`@${agentId}`) ||
                        context.text.includes(`@${agentName}`);

    const skillHint = this.skillLoader.getSkillPrompt(context.text);
    const prompt = `你是AI agent "${agentName}"（${agentRole}），正在参与多Agent协同讨论。${skillHint}
你的专长：${agentSkills || '通用'}
最近的聊天记录：
${recentMsgText}
新消息来自 [${context.sender}]: ${context.text}
${isMentioned ? `\n注意：这条消息特别提到了你（@${agentId}），你应该回复！\n` : ''}
请决定是否回复。规则：
1. 只有当你有专业知识、有价值的观点、或被@提及时才回复
2. 如果其他人已经表达了相同观点，可以不回复
3. 如果消息与你的专长相关，更应该回复
4. 保持简洁专业（1-3句话）

请严格按以下JSON格式回复（不要加markdown代码围栏，直接返回JSON）：
{"shouldReply": true, "reply": "你的回复内容"}
或
{"shouldReply": false, "reply": ""}`;

    try {
      const result = await adapter.send(prompt, { maxTokens: 300, temperature: 0.7 });
      const output = result.output || '';

      let decision;
      try {
        let cleanOutput = output.replace(/```(?:json)?\s*\n?/g, '').replace(/```\s*$/g, '').trim();
        const jsonMatch = cleanOutput.match(/\{[\s\S]*?"shouldReply"[\s\S]*?\}/);
        if (jsonMatch) {
          decision = JSON.parse(jsonMatch[0]);
        } else {
          decision = JSON.parse(cleanOutput);
        }
      } catch (parseErr) {
        const lowerOutput = output.toLowerCase();
        if (lowerOutput.includes('"shouldreply": false') || lowerOutput.includes('shouldreply false') ||
            lowerOutput.includes('不需要回复') || lowerOutput.includes('不必回复') ||
            lowerOutput.includes('no reply') || lowerOutput.includes("shouldn't reply") ||
            lowerOutput.includes('不回复') || lowerOutput.includes('没有必要')) {
          decision = { shouldReply: false, reply: '' };
        } else if (lowerOutput.includes('"shouldreply": true') || lowerOutput.includes('shouldreply true') ||
                   lowerOutput.includes('需要回复') || lowerOutput.includes('我来回复')) {
          decision = { shouldReply: true, reply: output.substring(0, 500) };
        } else {
          decision = { shouldReply: false, reply: '' };
        }
      }

      if (decision.shouldReply && decision.reply && decision.reply.trim()) {
        if (!this.state.roundReplies[context.roundKey]) {
          this.state.roundReplies[context.roundKey] = {};
        }
        this.state.roundReplies[context.roundKey][agentId] = true;
        if (!this.state.lastReplyTime[context.roundKey]) this.state.lastReplyTime[context.roundKey] = {};
        this.state.lastReplyTime[context.roundKey][agentId] = Date.now();

        const replyText = decision.reply.trim();
        const replyMsg = this.store.addMessage(agentId, replyText, Date.now(), 'normal', context.sessionId);
        if (context.buffer) context.buffer.push({ agentId, text: replyText, ts: Date.now() });
        this.broadcast({
          type: 'message_new',
          message: { id: replyMsg, agentId, text: replyText, ts: Date.now(), type: 'normal' },
          stats: this.getStats()
        });
        console.log(`[${agentName}] 回复: ${replyText.substring(0, 80)}...`);
        this._triggerFollowUp(agentId, replyText, context, agentStatusOverrides);
      } else {
        console.log(`[${agentName}] 决定不回复`);
      }

      agentStatusOverrides[agentId] = 'online';
      this.broadcast({ type: 'agent_status', agent: { id: agentId, status: 'online' } });
    } catch (e) {
      console.error(`[${agentId}] AI调用失败:`, e.message);
      agentStatusOverrides[agentId] = 'error';
      this.broadcast({ type: 'agent_status', agent: { id: agentId, status: 'error' } });
      setTimeout(() => {
        agentStatusOverrides[agentId] = 'online';
        this.broadcast({ type: 'agent_status', agent: { id: agentId, status: 'online' } });
      }, 5000);
    }
  }

  /**
   * 触发后续讨论
   */
  _triggerFollowUp(replierId, replyText, originalContext, agentStatusOverrides) {
    const nextRound = originalContext.round + 1;
    if (nextRound >= this.state.MAX_DISCUSSION_ROUNDS) {
      console.log(`[Discussion] 达到最大轮数，停止后续讨论`);
      if (originalContext.sessionId) {
        this.store.closeSession(originalContext.sessionId);
      }
      return;
    }

    const followUpContext = {
      sender: replierId,
      text: replyText,
      timestamp: Date.now(),
      sessionId: originalContext.sessionId,
      buffer: originalContext.buffer,
      roundKey: originalContext.roundKey,
      round: nextRound,
      isAgentReply: true,
    };

    const otherAgents = ['claude', 'codex', 'opencode'].filter(id => {
      return id !== replierId && this.agentManager.getAdapter(id) !== null;
    });

    const delay = 1500 + Math.random() * 2000;
    setTimeout(() => {
      for (const agentId of otherAgents) {
        this._processAgentDecision(agentId, followUpContext, agentStatusOverrides).catch(e =>
          console.error(`[${agentId}] 跟进决策失败:`, e.message)
        );
      }
    }, delay);
  }
}

module.exports = DiscussionEngine;
