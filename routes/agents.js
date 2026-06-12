/**
 * Agent Management Routes
 * Extracted from server.js for modularity
 */
const express = require('express');
const DesktopAdapter = require('../lib/agents/desktop-adapter');

module.exports = function createAgentRoutes({ agentManager, store, monitor, broadcast, getStats, authenticate }) {
  const router = express.Router();

  // 获取所有agent列表
  router.get('/', authenticate, (req, res) => {
    try {
      const agents = agentManager.getAllAgents().map(a => {
        const adapter = agentManager.getAdapter(a.id);
        return {
          ...a,
          hasAdapter: !!adapter,
          config: a.type === 'cli' ? { ...a.config, command: a.config?.command } : a.config,
          currentModel: a.config?.model || '',
          hasApiPort: !!(a.config?.apiPort || a.config?.url),
        };
      });
      res.json({ agents, total: agents.length });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 添加新agent
  router.post('/', authenticate, (req, res) => {
    try {
      const result = agentManager.addAgent(req.body);
      if (result.success) {
        broadcast({ type: 'agent_added', agent: result.agent });
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 更新agent
  router.put('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const result = agentManager.updateAgent(id, req.body);
      if (result.success) {
        broadcast({ type: 'agent_updated', agent: result.agent });
        res.json(result);
      } else {
        res.status(404).json(result);
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 删除agent
  router.delete('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const result = agentManager.deleteAgent(id);
      if (result.success) {
        broadcast({ type: 'agent_removed', agentId: id });
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 获取agent可用模型列表
  router.get('/:id/models', authenticate, async (req, res) => {
    try {
      const { id } = req.params;
      const agent = agentManager.getAgent(id);
      if (!agent) {
        return res.status(404).json({ error: 'Agent不存在' });
      }

      if ((agent.type === 'desktop' || agent.type === 'api') && (agent.config?.apiPort || agent.config?.url)) {
        const adapter = agentManager.getAdapter(id);
        if (adapter) {
          try {
            let modelsUrl;
            if (agent.type === 'api' && agent.config?.url) {
              modelsUrl = `${agent.config.url}/v1/models`;
            } else {
              const apiUrl = adapter.apiUrl || `http://localhost:${agent.config.apiPort}`;
              modelsUrl = apiUrl.includes('/v1') ? `${apiUrl}/models` : `${apiUrl}/v1/models`;
            }
            const resp = await fetch(modelsUrl, { signal: AbortSignal.timeout(5000) });
            if (resp.ok) {
              const data = await resp.json();
              const models = (data.data || []).map(m => ({
                id: m.id, name: m.id, owned_by: m.owned_by || '',
              }));
              return res.json({ success: true, models, currentModel: agent.config?.model || '', source: 'api' });
            }
          } catch (e) { /* API not reachable, fall through */ }
        }
      }

      const currentModel = agent.config?.model || '';
      const defaultModels = [];
      if (currentModel) {
        defaultModels.push({ id: currentModel, name: currentModel, owned_by: 'configured' });
      }
      res.json({ success: true, models: defaultModels, currentModel, source: 'config' });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 更新agent模型选择
  router.put('/:id/model', authenticate, async (req, res) => {
    try {
      const { id } = req.params;
      const { model } = req.body;
      if (!model) {
        return res.status(400).json({ error: '缺少model参数' });
      }
      const agent = agentManager.getAgent(id);
      if (!agent) {
        return res.status(404).json({ error: 'Agent不存在' });
      }
      const newConfig = { ...agent.config, model };
      const result = agentManager.updateAgent(id, { config: newConfig });
      if (result.success) {
        const adapter = agentManager.getAdapter(id);
        if (adapter && adapter.model !== undefined) adapter.model = model;
        broadcast({ type: 'agent_updated', agent: result.agent });
        res.json({ success: true, model });
      } else {
        res.status(400).json(result);
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 测试agent连接
  router.post('/:id/test', authenticate, async (req, res) => {
    try {
      const { id } = req.params;
      const result = await agentManager.testAgent(id);
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Agent调度API (增强版：支持工作目录、工具权限、任务模式)
  router.post('/:id/dispatch', authenticate, async (req, res) => {
    const { id } = req.params;
    const { prompt, options = {} } = req.body;

    if (!prompt) {
      return res.status(400).json({ error: '缺少 prompt 参数' });
    }

    const enhancedOptions = {
      ...options,
      workdir: options.workdir || req.body.workdir || undefined,
      allowedTools: options.allowedTools || req.body.allowedTools || undefined,
      skipPermissions: options.skipPermissions || req.body.skipPermissions || false,
      taskMode: options.taskMode || req.body.taskMode || false,
      maxTurns: options.maxTurns || req.body.maxTurns || (req.body.taskMode ? 20 : 10),
      timeout: options.timeout || req.body.timeout || (req.body.taskMode ? 300000 : 180000),
      addDirs: options.addDirs || req.body.addDirs || undefined,
      systemPrompt: options.systemPrompt || req.body.systemPrompt || undefined,
      model: options.model || req.body.model || undefined,
    };

    if (enhancedOptions.workdir && !enhancedOptions.allowedTools && !enhancedOptions.skipPermissions) {
      enhancedOptions.allowedTools = ['Read', 'Edit', 'Write', 'Bash', 'Glob', 'Grep'];
    }

    broadcast({
      type: 'dispatch_start',
      agentId: id,
      prompt: prompt.substring(0, 200) + (prompt.length > 200 ? '...' : ''),
      workdir: enhancedOptions.workdir || null,
      taskMode: enhancedOptions.taskMode,
      ts: Date.now(),
    });

    const callId = monitor.startCall(id);

    try {
      const result = await agentManager.sendToAgent(id, prompt, enhancedOptions);
      const tokens = (result.usage?.input_tokens || 0) + (result.usage?.output_tokens || 0);
      monitor.endCall(callId, tokens);

      const msgType = enhancedOptions.taskMode ? 'task_result' : 'normal';
      const msgId = store.addMessage(id, result.output, Date.now(), msgType);
      broadcast({
        type: 'message_new',
        message: { id: msgId, agentId: id, text: result.output, ts: Date.now(), type: msgType },
        stats: getStats()
      });

      broadcast({
        type: 'dispatch_complete',
        agentId: id,
        success: result.success !== false,
        duration: result.duration,
        usage: result.usage,
        ts: Date.now(),
      });

      res.json(result);
    } catch (e) {
      monitor.endCall(callId, 0);
      broadcast({ type: 'dispatch_error', agentId: id, error: e.message, ts: Date.now() });
      res.status(500).json({ error: e.message });
    }
  });

  // 智能任务分配
  router.post('/dispatch', authenticate, (req, res) => {
    try {
      const { task } = req.body;
      if (!task) {
        return res.status(400).json({ error: '缺少task参数' });
      }
      const agentId = agentManager.dispatchTask(task);
      const agent = agentManager.getAgent(agentId);
      res.json({
        agentId,
        agent: agent ? { id: agent.id, name: agent.name, role: agent.role } : null,
        reason: agent ? `匹配到 ${agent.name}（${agent.role}）` : '使用默认调度',
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Agent健康检查
  router.get('/health', authenticate, async (req, res) => {
    try {
      const health = await agentManager.checkAllHealth();
      res.json(health);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
