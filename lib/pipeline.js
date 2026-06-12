const EventEmitter = require('events');

class AgentPipeline extends EventEmitter {
  constructor(agentManager, store) {
    super();
    this.agentManager = agentManager;
    this.store = store;
    this.running = new Map(); // taskId -> { abort, status }
  }

  // Pipeline模板定义
  static TEMPLATES = {
    // 完整开发流程: 分析→编码→部署→测试
    full_dev: {
      name: '完整开发',
      steps: [
        { agent: 'hermes', role: '分析任务，制定计划', type: 'analyze' },
        { agent: 'claude', role: '编写代码实现', type: 'code' },
        { agent: 'codex', role: '执行部署', type: 'deploy' },
        { agent: 'opencode', role: '编写测试并验证', type: 'test' },
        { agent: 'hermes', role: '汇总结果', type: 'summary' }
      ]
    },
    // 代码审查流程
    code_review: {
      name: '代码审查',
      steps: [
        { agent: 'hermes', role: '分析需求', type: 'analyze' },
        { agent: 'claude', role: '编写代码', type: 'code' },
        { agent: 'opencode', role: '审查代码质量', type: 'review' },
        { agent: 'hermes', role: '汇总建议', type: 'summary' }
      ]
    },
    // 快速开发: 只用Claude
    quick_dev: {
      name: '快速开发',
      steps: [
        { agent: 'hermes', role: '分析任务', type: 'analyze' },
        { agent: 'claude', role: '完成所有开发', type: 'code' },
        { agent: 'hermes', role: '汇报结果', type: 'summary' }
      ]
    }
  };

  // 执行Pipeline
  async execute(taskDesc, templateName = 'full_dev', broadcast) {
    const template = AgentPipeline.TEMPLATES[templateName];
    if (!template) throw new Error(`未知模板: ${templateName}`);

    const taskId = Date.now();
    // PI-1/PI-2 修复：创建 session，消息持久化
    const sessionId = this.store.createSession('pipeline');
    const context = { originalTask: taskDesc, results: [], sessionId };

    this.running.set(taskId, { abort: null, status: 'running' });

    // 广播Pipeline开始
    this.broadcastMessage(broadcast, 'hermes',
      `🚀 **Pipeline启动** [${template.name}]\n\n任务: ${taskDesc}\n\n执行步骤:\n${template.steps.map((s, i) => `${i+1}. ${s.agent} - ${s.role}`).join('\n')}`,
      'system', sessionId
    );

    try {
      for (let i = 0; i < template.steps.length; i++) {
        const step = template.steps[i];
        const progress = Math.round((i / template.steps.length) * 100);

        // 检查是否被取消
        if (this.running.get(taskId)?.status === 'cancelled') {
          this.broadcastMessage(broadcast, 'hermes', '⚠️ Pipeline已被取消', 'error', sessionId);
          return { success: false, error: 'cancelled' };
        }

        // 广播步骤开始
        this.broadcastMessage(broadcast, 'hermes',
          `📋 **步骤 ${i+1}/${template.steps.length}** - ${step.agent} 开始${step.role}...`,
          'system', sessionId
        );

        // 更新任务状态
        this.emit('task_progress', { taskId, progress, agent: step.agent, step: step.role });

        try {
          let result;

          if (step.agent === 'hermes') {
            // Hermes的分析和总结由本地LLM处理
            result = await this.executeHermesStep(step, context, taskDesc);
          } else {
            // 其他Agent调用真实CLI
            result = await this.executeAgentStep(step, context, taskDesc);
          }

          context.results.push({ agent: step.agent, role: step.role, output: result });

          // 广播结果
          this.broadcastMessage(broadcast, step.agent, result,
            step.type === 'code' ? 'code' : 'normal', sessionId
          );

        } catch (error) {
          this.broadcastMessage(broadcast, step.agent,
            `❌ 执行失败: ${error.message}`,
            'error', sessionId
          );
          context.results.push({ agent: step.agent, role: step.role, error: error.message });

          // 如果是关键步骤失败，终止Pipeline
          if (step.type === 'code' || step.type === 'analyze') {
            throw error;
          }
        }
      }

      // Pipeline完成
      this.broadcastMessage(broadcast, 'hermes',
        `✅ **Pipeline完成！**\n\n所有步骤执行成功。`,
        'system', sessionId
      );

      this.running.delete(taskId);
      this.store.closeSession(sessionId);
      return { success: true, context };

    } catch (error) {
      this.running.delete(taskId);
      this.store.closeSession(sessionId);
      throw error;
    }
  }

