const EventEmitter = require('events');

class AutoMode extends EventEmitter {
  constructor(agentManager, store, pipeline, taskEngine) {
    super();
    this.agentManager = agentManager;
    this.store = store;
    this.pipeline = pipeline;
    this.taskEngine = taskEngine; // 新增：任务引擎引用
    this.active = false;
    this.currentTask = null;
    this.taskQueue = [];
    this.conversationHistory = [];
    this.round = 0;
    this.maxRounds = 100;
    this.sessionId = null; // AM-1 修复：会话 ID

    // 监听任务引擎事件 - 实现求助/接手循环
    if (this.taskEngine) {
      this.setupTaskEngineListeners();
    }
  }

  // ========== 设置任务引擎监听器 ==========
  setupTaskEngineListeners() {
    // P0 修复：监听 agent_message 事件中的 help_request 类型（TaskEngine 实际发出的事件）
    this.taskEngine.on('agent_message', ({ agentId, text, type, meta }) => {
      if (type === 'help_request' && meta?.helpId) {
        // 自动尝试让其他 agent 接手
        const helpRequest = this.taskEngine.helpRequests?.get(meta.helpId);
        if (helpRequest && helpRequest.status === 'open') {
          this.handleHelpRequest(helpRequest, { id: meta.taskId }, { id: meta.subtaskId, agent: agentId });
        }
      }
    });

    // 任务完成时
    this.taskEngine.on('task_completed', ({ task }) => {
      this.emit('broadcast', {
        type: 'message_new',
        message: {
          id: Date.now(),
          agentId: 'hermes',
          text: `🎯 任务完成！\n\n${task.summary || task.original}`,
          ts: Date.now(),
          type: 'system',
          taskId: task.id,
        }
      });
    });

    // 子任务开始时
    this.taskEngine.on('subtask_started', ({ task, subtask }) => {
      this.emit('broadcast', {
        type: 'message_new',
        message: {
          id: Date.now(),
          agentId: 'hermes',
          text: `▶️ ${subtask.agent} 开始执行: ${subtask.desc}`,
          ts: Date.now(),
          type: 'system',
          taskId: task.id,
          subtaskId: subtask.id,
        }
      });
    });

    // 子任务完成时
    this.taskEngine.on('subtask_completed', ({ task, subtask }) => {
      this.emit('broadcast', {
        type: 'message_new',
        message: {
          id: Date.now(),
          agentId: subtask.agent,
          text: `✅ 子任务完成: ${subtask.desc}\n\n${subtask.result ? subtask.result.substring(0, 500) : ''}`,
          ts: Date.now(),
          type: 'result',
          taskId: task.id,
          subtaskId: subtask.id,
        }
      });
    });
  }

  // ========== 处理求助请求 ==========
  async handleHelpRequest(helpRequest, task, subtask) {
    // 广播求助消息给所有客户端
    this.emit('broadcast', {
      type: 'message_new',
      message: {
        id: Date.now(),
        agentId: helpRequest.requester,
        text: `🆘 **求助！**\n\n执行任务遇到问题:\n${helpRequest.problem}\n\n任务描述: ${helpRequest.context}\n\n其他Agent可以点击"接手"来帮助解决！`,
        ts: Date.now(),
        type: 'help',
        helpId: helpRequest.id,
        taskId: task.id,
        subtaskId: subtask.id,
      }
    });

    // 广播求助事件（前端会显示接手按钮）
    this.emit('broadcast', {
      type: 'help_requested',
      helpRequest: {
        id: helpRequest.id,
        taskId: helpRequest.taskId,
        subtaskId: helpRequest.subtaskId,
        requester: helpRequest.requester,
        problem: helpRequest.problem,
        context: helpRequest.context,
        status: helpRequest.status,
      }
    });

    // 尝试让其他可用agent自动接手
    const availableAgents = ['claude', 'codex', 'opencode'].filter(id =>
      id !== helpRequest.requester &&
      this.agentManager.getAdapter(id) !== null
    );

    // 等待一段时间看是否有人主动接手
    await this.delay(3000);

    // 如果还没有人接手，让Hermes强制分配
    if (helpRequest.status === 'open' && availableAgents.length > 0) {
      const nextAgent = availableAgents[0];
      this.emit('broadcast', {
        type: 'message_new',
        message: {
          id: Date.now(),
          agentId: 'hermes',
          text: `📢 没人主动接手，我来分配：${nextAgent}，请你来解决这个问题。`,
          ts: Date.now(),
          type: 'system',
        }
      });

      try {
        await this.taskEngine.offerHelp(helpRequest.id, nextAgent, 'Hermes分配我来解决');
      } catch (e) {
        console.error('[AutoMode] 强制分配失败:', e.message);
      }
    }
  }

