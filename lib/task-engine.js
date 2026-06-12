/**
 * TaskEngine v2 - 7-Step Multi-Agent Task Lifecycle
 *
 * Step 1: User publishes task
 * Step 2: Hermes decomposes + assigns subtasks
 * Step 3: Experts evaluate (feasible → plan; reject → alternative)
 * Step 4: Experts execute (help request / decision request if stuck)
 * Step 5: Cross-agent collaboration
 * Step 6: Hermes verifies results
 * Step 7: Summary (normal → user review; auto → optimize loop)
 */
const EventEmitter = require('events');

const MESSAGE_TYPES = {
  TASK_ASSIGN: 'task_assign',
  PLAN_SUBMIT: 'plan_submit',
  PLAN_REJECT: 'plan_reject',
  PLAN_APPROVE: 'plan_approve',
  TASK_RESULT: 'task_result',
  TASK_REJECT: 'task_reject',
  HELP_REQUEST: 'help_request',
  DECISION_REQUEST: 'decision_request',
  DECISION_FEEDBACK: 'decision_feedback',
  CROSS_COLLAB: 'cross_collab',
  DISCUSSION: 'discussion',
  FINAL_REVIEW: 'final_review',
  AUTO_OPTIMIZE: 'auto_optimize',
};

const TASK_STATES = [
  'created', 'decomposing', 'assigned', 'evaluating',
  'plan_submitted', 'plan_approved', 'executing',
  'result_submitted', 'verifying', 'completed', 'failed',
  'optimizing', 'awaiting_review',
];

class TaskEngine extends EventEmitter {
  constructor(agentManager, store, contextManager = null) {
    super();
    this.agentManager = agentManager;
    this.store = store;
    this.contextManager = contextManager;
    this.tasks = new Map();
    this.helpRequests = new Map();
    this.decisions = new Map();
    this.maxAutoRounds = 5;

    // Agent名称映射（Hermes返回的名称 → 内部ID）
    this.agentNameMap = {
      'claude code': 'claude',
      'claude': 'claude',
      'codex': 'codex',
      'codex++': 'codex',
      'opencode': 'opencode',
      'open code': 'opencode',
      'hermes': 'hermes',
    };
  }

  // 标准化agent名称
  _normalizeAgent(name) {
    if (!name) return 'claude';
    const lower = name.toLowerCase().trim();
    return this.agentNameMap[lower] || 'claude';
  }

  // ML-3/ML-4/ML-5 修复：定期清理已完成的 task/helpRequest/decision（保留最近100个task）
  _cleanupOldEntries() {
    const MAX_TASKS = 100;
    const MAX_HELP = 50;
    const MAX_DECISIONS = 50;

    if (this.tasks.size > MAX_TASKS) {
      const entries = [...this.tasks.entries()]
        .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
      // 保留最近的 MAX_TASKS 个
      for (const [id] of entries.slice(MAX_TASKS)) {
        this.tasks.delete(id);
      }
    }
    if (this.helpRequests.size > MAX_HELP) {
      const entries = [...this.helpRequests.entries()]
        .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
      for (const [id] of entries.slice(MAX_HELP)) {
        this.helpRequests.delete(id);
      }
    }
    if (this.decisions.size > MAX_DECISIONS) {
      const entries = [...this.decisions.entries()]
        .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
      for (const [id] of entries.slice(MAX_DECISIONS)) {
        this.decisions.delete(id);
      }
    }
  }

  // ========== Step 1: User publishes task ==========
  async publishTask(taskText, userId = 'user', mode = 'normal') {
    const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    // 创建任务专属会话（P0 修复：会话隔离）
    const sessionId = this.store.createSession('task', taskId);
    const task = {
      id: taskId,
      original: taskText,
      mode, // 'normal' | 'auto'
      status: 'created',
      subtasks: [],
      createdBy: userId,
      createdAt: Date.now(),
      autoRound: 0,
      sessionId,
      history: [{ state: 'created', ts: Date.now() }],
    };
    this.tasks.set(taskId, task);
    this.emit('task_published', { task });

    // Step 2: decompose
    this.decomposeAndAssign(task).catch(e => {
      console.error('[TaskEngine] decompose error:', e.message);
      task.status = 'failed';
      this.emit('task_failed', { task, error: e.message });
    });

    return task;
  }

