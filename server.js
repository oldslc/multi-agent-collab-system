/**
 * 多智能体协同系统 - Main Server
 *
 * Architecture:
 * - Routes extracted to routes/ directory
 * - Discussion engine extracted to lib/discussion-engine.js
 * - Intent classifier extracted to lib/intent-classifier.js
 * - WebSocket handler and core orchestration remain here
 */
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const store = require('./lib/store');
const AgentMonitor = require('./lib/monitor');
const HealthChecker = require('./lib/health-check');
const AgentManager = require('./lib/agents/manager');
const DesktopAdapter = require('./lib/agents/desktop-adapter');
const AgentPipeline = require('./lib/pipeline');
const AutoMode = require('./lib/auto-mode');
const TaskEngine = require('./lib/task-engine');
const config = require('./lib/config');
const customAppsManager = require('./lib/custom-apps');
const AdapterChain = require('./lib/agents/adapter-chain');
const skillLoader = require('./lib/skill-loader');
const ContextManager = require('./lib/context-manager');
const DiscussionEngine = require('./lib/discussion-engine');
const { classifyUserIntent, fallbackClassify } = require('./lib/intent-classifier');

// Route modules
const createAgentRoutes = require('./routes/agents');
const createMessageRoutes = require('./routes/messages');
const createTaskRoutes = require('./routes/tasks');
const createTaskEngineRoutes = require('./routes/task-engine');
const createDesktopRoutes = require('./routes/desktop');
const createCustomAppRoutes = require('./routes/custom-apps');
const createProjectRoutes = require('./routes/projects');

// ============================================================
// Initialization
// ============================================================
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Security: body size limit
app.use(express.json({ limit: '2mb' }));

// WebSocket 心跳机制
const HEARTBEAT_INTERVAL = 30000;
setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_INTERVAL);

const monitor = new AgentMonitor();
const healthChecker = new HealthChecker();
const agentManager = new AgentManager(config.get('agents') || {});
const pipeline = new AgentPipeline(agentManager, store);
const contextManager = new ContextManager(store);
const taskEngine = new TaskEngine(agentManager, store, contextManager);
const autoMode = new AutoMode(agentManager, store, pipeline, taskEngine);

// Agent 状态追踪
const agentStatusOverrides = {};

// 降级链：按优先级 Claude → Codex → OpenCode
function getAdapterChain() {
  const adapters = ['claude', 'codex', 'opencode']
    .map(id => agentManager.getAdapter(id))
    .filter(Boolean);
  return new AdapterChain(adapters);
}

// Discussion Engine
const discussionEngine = new DiscussionEngine({
  agentManager, store, contextManager, skillLoader, monitor,
  broadcast: (data) => broadcast(data),
  getStats: () => getStats(),
  getAdapterChain: () => getAdapterChain(),
});

// ============================================================
// Event Wiring
// ============================================================

autoMode.on('broadcast', (data) => broadcast(data));

taskEngine.on('task_published', ({ task }) => {
  broadcast({ type: 'task_published', task });
  const storeId = store.addTask(task.original, 'hermes', 'running', 0);
  task.storeId = storeId;
});

taskEngine.on('task_status', ({ task }) => {
  broadcast({ type: 'task_status', task: { id: task.id, status: task.status, autoRound: task.autoRound } });
});

taskEngine.on('task_decomposed', ({ task }) => {
  broadcast({ type: 'task_decomposed', task });
  const subtaskList = task.subtasks.map(st => `  ${st.id}. [${st.agent}] ${st.desc}`).join('\n');
  broadcast({
    type: 'message_new',
    message: {
      id: Date.now(), agentId: 'hermes',
      text: `📋 任务拆解完成\n\n原任务: ${task.original}\n\n子任务:\n${subtaskList}`,
      ts: Date.now(), type: 'system', taskId: task.id,
    }
  });
  if (task.storeId) {
    store.updateTask(task.storeId, 'running', 10);
    broadcast({ type: 'task_update', task: { id: task.storeId, status: 'running', progress: 10 } });
  }
});

taskEngine.on('task_completed', ({ task }) => {
  broadcast({ type: 'task_completed', task });
  if (task.storeId) {
    store.updateTask(task.storeId, 'done', 100);
    broadcast({ type: 'task_update', task: { id: task.storeId, status: 'done', progress: 100 } });
  }
});