  // ========== 启动Auto模式 ==========
  async start(initialTask, broadcast) {
    if (this.active) return;

    this.active = true;
    this.round = 0;
    this.conversationHistory = [];
    this.currentTask = initialTask;
    // AM-1 修复：创建 session，消息持久化到 store
    this.sessionId = this.store.createSession('auto');

    // 广播Auto模式启动
    this.broadcastMessage(broadcast, 'hermes',
      `🤖 **Auto模式已启动！**\n\n初始任务: ${initialTask}\n\n我将协调团队自主完成任务。点击"停止Auto模式"可随时关闭。`,
      'system'
    );

    // 开始第一个任务
    await this.executeRound(initialTask, broadcast);
  }

  // 执行一轮对话
  async executeRound(task, broadcast) {
    if (!this.active || this.round >= this.maxRounds) {
      await this.stop(broadcast);
      return;
    }

    this.round++;
    this.currentTask = task;

    // 广播轮次状态更新
    broadcast({ type: 'auto_mode_status', status: this.getStatus() });

    // Hermes分析任务
    await this.executeHermesAnalysis(task, broadcast);

    // 根据任务类型选择执行方式
    const taskType = this.analyzeTaskType(task);

    switch (taskType) {
      case 'code':
        await this.executeCodeTask(task, broadcast);
        break;
      case 'review':
        await this.executeCodeReview(task, broadcast);
        break;
      case 'discuss':
        await this.executeDiscussion(task, broadcast);
        break;
      default:
        await this.executeGeneralTask(task, broadcast);
    }

    // 等待一段时间再继续
    await this.delay(3000);

    // 生成下一个任务（基于当前结果）（EH-4 修复：添加 try/catch 防止静默死亡）
    if (this.active) {
      try {
        const nextTask = await this.generateNextTask(broadcast);
        if (nextTask) {
          await this.executeRound(nextTask, broadcast);
        } else {
          await this.stop(broadcast);
        }
      } catch (e) {
        console.error('[AutoMode] executeRound 递归调用失败:', e.message);
        await this.stop(broadcast);
      }
    }
  }

  // Hermes分析任务
  async executeHermesAnalysis(task, broadcast) {
    const analysis = this.generateHermesAnalysis(task);
    this.broadcastMessage(broadcast, 'hermes', analysis, 'normal');
    this.conversationHistory.push({ agent: 'hermes', text: analysis });
  }

  // 生成Hermes分析
  generateHermesAnalysis(task) {
    const analyses = [
      `📋 **第${this.round}轮分析**\n\n当前任务: ${task}\n\n我来分析一下需要什么步骤...`,
      `🔍 **任务分析**\n\n"${task}"\n\n让我看看团队谁能处理这个...`,
      `💡 **思考中**\n\n任务: ${task}\n\n我需要协调团队资源来完成这个任务...`,
    ];
    return analyses[Math.floor(Math.random() * analyses.length)];
  }