  // ========== Step 2: Hermes decomposes + assigns ==========
  async decomposeAndAssign(task) {
    task.status = 'decomposing';
    this._pushHistory(task, 'decomposing');
    this.emit('task_status', { task });

    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (!hermesAdapter) {
      task.subtasks = this._autoDecompose(task.original);
    } else {
      try {
        const result = await hermesAdapter.send(
          `你是多Agent系统的主脑Hermes。请拆解以下任务为可执行子任务。

任务: ${task.original}
模式: ${task.mode}
${task.autoRound > 0 ? `当前是Auto模式第${task.autoRound}轮优化，请生成优化子任务。` : ''}

可用专家:
- claude: 代码/架构/写作专家
- codex: 执行/部署/自动化专家  
- opencode: 测试/审查/质量专家

请返回JSON（只返回JSON）：
{
  "analysis": "任务分析（一句话）",
  "subtasks": [
    {
      "id": "1",
      "agent": "claude",
      "desc": "具体可执行的任务描述",
      "depends": [],
      "criteria": "验收标准"
    }
  ]
}`,
          { maxTokens: 2000 }
        );

        const output = result.output || '';
        // P2 修复：strip code fences + 非贪婪匹配 + 限制 subtask 数量
        let cleanOutput = output.replace(/```(?:json)?\s*\n?/g, '').replace(/```\s*$/g, '').trim();
        const jsonMatch = cleanOutput.match(/\{[\s\S]*?"subtasks"[\s\S]*?\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          // 限制最多 8 个子任务
          const rawSubtasks = (parsed.subtasks || []).slice(0, 8);
          task.subtasks = rawSubtasks.map(st => ({
            id: String(st.id || st.step || (task.subtasks.length + 1)),
            agent: this._normalizeAgent(st.agent),
            desc: st.desc || st.description || st.task || '',
            depends: (st.depends || []).map(d => String(d)),
            criteria: st.criteria || '按要求完成',
            status: 'pending',
            assignedTo: this._normalizeAgent(st.agent),
            result: null,
            plan: null,
            retryCount: 0,
          }));
          if (parsed.analysis) task.analysis = parsed.analysis;
        } else {
          console.warn('[TaskEngine] Hermes分解JSON解析失败，使用自动分解 fallback');
          task.subtasks = this._autoDecompose(task.original);
        }
      } catch (e) {
        console.error('[TaskEngine] Hermes decompose failed:', e.message);
        task.subtasks = this._autoDecompose(task.original);
      }
    }

    task.status = 'assigned';
    this._pushHistory(task, 'assigned');
    this.emit('task_decomposed', { task });

    // Broadcast assignment messages to each expert
    for (const st of task.subtasks) {
      this.emit('agent_message', {
        agentId: 'hermes',
        text: `📋 [任务分派] → ${st.agent}\n\n子任务 #${st.id}: ${st.desc}\n验收标准: ${st.criteria || '按要求完成'}`,
        type: MESSAGE_TYPES.TASK_ASSIGN,
        meta: { taskId: task.id, subtaskId: st.id, targetAgent: st.agent },
      });
    }

    // Step 3: experts evaluate
    await this._expertEvaluation(task);
  }

  // ========== Step 3: Expert evaluation ==========
  async _expertEvaluation(task) {
    task.status = 'evaluating';
    this._pushHistory(task, 'evaluating');
    this.emit('task_status', { task });

    const evalPromises = task.subtasks
      .filter(st => st.status === 'pending')
      .map(st => this._evaluateSubtask(task, st));

    await Promise.allSettled(evalPromises);

    // Check if all subtasks have plans or are rejected
    const allPlanned = task.subtasks.every(st =>
      st.status === 'plan_submitted' || st.status === 'rejected' || st.status === 'completed'
    );

    if (allPlanned) {
      // Approve all plans and move to execution
      for (const st of task.subtasks) {
        if (st.status === 'plan_submitted') {
          st.status = 'plan_approved';
          this.emit('agent_message', {
            agentId: 'hermes',
            text: `✅ [方案批准] ${st.agent} 的执行方案已批准\n\n${st.plan || '按计划执行'}`,
            type: MESSAGE_TYPES.PLAN_APPROVE,
            meta: { taskId: task.id, subtaskId: st.id },
          });
        }
      }

      task.status = 'plan_approved';
      this._pushHistory(task, 'plan_approved');

      // Step 4: Execute
      await this._executeAll(task);
    }
  }

  async _evaluateSubtask(task, subtask) {
    const adapter = this.agentManager.getAdapter(subtask.agent);
    if (!adapter) {
      subtask.status = 'plan_submitted';
      subtask.plan = '无适配器，直接执行';
      return;
    }

    try {
      const otherSubtasks = task.subtasks
        .filter(s => s.id !== subtask.id)
        .map(s => `  #${s.id} [${s.agent}]: ${s.desc}`)
        .join('\n');

      const result = await adapter.send(
        `你是专家 "${subtask.agent}"，收到一个子任务需要评估可行性。

【原任务完整描述】
${task.original}

【你的子任务】
${subtask.desc}

【验收标准】
${subtask.criteria || '按要求完成'}

【其他子任务】
${otherSubtasks || '  无'}

请评估并返回JSON：
{
  "feasible": true/false,
  "plan": "具体执行步骤（写清楚每一步做什么）",
  "estimatedTime": "预估时间",
  "rejectionReason": "不可行原因（如果不feasible）",
  "alternative": "替代方案（如果不feasible）"
}`,
        { maxTokens: 1500 }
      );

      const output = result.output || '';
      let evalResult;
      try {
        const jsonMatch = output.match(/\{[\s\S]*\}/);
        evalResult = JSON.parse(jsonMatch[0]);
      } catch {
        // JSON解析失败，检查是否提到不可行
        const lowerOutput = output.toLowerCase();
        if (lowerOutput.includes('不可行') || lowerOutput.includes('不feasible') || lowerOutput.includes('无法完成')) {
          evalResult = { feasible: false, rejectionReason: output.substring(0, 500) };
        } else {
          evalResult = { feasible: true, plan: output.substring(0, 500) };
        }
      }

      if (evalResult.feasible) {
        subtask.status = 'plan_submitted';
        subtask.plan = evalResult.plan;
        subtask.estimatedTime = evalResult.estimatedTime;

        this.emit('agent_message', {
          agentId: subtask.agent,
          text: `📝 [方案提交] 子任务 #${subtask.id}\n\n执行计划:\n${evalResult.plan}\n\n预估时间: ${evalResult.estimatedTime || '未知'}`,
          type: MESSAGE_TYPES.PLAN_SUBMIT,
          meta: { taskId: task.id, subtaskId: subtask.id },
        });
      } else {
        // Expert rejects the plan
        subtask.status = 'rejected';
        subtask.rejectionReason = evalResult.rejectionReason;
        subtask.alternative = evalResult.alternative;

        this.emit('agent_message', {
          agentId: subtask.agent,
          text: `❌ [方案拒绝] 子任务 #${subtask.id}\n\n原因: ${evalResult.rejectionReason}\n替代方案: ${evalResult.alternative || '无'}`,
          type: MESSAGE_TYPES.PLAN_REJECT,
          meta: { taskId: task.id, subtaskId: subtask.id },
        });

        // Hermes handles the rejection
        await this._handleRejection(task, subtask, evalResult);
      }
    } catch (e) {
      console.error(`[TaskEngine] ${subtask.agent} evaluation failed:`, e.message);
      subtask.status = 'plan_submitted';
      subtask.plan = '评估失败，直接执行';
    }
  }

  async _handleRejection(task, subtask, evalResult) {
    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (!hermesAdapter) {
      // Auto-approve alternative
      subtask.status = 'plan_submitted';
      subtask.plan = evalResult.alternative || subtask.desc;
      return;
    }

    try {
      const result = await hermesAdapter.send(
        `专家 ${subtask.agent} 拒绝了子任务方案，请审核。

子任务: ${subtask.desc}
拒绝原因: ${evalResult.rejectionReason}
替代方案: ${evalResult.alternative || '无'}

请返回JSON：
{
  "decision": "approve_alternative" | "modify" | "reassign",
  "newAgent": "如果reassign，指定新专家",
  "modifiedPlan": "如果modify，修改后的方案",
  "reason": "决策原因"
}`,
        { maxTokens: 1000 }
      );

      const output = result.output || '';
      let decision;
      try {
        const jsonMatch = output.match(/\{[\s\S]*\}/);
        decision = JSON.parse(jsonMatch[0]);
      } catch {
        decision = { decision: 'approve_alternative', reason: '默认批准替代方案' };
      }

      this.emit('agent_message', {
        agentId: 'hermes',
        text: `🔀 [决策] ${decision.reason}`,
        type: 'system',
        meta: { taskId: task.id, subtaskId: subtask.id },
      });

      if (decision.decision === 'approve_alternative') {
        subtask.status = 'plan_submitted';
        subtask.plan = evalResult.alternative || subtask.desc;
      } else if (decision.decision === 'modify') {
        subtask.status = 'plan_submitted';
        subtask.plan = decision.modifiedPlan;
      } else if (decision.decision === 'reassign') {
        const newAgent = decision.newAgent || this._findAlternativeAgent(subtask.agent);
        subtask.agent = newAgent;
        subtask.assignedTo = newAgent;
        subtask.status = 'pending';
        // Re-evaluate with new agent
        await this._evaluateSubtask(task, subtask);
      }
    } catch (e) {
      subtask.status = 'plan_submitted';
      subtask.plan = evalResult.alternative || subtask.desc;
    }
  }

  // ========== Step 4: Expert execution ==========
  async _executeAll(task) {
    task.status = 'executing';
    this._pushHistory(task, 'executing');
    this.emit('task_status', { task });

    const completed = new Set();
    const maxIterations = 30;
    let iteration = 0;

    while (completed.size < task.subtasks.length && iteration < maxIterations) {
      iteration++;
      const ready = task.subtasks.filter(st =>
        (st.status === 'plan_approved' || st.status === 'pending') &&
        (st.depends || []).every(d => completed.has(d))
      );

      if (ready.length === 0) {
        const allDone = task.subtasks.every(st =>
          st.status === 'completed' || st.status === 'failed' || st.status === 'rejected'
        );
        if (allDone) break;
        console.log('[TaskEngine] Deadlock detected');
        break;
      }

      const promises = ready.map(st => this._executeSubtask(task, st));
      const results = await Promise.allSettled(promises);

      results.forEach((r, i) => {
        completed.add(ready[i].id);
      });
    }

    // Step 6: Verify
    await this._verifyAll(task);
  }

  async _executeSubtask(task, subtask) {
    subtask.status = 'executing';
    subtask.startedAt = Date.now();
    subtask.retryCount = subtask.retryCount || 0;
    this.emit('subtask_started', { task, subtask });

    // P0 修复：通过 manager.sendToAgent 路由，启用并发控制
    const sendFn = (prompt, opts) => this.agentManager.sendToAgent(subtask.agent, prompt, opts);
    const adapter = this.agentManager.getAdapter(subtask.agent);
    if (!adapter) {
      subtask.status = 'failed';
      subtask.error = `Agent ${subtask.agent} 不可用`;
      this.emit('subtask_failed', { task, subtask });
      return;
    }

    try {
      // P0 修复：使用 ContextManager 构建子任务上下文（按 token 预算裁剪）
      const context = this.contextManager
        ? this.contextManager.buildTaskContext(task, subtask, 2500)
        : task.subtasks
            .filter(s => s.id !== subtask.id && s.result)
            .map(s => `[${s.agent} #${s.id} 结果]: ${(s.result || '').substring(0, 300)}`)
            .join('\n\n');

      // P0 修复：通过 manager.sendToAgent 路由，启用并发控制
      const result = await sendFn(
        `你是专家 "${subtask.agent}"，请执行以下任务。

【原任务完整描述】
${task.original}

【你的子任务】
${subtask.desc}

【执行计划】
${subtask.plan || '按描述执行'}

【验收标准】
${subtask.criteria || '按要求完成'}
${context ? `\n【其他专家已完成的工作】\n${context}` : ''}

请直接执行任务，返回完整结果。如果是代码任务，请返回完整可运行的代码。不要只分析——直接动手做！`,
        { maxTokens: 4000 }
      );

      subtask.status = 'result_submitted';
      subtask.result = result.output;
      subtask.completedAt = Date.now();

      // 检测agent是否在询问决策（"是否继续"、"下一步"、"请确认"等）
      const resultText = (result.output || '').toLowerCase();
      const decisionKeywords = ['是否继续', '是否需要', '下一步', '请确认', '需要您', 'should i continue', 'what next', 'please confirm'];
      const isAskingDecision = decisionKeywords.some(kw => resultText.includes(kw));

      // P1 修复：检测协作请求信号（"需要codex帮助"、"请opencode审查"等）
      const collabKeywords = {
        claude: ['需要codex', '需要opencode', '请codex', '请opencode', 'ask codex', 'ask opencode', 'consult codex', 'consult opencode'],
        codex: ['需要claude', '需要opencode', '请claude', '请opencode', 'ask claude', 'ask opencode'],
        opencode: ['需要claude', '需要codex', '请claude', '请codex', 'ask claude', 'ask codex'],
      };
      const collabTargets = Object.entries(collabKeywords[subtask.agent] ? { [subtask.agent]: collabKeywords[subtask.agent] } : collabKeywords)
        .filter(([agent, kws]) => agent !== subtask.agent && kws.some(kw => resultText.includes(kw)))
        .map(([agent]) => agent);

      if (isAskingDecision) {
        // 自动触发决策流程
        this.emit('agent_message', {
          agentId: subtask.agent,
          text: `🤔 [请求决策] 子任务 #${subtask.id}\n\n${(result.output || '').substring(0, 600)}`,
          type: MESSAGE_TYPES.DECISION_REQUEST,
          meta: { taskId: task.id, subtaskId: subtask.id },
        });

        // Hermes决策
        const hermesAdapter = this.agentManager.getAdapter('hermes');
        if (hermesAdapter) {
          try {
            const decisionResult = await hermesAdapter.send(
              `专家 ${subtask.agent} 在执行任务时请求决策。

【原任务】${task.original}
【子任务】${subtask.desc}
【当前进展】${(result.output || '').substring(0, 800)}

请直接给出决策：继续/调整方向/停止。返回JSON：
{"choice": "继续|调整|停止", "reason": "原因", "nextStep": "下一步具体做什么"}`,
              { maxTokens: 500 }
            );

            const dOutput = decisionResult.output || '';
            let decision;
            try {
              const dJsonMatch = dOutput.match(/\{[\s\S]*\}/);
              decision = JSON.parse(dJsonMatch[0]);
            } catch {
              decision = { choice: '继续', reason: dOutput.substring(0, 200) };
            }

            this.emit('agent_message', {
              agentId: 'hermes',
              text: `✅ [决策] ${decision.choice}\n原因: ${decision.reason}\n${decision.nextStep ? '下一步: ' + decision.nextStep : ''}`,
              type: MESSAGE_TYPES.DECISION_FEEDBACK,
              meta: { taskId: task.id, subtaskId: subtask.id },
            });

            // 如果决策是停止，标记为失败
            if (decision.choice === '停止') {
              subtask.status = 'failed';
              subtask.error = 'Hermes决定停止此子任务';
            }
          } catch (e) {
            console.error('[TaskEngine] Auto-decision failed:', e.message);
          }
        }
      } else {
        this.emit('agent_message', {
          agentId: subtask.agent,
          text: `📤 [结果提交] 子任务 #${subtask.id}\n\n${(result.output || '').substring(0, 800)}${(result.output || '').length > 800 ? '\n...(已截断)' : ''}`,
          type: MESSAGE_TYPES.TASK_RESULT,
          meta: { taskId: task.id, subtaskId: subtask.id },
        });

        // P1 修复：检测到协作请求时，自动触发 cross-collab
        if (collabTargets.length > 0) {
          for (const targetAgent of collabTargets) {
            const collabMsg = `我在执行子任务 #${subtask.id} 时需要你的帮助。\n\n我的进展:\n${(result.output || '').substring(0, 500)}`;
            this.requestCrossCollab(task.id, subtask.agent, targetAgent, collabMsg).catch(e =>
              console.error(`[TaskEngine] Cross-collab failed: ${e.message}`)
            );
          }
        }
      }

      this.emit('subtask_completed', { task, subtask });
    } catch (error) {
      subtask.status = 'failed';
      subtask.error = error.message;

      this.emit('agent_message', {
        agentId: subtask.agent,
        text: `🆘 [求助] 子任务 #${subtask.id} 执行失败\n\n错误: ${error.message}\n\n请求Hermes重新分配或协助！`,
        type: MESSAGE_TYPES.HELP_REQUEST,
        meta: { taskId: task.id, subtaskId: subtask.id },
      });

      // Handle help request
      await this._handleHelpRequest(task, subtask, error.message);
    }
  }

  // ========== Step 4b: Help request handling ==========
  async _handleHelpRequest(task, subtask, errorMsg) {
    const helpId = `help_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const helpRequest = {
      id: helpId,
      taskId: task.id,
      subtaskId: subtask.id,
      requester: subtask.agent,
      problem: errorMsg,
      status: 'open',
      createdAt: Date.now(),
    };
    this.helpRequests.set(helpId, helpRequest);

    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (!hermesAdapter) {
      // Auto-reassign to another agent
      const newAgent = this._findAlternativeAgent(subtask.agent);
      await this._reassignSubtask(task, subtask, newAgent);
      return;
    }

    try {
      const result = await hermesAdapter.send(
        `专家 ${subtask.agent} 执行子任务失败，需要决策。

子任务: ${subtask.desc}
错误: ${errorMsg}

可用专家: claude, codex, opencode
当前失败专家: ${subtask.agent}

请返回JSON：
{
  "action": "reassign" | "retry" | "skip",
  "newAgent": "如果reassign，指定新专家",
  "reason": "决策原因"
}`,
        { maxTokens: 500 }
      );

      const output = result.output || '';
      let decision;
      try {
        const jsonMatch = output.match(/\{[\s\S]*\}/);
        decision = JSON.parse(jsonMatch[0]);
      } catch {
        decision = { action: 'reassign', newAgent: this._findAlternativeAgent(subtask.agent) };
      }

      if (decision.action === 'reassign') {
        const newAgent = decision.newAgent || this._findAlternativeAgent(subtask.agent);
        this.emit('agent_message', {
          agentId: 'hermes',
          text: `🔄 [重新分派] 子任务 #${subtask.id} 从 ${subtask.agent} 转交给 ${newAgent}\n原因: ${decision.reason || '执行失败'}`,
          type: 'system',
          meta: { taskId: task.id, subtaskId: subtask.id },
        });
        await this._reassignSubtask(task, subtask, newAgent);
      } else if (decision.action === 'retry') {
        // P1 修复：重试限制（最多 2 次）
        if (subtask.retryCount >= 2) {
          subtask.status = 'failed';
          subtask.error = `重试次数已达上限 (${subtask.retryCount})`;
          this.emit('agent_message', {
            agentId: 'hermes',
            text: `❌ [放弃] 子任务 #${subtask.id} 重试 ${subtask.retryCount} 次后仍失败`,
            type: 'system',
            meta: { taskId: task.id, subtaskId: subtask.id },
          });
        } else {
          subtask.retryCount = (subtask.retryCount || 0) + 1;
          subtask.status = 'plan_approved';
          subtask.error = null;
          await this._executeSubtask(task, subtask);
        }
      } else {
        subtask.status = 'failed';
        subtask.skipped = true;
      }

      helpRequest.status = 'resolved';
      helpRequest.resolution = decision;
    } catch (e) {
      const newAgent = this._findAlternativeAgent(subtask.agent);
      await this._reassignSubtask(task, subtask, newAgent);
      helpRequest.status = 'resolved';
    }
  }

  async _reassignSubtask(task, subtask, newAgent) {
    subtask.agent = newAgent;
    subtask.assignedTo = newAgent;
    subtask.status = 'plan_approved';
    subtask.error = null;
    await this._executeSubtask(task, subtask);
  }

  // ========== Step 5: Decision request handling ==========
  async handleDecisionRequest(taskId, agentId, question, options) {
    const task = this.tasks.get(taskId);
    if (!task) return { success: false, error: 'Task not found' };

    const decisionId = `dec_${Date.now()}`;
    const decision = {
      id: decisionId,
      taskId,
      requester: agentId,
      question,
      options,
      status: 'pending',
      responses: [],
      createdAt: Date.now(),
    };
    this.decisions.set(decisionId, decision);

    this.emit('agent_message', {
      agentId,
      text: `🤔 [请求决策] ${question}\n\n选项:\n${(options || []).map((o, i) => `${i + 1}. ${o}`).join('\n')}`,
      type: MESSAGE_TYPES.DECISION_REQUEST,
      meta: { taskId, decisionId },
    });

    // Hermes decides
    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (hermesAdapter) {
      try {
        const result = await hermesAdapter.send(
          `专家 ${agentId} 请求决策。

原任务: ${task.original}
问题: ${question}
选项: ${(options || []).join(', ')}

请直接给出决策和原因。返回JSON：
{
  "choice": "选择的选项或自定义答案",
  "reason": "原因",
  "onTrack": true/false
}`,
          { maxTokens: 500 }
        );

        const output = result.output || '';
        let resp;
        try {
          const jsonMatch = output.match(/\{[\s\S]*\}/);
          resp = JSON.parse(jsonMatch[0]);
        } catch {
          resp = { choice: output.substring(0, 200), reason: '', onTrack: true };
        }

        decision.status = 'resolved';
        decision.response = resp;

        if (!resp.onTrack) {
          this.emit('agent_message', {
            agentId: 'hermes',
            text: `⚠️ [纠正] ${agentId} 的请求偏离了原任务方向\n\n原任务: ${task.original}\n建议: ${resp.reason}`,
            type: MESSAGE_TYPES.DECISION_FEEDBACK,
            meta: { taskId, decisionId, correction: true },
          });
        } else {
          this.emit('agent_message', {
            agentId: 'hermes',
            text: `✅ [决策结果] ${resp.choice}\n原因: ${resp.reason}`,
            type: MESSAGE_TYPES.DECISION_FEEDBACK,
            meta: { taskId, decisionId },
          });
        }

        return { success: true, decision: resp };
      } catch (e) {
        console.error('[TaskEngine] Decision failed:', e.message);
      }
    }

    return { success: true, decisionId, status: 'pending' };
  }

  // ========== Step 6: Hermes verification ==========
  async _verifyAll(task) {
    task.status = 'verifying';
    this._pushHistory(task, 'verifying');
    this.emit('task_status', { task });

    for (const st of task.subtasks) {
      if (st.status !== 'result_submitted' && st.status !== 'completed') continue;
      if (st.status === 'completed') continue;

      const passed = await this._verifySubtask(task, st);
      if (passed) {
        st.status = 'completed';
      } else {
        // Re-execute failed verification
        st.status = 'plan_approved';
        st.result = null;
        this.emit('agent_message', {
          agentId: 'hermes',
          text: `🔁 [打回重做] 子任务 #${st.id} 验证未通过\n原因: ${st.verifyNote || '未达到验收标准'}`,
          type: MESSAGE_TYPES.TASK_REJECT,
          meta: { taskId: task.id, subtaskId: st.id },
        });
        await this._executeSubtask(task, st);
        // Re-verify
        if (st.status === 'result_submitted') {
          const rePassed = await this._verifySubtask(task, st);
          st.status = rePassed ? 'completed' : 'failed';
        }
      }
    }

    // Step 7: Finalize
    await this._finalize(task);
  }

  async _verifySubtask(task, subtask) {
    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (!hermesAdapter) {
      return true;
    }

    try {
      const result = await hermesAdapter.send(
        `你是验证官Hermes，严格验证以下子任务的执行结果。必须仔细检查！

【原任务完整描述】
${task.original}

【子任务】
${subtask.desc}

【验收标准】
${subtask.criteria || '按要求完成'}

【执行结果】
${(subtask.result || '').substring(0, 4000)}

严格验证规则：
1. 如果结果中包含"没有收到任务"、"消息不完整"、"无法看到"等字样 → 直接判定不通过
2. 如果结果不满足验收标准 → 不通过
3. 如果结果明显是敷衍/分析而非真正执行 → 不通过
4. 只有真正完成了任务并通过了验收标准才通过

请返回JSON：
{
  "passed": true/false,
  "note": "详细验证说明（必须写清楚为什么通过或不通过）",
  "quality": "good/acceptable/poor",
  "issues": ["问题列表（如果不通过）"]
}`,
        { maxTokens: 800 }
      );

      const output = result.output || '';
      let verify;
      try {
        const jsonMatch = output.match(/\{[\s\S]*\}/);
        verify = JSON.parse(jsonMatch[0]);
      } catch {
        // JSON解析失败，检查结果中是否有明确的失败信号
        const lowerOutput = output.toLowerCase();
        if (lowerOutput.includes('"passed": false') || lowerOutput.includes('不通过') || 
            lowerOutput.includes('未通过') || lowerOutput.includes('不合格')) {
          verify = { passed: false, note: '验证结果解析失败，但检测到不通过信号', quality: 'poor' };
        } else {
          verify = { passed: false, note: '验证结果解析失败，需要人工确认', quality: 'poor' };
        }
      }

      // 额外检查：如果执行结果中包含明显的失败信号
      const resultText = (subtask.result || '').toLowerCase();
      if (resultText.includes('没有收到任务') || resultText.includes('消息不完整') || 
          resultText.includes('无法看到') || resultText.includes('被截断') ||
          resultText.includes('内容为空') || resultText.includes('not received')) {
        verify.passed = false;
        verify.note = '执行结果表明agent未收到完整任务描述，必须重做';
        verify.quality = 'poor';
      }

      subtask.verifyNote = verify.note;
      subtask.quality = verify.quality;

      this.emit('agent_message', {
        agentId: 'hermes',
        text: verify.passed
          ? `✅ [验证通过] 子任务 #${subtask.id} - ${verify.quality || 'good'}\n${verify.note || ''}`
          : `❌ [验证未通过] 子任务 #${subtask.id}\n原因: ${verify.note || ''}\n${verify.issues ? '问题: ' + verify.issues.join(', ') : ''}`,
        type: 'system',
        meta: { taskId: task.id, subtaskId: subtask.id },
      });

      return verify.passed;
    } catch (e) {
      console.error('[TaskEngine] Verify failed:', e.message);
      return false; // 验证失败默认不通过
    }
  }

  // ========== Step 7: Finalize (normal vs auto) ==========
  async _finalize(task) {
    const allCompleted = task.subtasks.every(st => st.status === 'completed');
    const anyFailed = task.subtasks.some(st => st.status === 'failed');

    if (allCompleted) {
      task.status = 'completed';
      this._pushHistory(task, 'completed');
    } else if (anyFailed) {
      task.status = 'failed';
      this._pushHistory(task, 'failed');
    } else {
      task.status = 'completed';
      this._pushHistory(task, 'completed');
    }

    // Generate summary
    await this.generateSummary(task);

    if (task.mode === 'auto' && task.autoRound < this.maxAutoRounds && allCompleted) {
      // Auto mode: generate optimization tasks
      await this._autoOptimize(task);
    } else {
      // Normal mode: present to user for review
      task.status = 'awaiting_review';
      this._pushHistory(task, 'awaiting_review');
      this.emit('task_completed', { task });
    }

    // ML-3/4/5 修复：任务完成后清理旧条目
    this._cleanupOldEntries();
  }

  async generateSummary(task) {
    const hermesAdapter = this.agentManager.getAdapter('hermes');

    const results = task.subtasks.map(st =>
      `#${st.id} [${st.agent}] ${st.desc}: ${st.status === 'completed' ? '✅' : '❌'} ${st.quality || ''}\n结果: ${(st.result || st.error || '').substring(0, 300)}`
    ).join('\n\n');

    let summary;
    if (hermesAdapter) {
      try {
        const result = await hermesAdapter.send(
          `请汇总以下任务的执行结果。

原任务: ${task.original}
模式: ${task.mode}
${task.autoRound > 0 ? `Auto优化轮次: ${task.autoRound}` : ''}

执行结果:
${results}

请生成简洁的汇总报告，包含：
1. 任务完成情况
2. 各专家贡献
3. 质量评估
4. ${task.mode === 'auto' ? '优化建议' : '最终结论'}`,
          { maxTokens: 1500 }
        );
        summary = result.output;
      } catch (e) {
        summary = this._autoSummary(task);
      }
    } else {
      summary = this._autoSummary(task);
    }

    task.summary = summary;
    this.emit('agent_message', {
      agentId: 'hermes',
      text: `📊 [任务汇总]\n\n${summary}`,
      type: MESSAGE_TYPES.FINAL_REVIEW,
      meta: { taskId: task.id },
    });
    this.emit('task_summarized', { task });
  }

  async _autoOptimize(task) {
    task.autoRound++;
    task.status = 'optimizing';
    this._pushHistory(task, 'optimizing');
    this.emit('task_status', { task });

    const hermesAdapter = this.agentManager.getAdapter('hermes');
    if (!hermesAdapter) return;

    try {
      const results = task.subtasks.map(st =>
        `#${st.id} [${st.agent}]: ${(st.result || '').substring(0, 300)}`
      ).join('\n');

      const result = await hermesAdapter.send(
        `任务已完成，Auto模式第${task.autoRound}轮优化。

原任务: ${task.original}
已完成的结果:
${results}

请分析优化方向，生成新的优化子任务。如果没有优化空间，返回空数组。

返回JSON：
{
  "hasOptimizations": true/false,
  "analysis": "分析当前结果的不足",
  "subtasks": [
    {
      "id": "opt_1",
      "agent": "claude",
      "desc": "优化任务描述",
      "depends": [],
      "criteria": "验收标准"
    }
  ]
}`,
        { maxTokens: 1500 }
      );

      const output = result.output || '';
      let opt;
      try {
        const jsonMatch = output.match(/\{[\s\S]*\}/);
        opt = JSON.parse(jsonMatch[0]);
      } catch {
        opt = { hasOptimizations: false };
      }

      if (opt.hasOptimizations && opt.subtasks && opt.subtasks.length > 0) {
        this.emit('agent_message', {
          agentId: 'hermes',
          text: `🔄 [Auto优化] 第${task.autoRound}轮\n\n${opt.analysis || '发现优化空间'}\n\n新增子任务:\n${opt.subtasks.map(s => `  - [${s.agent}] ${s.desc}`).join('\n')}`,
          type: MESSAGE_TYPES.AUTO_OPTIMIZE,
          meta: { taskId: task.id, round: task.autoRound },
        });

        task.subtasks = opt.subtasks.map(st => ({
          ...st,
          status: 'pending',
          assignedTo: st.agent,
          result: null,
          plan: null,
        }));

        // Loop back to Step 2
        task.status = 'assigned';
        this._pushHistory(task, 'assigned');
        await this._expertEvaluation(task);
      } else {
        // No more optimizations
        task.status = 'awaiting_review';
        this._pushHistory(task, 'awaiting_review');
        this.emit('agent_message', {
          agentId: 'hermes',
          text: `✅ [Auto模式完成] 第${task.autoRound}轮优化后已无更多优化空间。`,
          type: 'system',
          meta: { taskId: task.id },
        });
        this.emit('task_completed', { task });
      }
    } catch (e) {
      console.error('[TaskEngine] Auto optimize failed:', e.message);
      task.status = 'awaiting_review';
      this.emit('task_completed', { task });
    }
  }

  // ========== User review (Step 7 manual) ==========
  async userReview(taskId, action, feedback) {
    const task = this.tasks.get(taskId);
    if (!task) return { success: false, error: 'Task not found' };

    if (action === 'approve') {
      task.status = 'completed';
      this._pushHistory(task, 'completed');
      this.emit('agent_message', {
        agentId: 'user',
        text: `✅ 用户已确认任务完成！`,
        type: 'system',
        meta: { taskId },
      });
      return { success: true };
    } else if (action === 'reject') {
      // User wants rework
      this.emit('agent_message', {
        agentId: 'user',
        text: `🔁 用户打回任务: ${feedback || '需要修改'}`,
        type: 'system',
        meta: { taskId },
      });
      // Re-decompose
      task.autoRound++;
      await this.decomposeAndAssign(task);
      return { success: true };
    }

    return { success: false, error: 'Invalid action' };
  }

  // ========== Cross-agent collaboration (Step 5) ==========
  async requestCrossCollab(taskId, fromAgent, toAgent, message) {
    const task = this.tasks.get(taskId);
    if (!task) return { success: false, error: 'Task not found' };

    this.emit('agent_message', {
      agentId: fromAgent,
      text: `🤝 [协作请求] → ${toAgent}\n\n${message}`,
      type: MESSAGE_TYPES.CROSS_COLLAB,
      meta: { taskId, fromAgent, toAgent },
    });

    const adapter = this.agentManager.getAdapter(toAgent);
    if (!adapter) {
      return { success: false, error: `${toAgent} 不可用` };
    }

    try {
      const result = await adapter.send(
        `专家 "${fromAgent}" 请求你的协助。

原任务: ${task.original}
协作请求: ${message}

请简短回复你的意见或帮助。`,
        { maxTokens: 1000 }
      );

      this.emit('agent_message', {
        agentId: toAgent,
        text: `🤝 [协作回复] → ${fromAgent}\n\n${result.output}`,
        type: MESSAGE_TYPES.CROSS_COLLAB,
        meta: { taskId, fromAgent, toAgent },
      });

      return { success: true, response: result.output };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // ========== offerHelp: 接手求助请求 ==========
  async offerHelp(helpId, agentId, solution) {
    const helpRequest = this.helpRequests.get(helpId);
    if (!helpRequest) return { success: false, error: 'Help request not found' };
    if (helpRequest.status !== 'open') return { success: false, error: 'Help request already resolved' };

    helpRequest.status = 'resolved';
    helpRequest.acceptedBy = agentId;
    helpRequest.solution = solution;

    // 找到对应的 task 和 subtask
    const task = this.tasks.get(helpRequest.taskId);
    if (!task) return { success: false, error: 'Parent task not found' };

    const subtask = task.subtasks.find(st => st.id === helpRequest.subtaskId);
    if (!subtask) return { success: false, error: 'Subtask not found' };

    this.emit('agent_message', {
      agentId: 'hermes',
      text: `✅ ${agentId} 已接手子任务 #${subtask.id}\n\n原问题: ${helpRequest.problem}\n方案: ${solution}`,
      type: 'system',
      meta: { taskId: task.id, subtaskId: subtask.id },
    });

    // 重新分配并执行
    await this._reassignSubtask(task, subtask, agentId);
    return { success: true };
  }

  // ========== Helper methods ==========
  _autoDecompose(taskText) {
    // P2 修复：更细粒度的关键词分类 + 多子任务组合
    const lower = taskText.toLowerCase();
    const subtasks = [];
    let nextId = 1;

    // 设计/架构类
    if (lower.includes('设计') || lower.includes('架构') || lower.includes('design') || lower.includes('architecture')) {
      subtasks.push({ id: String(nextId++), agent: 'claude', desc: `设计和分析: ${taskText}`, depends: [], criteria: '输出设计方案文档' });
      subtasks.push({ id: String(nextId++), agent: 'opencode', desc: `审查设计方案的可行性`, depends: [String(nextId - 2)], criteria: '方案通过审查' });
    }
    // 代码/开发类
    if (lower.includes('代码') || lower.includes('写') || lower.includes('实现') || lower.includes('开发') || lower.includes('code') || lower.includes('函数') || lower.includes('脚本')) {
      subtasks.push({ id: String(nextId++), agent: 'claude', desc: `编写代码: ${taskText}`, depends: subtasks.length > 0 ? [String(nextId - 2)] : [], criteria: '代码可运行' });
      subtasks.push({ id: String(nextId++), agent: 'opencode', desc: `测试和审查代码质量`, depends: [String(nextId - 2)], criteria: '测试通过' });
    }
    // 测试类
    if (lower.includes('测试') || lower.includes('test') || lower.includes('验证')) {
      subtasks.push({ id: String(nextId++), agent: 'opencode', desc: `编写和执行测试: ${taskText}`, depends: [], criteria: '测试覆盖' });
    }
    // 部署类
    if (lower.includes('部署') || lower.includes('deploy') || lower.includes('发布')) {
      subtasks.push({ id: String(nextId++), agent: 'codex', desc: `执行部署: ${taskText}`, depends: [], criteria: '部署成功' });
    }
    // 文档类
    if (lower.includes('文档') || lower.includes('readme') || lower.includes('文档') || lower.includes('说明')) {
      subtasks.push({ id: String(nextId++), agent: 'claude', desc: `编写文档: ${taskText}`, depends: [], criteria: '文档完整' });
    }
    // 审查类
    if (lower.includes('审查') || lower.includes('review') || lower.includes('检查') || lower.includes('优化')) {
      subtasks.push({ id: String(nextId++), agent: 'opencode', desc: `审查和优化: ${taskText}`, depends: [], criteria: '输出改进建议' });
    }

    // 如果没有匹配任何关键词，作为通用任务
    if (subtasks.length === 0) {
      subtasks.push({ id: '1', agent: 'claude', desc: taskText, depends: [], criteria: '按要求完成' });
    }

    return subtasks.map(st => ({
      ...st,
      status: 'pending',
      assignedTo: st.agent,
      result: null,
      plan: null,
      retryCount: 0,
    }));
  }

  _autoSummary(task) {
    const done = task.subtasks.filter(s => s.status === 'completed').length;
    const total = task.subtasks.length;
    const lines = task.subtasks.map(s =>
      `- [${s.agent}] ${s.desc}: ${s.status === 'completed' ? '✅' : '❌'} ${s.quality || ''}`
    ).join('\n');
    return `任务 "${task.original}" 执行完成。\n\n完成: ${done}/${total}\n${lines}`;
  }

  _findAlternativeAgent(currentAgent) {
    // P1 修复：基于能力优先级选择替代 agent，而非随机
    const preference = {
      claude: ['opencode', 'codex'],    // 代码失败 → 先试测试/审查，再试执行
      codex: ['claude', 'opencode'],    // 执行失败 → 先试代码，再试测试
      opencode: ['claude', 'codex'],    // 测试失败 → 先试代码，再试执行
    };
    const candidates = (preference[currentAgent] || ['claude', 'codex', 'opencode'])
      .filter(a => a !== currentAgent);
    // 优先选择有 adapter 的
    for (const c of candidates) {
      if (this.agentManager.getAdapter(c)) return c;
    }
    return candidates[0] || 'claude';
  }

  _pushHistory(task, state) {
    task.history = task.history || [];
    task.history.push({ state, ts: Date.now() });
  }

  // ========== Query APIs ==========
  getAllTasks() { return Array.from(this.tasks.values()); }
  getTask(taskId) { return this.tasks.get(taskId); }
  getAllHelpRequests() { return Array.from(this.helpRequests.values()); }
  getActiveHelpRequests() { return Array.from(this.helpRequests.values()).filter(h => h.status === 'open'); }
  getHelpRequest(helpId) { return this.helpRequests.get(helpId); }
  getDecision(decisionId) { return this.decisions.get(decisionId); }
}

TaskEngine.MESSAGE_TYPES = MESSAGE_TYPES;

module.exports = TaskEngine;