taskEngine.on('task_failed', ({ task, error }) => {
  broadcast({ type: 'task_failed', task, error });
  if (task.storeId) {
    store.updateTask(task.storeId, 'failed', 0);
    broadcast({ type: 'task_update', task: { id: task.storeId, status: 'failed', progress: 0 } });
  }
});

taskEngine.on('task_summarized', ({ task }) => {
  broadcast({ type: 'task_summarized', task });
});

taskEngine.on('agent_message', ({ agentId, text, type, meta }) => {
  let sessionId = meta?.sessionId || null;
  if (!sessionId && meta?.taskId) {
    const task = taskEngine.getTask(meta.taskId);
    if (task) sessionId = task.sessionId || null;
  }
  const msgId = store.addMessage(agentId, text, Date.now(), type || 'normal', sessionId);
  broadcast({
    type: 'message_new',
    message: { id: msgId, agentId, text, ts: Date.now(), type: type || 'normal', meta },
    stats: getStats()
  });
});

taskEngine.on('subtask_started', ({ task, subtask }) => {
  broadcast({ type: 'subtask_started', taskId: task.id, subtask });
});

taskEngine.on('subtask_completed', ({ task, subtask }) => {
  broadcast({ type: 'subtask_completed', taskId: task.id, subtask });
  const completed = task.subtasks.filter(s => s.status === 'completed').length;
  const progress = Math.round((completed / task.subtasks.length) * 100);
  if (task.storeId) {
    store.updateTask(task.storeId, 'running', progress);
    broadcast({ type: 'task_update', task: { id: task.storeId, status: 'running', progress } });
  }
});

taskEngine.on('subtask_failed', ({ task, subtask }) => {
  broadcast({ type: 'subtask_failed', taskId: task.id, subtask });
});

// ============================================================
// Middleware
// ============================================================
app.use(express.static(path.join(__dirname, 'public')));

const authenticate = (req, res, next) => {
  if (!config.get('security.enableAuth')) return next();
  const token = req.headers.authorization?.replace('Bearer ', '') || req.query.token;
  if (token !== config.get('security.token')) {
    return res.status(401).json({ error: '未授权访问' });
  }
  next();
};

// ============================================================
// Helper Functions
// ============================================================

function getAgents() {
  return agentManager.getAllAgents().map(a => ({
    id: a.id, name: a.name, role: a.role,
    color: a.color || '#6B7280', status: 'offline', task: '暂无任务',
    uptime: Date.now(), icon: a.icon || '📦', type: a.type,
    platform: a.platform || a.config?.platform || 'auto',
    description: a.description, skills: a.skills || [],
    enabled: a.enabled, priority: a.priority, builtin: a.builtin || false,
    currentModel: a.config?.model || '',
    hasApiPort: !!(a.config?.apiPort || a.config?.url),
    profile: { skills: a.skills || [], strengths: [], stats: { dispatched: 0, coordinated: 0 } }
  }));
}

function getAgentWithStatus(agent) {
  const override = agentStatusOverrides[agent.id];
  return override ? { ...agent, status: override } : agent;
}

function syncAgentStatuses() {
  const statuses = healthChecker.getStatuses();
  for (const [id, status] of Object.entries(statuses)) {
    agentStatusOverrides[id] = status;
  }
}

healthChecker.onStatusChange((agentId, newStatus, oldStatus) => {
  agentStatusOverrides[agentId] = newStatus;
  const agents = getAgents().map(a => getAgentWithStatus(a));
  const agent = agents.find(a => a.id === agentId);
  if (agent) broadcast({ type: 'agent_status', agent });
});

const healthInterval = config.get('healthCheck.interval') || 30000;
async function runHealthChecks() {
  await healthChecker.checkAll();
  syncAgentStatuses();
}
runHealthChecks();
setInterval(runHealthChecks, healthInterval);
skillLoader.load();

function getStats() {
  const totalMessages = store.getMessageCount();
  const tasks = store.getTasks();
  return {
    totalMessages,
    activeTasks: tasks.filter(t => t.status === 'running' || t.status === 'pending').length,
    completedTasks: tasks.filter(t => t.status === 'done').length,
    avgResponseTime: store.getAvgResponseTime().toFixed(1),
    totalCalls: store.getTotalCalls(),
    totalTokens: store.getTotalTokens(),
    todayCost: store.getTodayCost(),
  };
}