  // 执行代码任务 - 让所有Agent参与
  async executeCodeTask(task, broadcast) {
    this.broadcastMessage(broadcast, 'hermes',
      `🎯 Claude Code，请实现: ${task}`, 'system');

    try {
      const claudeAdapter = this.agentManager.getAdapter('claude');
      if (claudeAdapter) {
        this.broadcastMessage(broadcast, 'claude', '收到，开始编码...', 'normal');
        const result = await claudeAdapter.send(task, { maxTurns: 5, timeout: 60000 });
        const codeOutput = result.output || '编码完成';
        this.broadcastMessage(broadcast, 'claude', codeOutput, 'code');
        this.conversationHistory.push({ agent: 'claude', text: codeOutput });

        // 让Codex执行
        await this.delay(1500);
        const codexAdapter = this.agentManager.getAdapter('codex');
        if (codexAdapter) {
          this.broadcastMessage(broadcast, 'hermes', '🔧 Codex，请执行代码', 'system');
          try {
            const codexResult = await codexAdapter.send(
              `请执行以下代码:\n${codeOutput}`,
              { maxTokens: 2000, temperature: 0.7 }
            );
            this.broadcastMessage(broadcast, 'codex', codexResult.output || '执行完成', 'normal');
            this.conversationHistory.push({ agent: 'codex', text: codexResult.output });
          } catch (e) {
            this.broadcastMessage(broadcast, 'codex', `⚠️ 执行跳过: ${e.message}`, 'error');
          }
        }

        // 让OpenCode审查
        await this.delay(1500);
        await this.executeCodeReview(codeOutput, broadcast);
      }
    } catch (e) {
      this.broadcastMessage(broadcast, 'claude', `❌ 编码失败: ${e.message}`, 'error');
    }
  }

  // 执行代码审查
  async executeCodeReview(code, broadcast) {
    if (!this.active) return;
    this.broadcastMessage(broadcast, 'hermes',
      '📝 OpenCode，请审查代码质量', 'system');

    try {
      const adapter = this.agentManager.getAdapter('opencode');
      if (adapter) {
        const result = await adapter.send(
          `请审查以下代码的质量和潜在问题:\n\n${code}`,
          { maxTokens: 2000, temperature: 0.7 }
        );
        this.broadcastMessage(broadcast, 'opencode', result.output || '审查完成', 'normal');
        this.conversationHistory.push({ agent: 'opencode', text: result.output });
      }
    } catch (e) {
      this.broadcastMessage(broadcast, 'opencode', `❌ 审查失败: ${e.message}`, 'error');
    }
  }

  // 执行讨论任务 - 让所有可用Agent参与
  async executeDiscussion(topic, broadcast) {
    const availableAgents = ['claude', 'codex', 'opencode'].filter(agent => {
      return this.agentManager.getAdapter(agent) !== null;
    });

    for (const agent of availableAgents) {
      if (!this.active) break;

      this.broadcastMessage(broadcast, 'hermes',
        `💬 ${agent}，你对"${topic}"有什么看法？`, 'system');

      try {
        const adapter = this.agentManager.getAdapter(agent);
        const result = await adapter.send(
          `关于"${topic}"，请发表你的专业意见（简短）`,
          { maxTokens: 1500, temperature: 0.7 }
        );
        this.broadcastMessage(broadcast, agent, result.output || '我没有意见', 'normal');
        this.conversationHistory.push({ agent, text: result.output });
        await this.delay(1500);
      } catch (e) {
        this.broadcastMessage(broadcast, agent, `⚠️ 发言失败: ${e.message}`, 'error');
      }
    }
  }

  // 执行通用任务
  async executeGeneralTask(task, broadcast) {
    const agentPriority = ['claude', 'opencode', 'codex'];
    let selectedAgent = null;

    for (const agent of agentPriority) {
      const adapter = this.agentManager.getAdapter(agent);
      if (adapter) {
        selectedAgent = agent;
        break;
      }
    }

    if (!selectedAgent) {
      this.broadcastMessage(broadcast, 'hermes', '⚠️ 没有可用的Agent', 'error');
      return;
    }

    this.broadcastMessage(broadcast, 'hermes',
      `🎯 分配给${selectedAgent}: ${task}`, 'system');

    try {
      const adapter = this.agentManager.getAdapter(selectedAgent);
      const result = await adapter.send(task, { maxTokens: 2000, temperature: 0.7 });
      this.broadcastMessage(broadcast, selectedAgent, result.output || '完成', 'normal');
      this.conversationHistory.push({ agent: selectedAgent, text: result.output });
    } catch (e) {
      this.broadcastMessage(broadcast, selectedAgent, `❌ 失败: ${e.message}`, 'error');
    }
  }