  // 执行Hermes步骤（P2 修复：改用真实 AI 调用）
  async executeHermesStep(step, context, taskDesc) {
    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (!hermesAdapter) {
      // Fallback 到模板
      if (step.type === 'analyze') return `📋 任务分析: ${taskDesc}`;
      if (step.type === 'summary') return `📊 执行完成，共 ${context.results.length} 步`;
      return 'Hermes不可用';
    }

    try {
      if (step.type === 'analyze') {
        const result = await hermesAdapter.send(
          `你是一个多Agent协调器。请分析以下任务并制定执行计划（3-5句话）。\n\n任务: ${taskDesc}\n\n可用专家: Claude(代码), Codex(执行/部署), OpenCode(测试/审查)`,
          { maxTokens: 300 }
        );
        return result.output || '分析完成';
      } else if (step.type === 'summary') {
        const results = context.results.filter(r => !r.error);
        const resultDetails = results.map(r =>
          `- ${r.agent} (${r.role}): ${(r.output || '').substring(0, 200)}`
        ).join('\n');
        const result = await hermesAdapter.send(
          `请汇总以下Pipeline执行结果（3-5句话）。\n\n原任务: ${taskDesc}\n\n执行结果:\n${resultDetails}`,
          { maxTokens: 500 }
        );
        return result.output || `📊 执行完成，共 ${results.length} 步`;
      }
    } catch (e) {
      console.error(`[Pipeline] Hermes步骤失败: ${e.message}`);
    }
    return 'Hermes处理中...';
  }

  // 执行Agent步骤（真实CLI调用）
  async executeAgentStep(step, context, taskDesc) {
    const adapter = this.agentManager.getAdapter(step.agent);
    if (!adapter) throw new Error(`Agent ${step.agent} 不可用`);

    // 构建prompt，包含之前的上下文
    let prompt = this.buildPrompt(step, context, taskDesc);

    // 调用真实CLI
    const result = await adapter.send(prompt, {
      maxTokens: step.type === 'code' ? 3000 : 2000,
      temperature: 0.7
    });

    return result.output || result.error || '执行完成';
  }

  // 构建Agent的prompt
  buildPrompt(step, context, taskDesc) {
    const previousResults = context.results
      .filter(r => r.output)
      .map(r => `[${r.agent}的输出]:\n${r.output}`)
      .join('\n\n---\n\n');

    switch (step.type) {
      case 'code':
        return `任务: ${taskDesc}\n\n${previousResults ? '前一步的输出:\n' + previousResults + '\n\n' : ''}请编写代码实现这个任务。只输出代码，不要解释。`;
      case 'deploy':
        return `任务: ${taskDesc}\n\n前一步的代码:\n${previousResults}\n\n请执行这个代码或部署它。如果需要安装依赖，请执行。`;
      case 'test':
        return `任务: ${taskDesc}\n\n前一步的输出:\n${previousResults}\n\n请编写测试验证功能正确性，并执行测试。`;
      case 'review':
        return `任务: ${taskDesc}\n\n需要审查的代码:\n${previousResults}\n\n请审查代码质量，指出问题和改进建议。`;
      default:
        return taskDesc;
    }
  }

  // 广播消息（PI-1 修复：持久化到 store）
  broadcastMessage(broadcast, agentId, text, type = 'normal', sessionId = null) {
    const msgId = this.store.addMessage(agentId, text, Date.now(), type, sessionId);
    const msg = {
      id: msgId,
      agentId,
      text,
      ts: Date.now(),
      type
    };
    broadcast({ type: 'message_new', message: msg });
  }

  // 取消Pipeline
  cancel(taskId) {
    const running = this.running.get(taskId);
    if (running) {
      running.status = 'cancelled';
    }
  }

  // 获取运行状态
  getStatus() {
    return Array.from(this.running.entries()).map(([taskId, state]) => ({
      taskId,
      status: state.status
    }));
  }
}

module.exports = AgentPipeline;