function getSnapshot() {
  return {
    type: 'snapshot',
    agents: getAgents().map(a => getAgentWithStatus(a)),
    messages: store.getMessages(),
    tasks: store.getTasks(),
    stats: getStats(),
    metrics: monitor.getMetrics(),
    customApps: customAppsManager.getAll(),
  };
}

function broadcast(data) {
  const json = JSON.stringify(data);
  wss.clients.forEach(c => { if (c.readyState === WebSocket.OPEN) c.send(json); });
}

// ============================================================
// Intent Handling + Direct Execution
// ============================================================

async function executeDirectCommand(text, senderId) {
  console.log(`[Direct] 直接执行指令: "${text.substring(0, 80)}..."`);

  const ackMsg = store.addMessage('hermes', `📨 收到指令：\n\n> ${text}\n\n正在处理...`, Date.now(), 'system');
  broadcast({
    type: 'message_new',
    message: { id: ackMsg, agentId: 'hermes', text: `📨 收到指令：\n\n> ${text}\n\n正在处理...`, ts: Date.now(), type: 'system' },
    stats: getStats()
  });

  const chain = getAdapterChain();
  if (chain.adapters.length === 0) {
    const errMsg = store.addMessage('hermes', '⚠️ 当前没有可用的 Agent，请检查服务状态。', Date.now(), 'error');
    broadcast({
      type: 'message_new',
      message: { id: errMsg, agentId: 'hermes', text: '⚠️ 当前没有可用的 Agent，请检查服务状态。', ts: Date.now(), type: 'error' },
      stats: getStats()
    });
    return;
  }

  try {
    const skillCtx = skillLoader.getSkillPrompt(text);
    const planPrompt = `用户下达了一条指令，请用1-2句话说明你将如何执行（不要真的执行，只说计划）。${skillCtx}\n\n用户指令：${text}`;
    let plan = '';
    try {
      const planResult = await chain.send(planPrompt, { maxTokens: 200, timeout: 30000 });
      plan = (planResult.output || '').trim();
    } catch (e) {
      console.log('[Direct] 计划生成跳过:', e.message);
    }

    if (plan) {
      const planMsg = store.addMessage('hermes', `📋 执行计划：${plan}`, Date.now(), 'system');
      broadcast({
        type: 'message_new',
        message: { id: planMsg, agentId: 'hermes', text: `📋 执行计划：${plan}`, ts: Date.now(), type: 'system' },
        stats: getStats()
      });
    }

    const execText = skillCtx ? `${skillCtx}\n\n用户指令：${text}` : text;
    const result = await chain.send(execText, { maxTokens: 4000, timeout: 120000 });
    const output = result.output || '执行完成，无输出。';
    const truncated = output.length > 3000;
    const displayOutput = truncated ? output.substring(0, 3000) + '\n\n⚠️ 输出已截断（完整内容 ' + output.length + ' 字符）' : output;

    const resultMsg = store.addMessage('hermes', `✅ 执行结果：\n\n${displayOutput}`, Date.now(), 'result');
    broadcast({
      type: 'message_new',
      message: { id: resultMsg, agentId: 'hermes', text: `✅ 执行结果：\n\n${displayOutput}`, ts: Date.now(), type: 'result' },
      stats: getStats()
    });
    console.log(`[Direct] 执行完成，输出长度: ${output.length}`);
  } catch (e) {
    console.error('[Direct] 执行失败:', e.message);
    const errMsg = store.addMessage('hermes', `❌ 执行失败: ${e.message}`, Date.now(), 'error');
    broadcast({
      type: 'message_new',
      message: { id: errMsg, agentId: 'hermes', text: `❌ 执行失败: ${e.message}`, ts: Date.now(), type: 'error' },
      stats: getStats()
    });
  }
}

async function publishToTaskEngine(text, senderId) {
  try {
    const task = await taskEngine.publishTask(text, 'user', 'normal');
    const taskMsg = store.addMessage('hermes', `📋 收到任务，Hermes正在拆解并分派...\n\n原任务: ${text}`, Date.now(), 'system');
    broadcast({
      type: 'message_new',
      message: { id: taskMsg, agentId: 'hermes', text: `📋 收到任务，Hermes正在拆解并分派...\n\n原任务: ${text}`, ts: Date.now(), type: 'system' },
      stats: getStats()
    });
  } catch (e) {
    console.error('[TaskEngine] 任务处理失败:', e.message);
    const errMsg = store.addMessage('hermes', `❌ 任务处理失败: ${e.message}`, Date.now(), 'error');
    broadcast({
      type: 'message_new',
      message: { id: errMsg, agentId: 'hermes', text: `❌ 任务处理失败: ${e.message}`, ts: Date.now(), type: 'error' },
      stats: getStats()
    });
  }
}