  // 生成下一个任务（P1 修复：用 AI 基于上下文生成，而非随机选择）
  async generateNextTask(broadcast) {
    if (this.round >= this.maxRounds - 1) {
      return null;
    }

    // P1 修复：用 Hermes AI 基于对话历史生成下一个任务
    try {
      const hermesAdapter = this.agentManager.getAdapter('hermes');
      if (hermesAdapter && this.conversationHistory.length > 0) {
        const recentHistory = this.conversationHistory.slice(-5)
          .map(h => `[${h.agent}]: ${(h.text || '').substring(0, 200)}`)
          .join('\n');
        const result = await hermesAdapter.send(
          `Auto模式第${this.round}轮。基于以下对话历史，生成下一个最有价值的任务（一句话，20字以内）。只返回任务文本，不要JSON或其他格式。\n\n对话历史:\n${recentHistory}`,
          { maxTokens: 100, temperature: 0.7 }
        );
        const nextTask = (result.output || '').trim().replace(/^["']|["']$/g, '');
        if (nextTask && nextTask.length > 5 && nextTask.length < 100) {
          return nextTask;
        }
      }
    } catch (e) {
      console.error('[AutoMode] AI生成下一个任务失败:', e.message);
    }

    // Fallback: 使用预设列表
    const fallbackTasks = [
      '优化刚才的代码性能', '添加错误处理机制', '编写单元测试',
      '改进代码可读性', '总结当前进度', '审查刚才的实现',
    ];
    return fallbackTasks[this.round % fallbackTasks.length];
  }

  // 分析任务类型
  analyzeTaskType(task) {
    const codeKeywords = ['写', '代码', '实现', '开发', '函数', '脚本', '程序', '编码'];
    const reviewKeywords = ['审查', '检查', '测试', '验证', '质量', '评审'];
    const discussKeywords = ['讨论', '分析', '设计', '方案', '建议', '评估'];

    if (codeKeywords.some(k => task.includes(k))) return 'code';
    if (reviewKeywords.some(k => task.includes(k))) return 'review';
    if (discussKeywords.some(k => task.includes(k))) return 'discuss';
    return 'general';
  }

  // 停止Auto模式
  async stop(broadcast) {
    this.active = false;
    // AM-1 修复：关闭 session
    if (this.sessionId) {
      this.store.closeSession(this.sessionId);
      this.sessionId = null;
    }
    this.broadcastMessage(broadcast, 'hermes',
      `🛑 **Auto模式已停止！**\n\n共执行 ${this.round} 轮对话。\n\n历史记录已保存。`,
      'system'
    );
    broadcast({ type: 'auto_mode_stopped', status: this.getStatus() });
  }

  pause() {
    this.active = false;
  }

  resume(broadcast) {
    if (this.conversationHistory.length > 0) {
      this.active = true;
      const lastTask = this.conversationHistory[this.conversationHistory.length - 1].text;
      this.executeRound(lastTask, broadcast);
    }
  }

  // 广播消息（AM-1 修复：持久化到 store）
  broadcastMessage(broadcast, agentId, text, type) {
    const msgId = this.store.addMessage(agentId, text, Date.now(), type || 'normal', this.sessionId);
    const msg = {
      id: msgId,
      agentId,
      text,
      ts: Date.now(),
      type
    };
    broadcast({ type: 'message_new', message: msg });
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  getStatus() {
    return {
      active: this.active,
      round: this.round,
      taskQueue: this.taskQueue.length,
      historyLength: this.conversationHistory.length,
      currentTask: this.currentTask
    };
  }
}

module.exports = AutoMode;