async function handleUserMessage(text, senderId = 'user', forceChat = false) {
  // 快速通道：以 ! 开头的强制走 direct（除非 forceChat）
  if (!forceChat && (text.startsWith('!') || text.startsWith('/do '))) {
    const cmd = text.replace(/^[!\/]\s*do\s*/, '').trim();
    await executeDirectCommand(cmd || text, senderId);
    return;
  }

  // 计划模式：强制走讨论，跳过意图分类
  if (forceChat) {
    // 去掉 [计划模式] 前缀
    const cleanText = text.replace(/^\[计划模式\]\s*/, '');
    await discussionEngine.startDiscussion(cleanText, senderId, agentStatusOverrides);
    return;
  }

  let intent;
  try {
    intent = await classifyUserIntent(text, getAdapterChain, (n) => store.getRecentMessages(n));
  } catch (e) {
    console.error('[Intent] 分类异常，使用兜底:', e.message);
    intent = fallbackClassify(text);
  }

  switch (intent) {
    case 'direct':
      await executeDirectCommand(text, senderId);
      break;
    case 'task':
      await publishToTaskEngine(text, senderId);
      break;
    case 'chat':
    default:
      await discussionEngine.startDiscussion(text, senderId, agentStatusOverrides);
      break;
  }
}

// 广播指标（每10秒）
setInterval(() => {
  broadcast({ type: 'metrics_update', metrics: monitor.getMetrics(), stats: getStats() });
}, 10000);

// ============================================================
// REST API Routes
// ============================================================

const routeDeps = { agentManager, store, monitor, broadcast, getStats, authenticate, config };

app.use('/api/agents', createAgentRoutes(routeDeps));
app.use('/api/messages', createMessageRoutes(routeDeps));
app.use('/api/tasks', createTaskRoutes(routeDeps));
app.use('/api/task-engine', createTaskEngineRoutes({ taskEngine, authenticate }));
app.use('/api/desktop', createDesktopRoutes({ customAppsManager, authenticate }));
app.use('/api/custom-apps', createCustomAppRoutes({ customAppsManager, broadcast, authenticate }));
app.use('/api/projects', createProjectRoutes({ store, broadcast, getStats, authenticate }));

// Health API (convenience endpoint)
app.get('/api/health', authenticate, async (req, res) => {
  try {
    const health = await agentManager.checkAllHealth();
    res.json(health);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Skills API
app.get('/api/skills', authenticate, (req, res) => {
  try { res.json({ skills: skillLoader.listAll() }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/skills/:slug', authenticate, (req, res) => {
  try {
    const s = skillLoader.getSkill(req.params.slug);
    if (!s) return res.status(404).json({ error: '不存在' });
    res.json(s);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 监控API
app.get('/api/metrics', authenticate, (req, res) => {
  try { res.json(monitor.getMetrics()); } catch (e) { res.status(500).json({ error: e.message }); }
});

// 配置API
app.get('/api/config', authenticate, (req, res) => {
  try {
    const cfg = config.getAll();
    if (cfg.security) cfg.security.token = cfg.security.token ? '***' : null;
    res.json(cfg);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const ALLOWED_CONFIG_KEYS = new Set([
  'agents.claude.model', 'agents.claude.timeout', 'agents.claude.enabled', 'agents.claude.type',
  'agents.codex.model', 'agents.codex.timeout', 'agents.codex.enabled', 'agents.codex.type', 'agents.codex.exePath', 'agents.codex.autoLaunch',
  'agents.opencode.timeout', 'agents.opencode.enabled', 'agents.opencode.type', 'agents.opencode.exePath', 'agents.opencode.autoLaunch',
  'security.enableAuth', 'security.token',
  'healthCheck.interval',
]);

app.put('/api/config', authenticate, (req, res) => {
  try {
    const updates = req.body;
    for (const [key, value] of Object.entries(updates)) {
      if (!ALLOWED_CONFIG_KEYS.has(key)) {
        return res.status(400).json({ error: `不允许修改配置项: ${key}` });
      }
      if (key.endsWith('.timeout') && (typeof value !== 'number' || value < 1000)) {
        return res.status(400).json({ error: 'timeout必须是>=1000的数字' });
      }
      config.set(key, value);
    }
    const agentConfigs = config.get('agents');
    if (agentConfigs) {
      Object.entries(agentConfigs).forEach(([id, cfg]) => {
        const adapter = agentManager.getAdapter(id);
        if (adapter) Object.assign(adapter.config, cfg);
      });
    }
    res.json({ success: true, config: config.getAll() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Pipeline API
app.get('/api/pipeline/templates', authenticate, (req, res) => {
  res.json(AgentPipeline.TEMPLATES);
});

app.get('/api/pipeline/status', authenticate, (req, res) => {
  res.json(pipeline.getStatus());
});

app.post('/api/pipeline/cancel', authenticate, (req, res) => {
  const { taskId } = req.body;
  pipeline.cancel(taskId);
  res.json({ success: true });
});

// Auto Mode API
app.get('/api/auto-mode/status', authenticate, (req, res) => {
  res.json(autoMode.getStatus());
});

app.post('/api/auto-mode/start', authenticate, (req, res) => {
  const { task } = req.body;
  autoMode.start(task || '开始自主讨论和优化系统', broadcast);
  res.json({ status: 'started' });
});

app.post('/api/auto-mode/stop', authenticate, async (req, res) => {
  await autoMode.stop(broadcast);
  res.json({ status: 'stopped' });
});

// 导出API
app.get('/api/export', authenticate, (req, res) => {
  try {
    const { format = 'json' } = req.query;
    const messages = store.getMessages();
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename=messages.csv');
      const header = 'id,agentId,text,ts,type\n';
      const rows = messages.map(m =>
        `${m.id},"${m.agentId}","${(m.text || '').replace(/"/g, '""')}",${m.ts},"${m.type}"`
      ).join('\n');
      res.send(header + rows);
    } else {
      res.json({ messages });
    }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ============================================================
// WebSocket Handler
// ============================================================
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify(getSnapshot()));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case 'send_message': {
        const callId = monitor.startCall(msg.agentId);
        const m = store.addMessage(msg.agentId, msg.text, Date.now(), msg.msgType || 'normal');
        const message = { id: m, agentId: msg.agentId, text: msg.text, ts: Date.now(), type: msg.msgType || 'normal' };
        const tokens = Math.ceil(msg.text.length * 1.5);
        const respTime = 0.3 + Math.random() * 1.2;
        monitor.recordActivity(msg.agentId, tokens, respTime);
        broadcast({ type: 'message_new', message, stats: getStats() });

        if (msg.agentId === 'user') {
          handleUserMessage(msg.text, 'user', msg.forceChat || false).catch(e =>
            console.error('[handleUserMessage] 未捕获异常:', e.message)
          );
        }
        break;
      }
      case 'toggle_agent': {
        const agent = agentManager.getAgent(msg.agentId);
        if (!agent) return;
        const cycle = ['online', 'busy', 'offline', 'error'];
        const currentStatus = agentStatusOverrides[agent.id] || 'offline';
        agentStatusOverrides[agent.id] = cycle[(cycle.indexOf(currentStatus) + 1) % cycle.length];
        broadcast({ type: 'agent_status', agent: { ...agent, status: agentStatusOverrides[agent.id] } });
        break;
      }
      case 'add_task': {
        const assignedAgent = msg.agentId || agentManager.dispatchTask(msg.name);
        const tId = store.addTask(msg.name, assignedAgent, 'pending', 0);
        const t = { id: tId, name: msg.name, agentId: assignedAgent, status: 'pending', progress: 0 };
        broadcast({ type: 'task_add', task: t, stats: getStats() });

        const agent = agentManager.getAgent(assignedAgent);
        const assignMsg = store.addMessage('hermes', `📋 任务分配：「${msg.name}」已分配给 ${agent?.name || assignedAgent}`, Date.now(), 'task_assign');
        broadcast({
          type: 'message_new',
          message: { id: assignMsg, agentId: 'hermes', text: `📋 任务分配：「${msg.name}」已分配给 ${agent?.name || assignedAgent}`, ts: Date.now(), type: 'task_assign' },
          stats: getStats()
        });
        break;
      }
      case 'update_task': {
        const task = store.getTask(msg.taskId);
        if (!task) return;
        if (msg.progress !== undefined) task.progress = msg.progress;
        if (msg.status) task.status = msg.status;
        store.updateTask(task.id, task.status, task.progress);
        broadcast({ type: 'task_update', task, stats: getStats() });
        break;
      }
      case 'reassign_task': {
        const task = store.getTask(msg.taskId);
        if (!task) return;
        store.reassignTask(task.id, msg.agentId);
        const updated = store.getTask(task.id);
        broadcast({ type: 'task_update', task: updated, stats: getStats() });

        const agent = agentManager.getAgent(msg.agentId);
        const reassignMsg = store.addMessage('hermes', `🔄 任务重新分配：「${task.name}」已转交给 ${agent?.name || msg.agentId}`, Date.now(), 'task_assign');
        broadcast({
          type: 'message_new',
          message: { id: reassignMsg, agentId: 'hermes', text: `🔄 任务重新分配：「${task.name}」已转交给 ${agent?.name || msg.agentId}`, ts: Date.now(), type: 'task_assign' },
          stats: getStats()
        });
        break;
      }
      case 'auto_conversation': {
        const taskDesc = msg.taskDesc || '新任务';
        const template = msg.template || 'full_dev';

        const tId = store.addTask(taskDesc, 'hermes', 'running', 0);
        const t = store.getTask(tId);
        broadcast({ type: 'task_add', task: t, stats: getStats() });

        (async () => {
          try {
            const progressHandler = ({ taskId, progress, agent, step }) => {
              store.updateTask(tId, 'running', progress);
              broadcast({ type: 'task_update', task: store.getTask(tId), stats: getStats() });
              agentStatusOverrides[agent] = 'busy';
              broadcast({ type: 'agent_status', agent: { id: agent, status: 'busy' } });
            };
            pipeline.on('task_progress', progressHandler);
            await pipeline.execute(taskDesc, template, broadcast);
            pipeline.off('task_progress', progressHandler);

            store.updateTask(tId, 'done', 100);
            broadcast({ type: 'task_update', task: store.getTask(tId), stats: getStats() });

            agentManager.getAllAgents().forEach(a => {
              if (a.id !== 'hermes') {
                agentStatusOverrides[a.id] = 'online';
                broadcast({ type: 'agent_status', agent: { ...a, status: 'online' } });
              }
            });
          } catch (e) {
            store.updateTask(tId, 'failed', 0);
            broadcast({ type: 'task_update', task: store.getTask(tId), stats: getStats() });
            broadcast({
              type: 'message_new',
              message: { id: Date.now(), agentId: 'hermes', text: `❌ Pipeline执行失败: ${e.message}`, ts: Date.now(), type: 'error' }
            });
          }
        })();

        ws.send(JSON.stringify({ type: 'pipeline_started', taskId: tId }));
        break;
      }
      case 'get_stats': {
        ws.send(JSON.stringify({ type: 'stats_update', stats: getStats() }));
        break;
      }
      case 'get_metrics': {
        ws.send(JSON.stringify({ type: 'metrics_update', metrics: monitor.getMetrics(), stats: getStats() }));
        break;
      }
      case 'refresh_health': {
        healthChecker.checkAll().then(() => {
          syncAgentStatuses();
          broadcast({ type: 'agents_update', agents: getAgents().map(a => getAgentWithStatus(a)) });
        }).catch(e => console.error('[HealthCheck] 刷新失败:', e.message));
        break;
      }
      case 'auto_mode_start': {
        const task = msg.task || '开始自主讨论和优化系统';
        autoMode.start(task, broadcast);
        ws.send(JSON.stringify({ type: 'auto_mode_started' }));
        break;
      }
      case 'auto_mode_stop': {
        autoMode.stop(broadcast);
        ws.send(JSON.stringify({ type: 'auto_mode_stopped' }));
        break;
      }
      case 'publish_task': {
        const taskText = msg.task;
        const taskMode = msg.mode || 'normal';
        if (!taskText) return;
        taskEngine.publishTask(taskText, 'user', taskMode).then(task => {
          ws.send(JSON.stringify({ type: 'task_published_ack', taskId: task.id, mode: taskMode }));
        }).catch(e => {
          ws.send(JSON.stringify({ type: 'error', message: e.message }));
        });
        break;
      }
      case 'user_review': {
        const { taskId: reviewTaskId, action, feedback } = msg;
        if (!reviewTaskId || !action) return;
        taskEngine.userReview(reviewTaskId, action, feedback).then(result => {
          ws.send(JSON.stringify({ type: 'user_review_result', ...result }));
        }).catch(e => {
          ws.send(JSON.stringify({ type: 'error', message: e.message }));
        });
        break;
      }
      case 'decision_request': {
        const { taskId: decTaskId, agentId: decAgent, question, options } = msg;
        if (!decTaskId || !decAgent || !question) return;
        taskEngine.handleDecisionRequest(decTaskId, decAgent, question, options).then(result => {
          ws.send(JSON.stringify({ type: 'decision_result', ...result }));
        }).catch(e => {
          ws.send(JSON.stringify({ type: 'error', message: e.message }));
        });
        break;
      }
      case 'cross_collab': {
        const { taskId: collabTask, fromAgent, toAgent, message: collabMsg } = msg;
        if (!collabTask || !fromAgent || !toAgent || !collabMsg) return;
        taskEngine.requestCrossCollab(collabTask, fromAgent, toAgent, collabMsg).then(result => {
          ws.send(JSON.stringify({ type: 'cross_collab_result', ...result }));
        }).catch(e => {
          ws.send(JSON.stringify({ type: 'error', message: e.message }));
        });
        break;
      }
      case 'confirm_plan': {
        const planTaskId = msg.taskId;
        if (!planTaskId) return;
        taskEngine.confirmPlan(planTaskId).then(result => {
          ws.send(JSON.stringify({ type: 'confirm_plan_result', ...result }));
        }).catch(e => {
          ws.send(JSON.stringify({ type: 'error', message: e.message }));
        });
        break;
      }
      case 'offer_help': {
        const { helpId, agentId, solution } = msg;
        if (!helpId || !agentId) return;
        taskEngine.offerHelp(helpId, agentId, solution).then(result => {
          ws.send(JSON.stringify({ type: 'offer_help_result', ...result }));
        }).catch(e => {
          ws.send(JSON.stringify({ type: 'error', message: e.message }));
        });
        break;
      }
      case 'auto_mode_status': {
        ws.send(JSON.stringify({ type: 'auto_mode_status', status: autoMode.getStatus() }));
        break;
      }
      case 'export_chat': {
        const messages = store.getMessages();
        const agents = agentManager.getAllAgents();
        const md = messages.map(m => {
          const a = agents.find(a => a.id === m.agentId);
          const time = new Date(m.ts).toLocaleString('zh-CN');
          const typeTag = m.type === 'system' ? ' [系统]' : m.type === 'task_assign' ? ' [任务]' : m.type === 'code' ? ' [代码]' : m.type === 'error' ? ' [错误]' : '';
          return `### ${a?.name || '未知'}${typeTag} - ${time}\n\n${m.text}\n`;
        }).join('\n---\n\n');
        const header = `# 多智能体对话记录\n\n导出时间: ${new Date().toLocaleString('zh-CN')}\n\n---\n\n`;
        ws.send(JSON.stringify({ type: 'export_data', markdown: header + md }));
        break;
      }
      default:
        console.warn(`[WebSocket] 未知消息类型: ${msg.type}`);
    }
  });
});

// ============================================================
// Start Server (自动尝试备用端口)
// ============================================================
const PREFERRED_PORT = config.get('server.port') || process.env.PORT || 3001;

function startWithFallback(port) {
  const net = require('net');
  const tester = net.createServer();

  tester.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && port < PREFERRED_PORT + 10) {
      console.log(`端口 ${port} 被占用，尝试 ${port + 1}...`);
      startWithFallback(port + 1);
    } else {
      console.error(`无法找到可用端口`);
      process.exit(1);
    }
  });

  tester.once('listening', () => {
    tester.close(() => {
      server.listen(port, () => {
        console.log(`Dashboard 运行在 http://localhost:${port}`);
        if (process.send) process.send({ type: 'server-ready', port });
      });
    });
  });

  tester.listen(port);
}

startWithFallback(PREFERRED_PORT);
