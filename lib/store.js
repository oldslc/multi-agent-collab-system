const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// 确定数据目录：Electron 环境用 AppData，否则用项目目录
function getDataDir() {
  if (process.resourcesPath && __dirname.includes('app.asar')) {
    // 用 AppData 目录，避免权限问题
    const appData = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'multi-agent-collab', 'data');
  }
  return path.join(__dirname, '..', 'data');
}

const DATA_DIR = getDataDir();
const DB_PATH = path.join(DATA_DIR, 'dashboard.db');

// Ensure data directory exists
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent performance
db.pragma('journal_mode = WAL');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    color TEXT DEFAULT '#8B5CF6',
    icon TEXT DEFAULT '📁',
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL,
    archived INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    parentId TEXT,
    createdAt INTEGER NOT NULL,
    closedAt INTEGER
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agentId TEXT NOT NULL,
    text TEXT NOT NULL,
    ts INTEGER NOT NULL,
    type TEXT DEFAULT 'normal',
    sessionId TEXT,
    projectId TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    agentId TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    progress INTEGER DEFAULT 0,
    projectId TEXT
  );

  CREATE TABLE IF NOT EXISTS agent_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agentId TEXT NOT NULL,
    totalCalls INTEGER DEFAULT 0,
    totalTokens INTEGER DEFAULT 0,
    totalResponseTime REAL DEFAULT 0,
    totalCost REAL DEFAULT 0,
    callCount INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS metric_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agentId TEXT NOT NULL,
    tokens INTEGER DEFAULT 0,
    responseTime REAL DEFAULT 0,
    cost REAL DEFAULT 0,
    ts INTEGER NOT NULL
  );
`);

// Migration: add new columns to existing tables if missing
// Must run BEFORE creating indexes on those columns
try { db.exec('ALTER TABLE messages ADD COLUMN sessionId TEXT'); } catch (e) { /* exists */ }
try { db.exec('ALTER TABLE messages ADD COLUMN projectId TEXT'); } catch (e) { /* exists */ }
try { db.exec('ALTER TABLE tasks ADD COLUMN projectId TEXT'); } catch (e) { /* exists */ }

// Create indexes (after migrations ensure columns exist)
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_messages_agentId ON messages(agentId);
  CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(ts);
  CREATE INDEX IF NOT EXISTS idx_messages_type ON messages(type);
  CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(projectId);
  CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
  CREATE INDEX IF NOT EXISTS idx_tasks_agentId ON tasks(agentId);
  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(projectId);
  CREATE INDEX IF NOT EXISTS idx_metric_events_ts ON metric_events(ts);
  CREATE INDEX IF NOT EXISTS idx_metric_events_agentId ON metric_events(agentId);
`);

// Create sessionId index (after migration ensures column exists)
db.exec('CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(sessionId)');

// Seed agent_metrics rows if not exist
const AGENT_IDS = ['hermes', 'claude', 'codex', 'opencode'];
const insertMetric = db.prepare('INSERT OR IGNORE INTO agent_metrics (agentId) VALUES (?)');
for (const id of AGENT_IDS) {
  insertMetric.run(id);
}

// Ensure unique index exists (fix for duplicate records)
try {
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_metrics_agentId ON agent_metrics(agentId)');
} catch (e) {
  // Index might already exist
}

// Prepared statements
const stmts = {
  // Session statements
  insertSession: db.prepare('INSERT INTO sessions (id, type, parentId, createdAt) VALUES (?, ?, ?, ?)'),
  closeSession: db.prepare('UPDATE sessions SET closedAt = ? WHERE id = ?'),
  getSession: db.prepare('SELECT * FROM sessions WHERE id = ?'),
  getActiveSessions: db.prepare('SELECT * FROM sessions WHERE closedAt IS NULL ORDER BY createdAt DESC'),

  // Message statements (with sessionId)
  getMessages: db.prepare('SELECT * FROM messages ORDER BY ts ASC'),
  getMessagesBySession: db.prepare('SELECT * FROM messages WHERE sessionId = ? ORDER BY ts ASC'),
  getRecentBySession: db.prepare('SELECT * FROM messages WHERE sessionId = ? ORDER BY ts DESC LIMIT ?'),
  insertMessage: db.prepare('INSERT INTO messages (agentId, text, ts, type, sessionId) VALUES (?, ?, ?, ?, ?)'),
  getLastMessageId: db.prepare('SELECT MAX(id) as id FROM messages'),

  getTasks: db.prepare('SELECT * FROM tasks ORDER BY id ASC'),
  insertTask: db.prepare('INSERT INTO tasks (name, agentId, status, progress) VALUES (?, ?, ?, ?)'),
  updateTask: db.prepare('UPDATE tasks SET status = ?, progress = ? WHERE id = ?'),
  reassignTask: db.prepare('UPDATE tasks SET agentId = ?, status = ?, progress = ? WHERE id = ?'),
  getLastTaskId: db.prepare('SELECT MAX(id) as id FROM tasks'),

  getAgentMetrics: db.prepare('SELECT * FROM agent_metrics WHERE agentId = ?'),
  updateAgentMetrics: db.prepare(`
    UPDATE agent_metrics SET totalCalls = totalCalls + ?, totalTokens = totalTokens + ?,
    totalResponseTime = totalResponseTime + ?, totalCost = totalCost + ?, callCount = callCount + 1
    WHERE agentId = ?
  `),
  getAllMetrics: db.prepare('SELECT * FROM agent_metrics'),
  insertMetricEvent: db.prepare('INSERT INTO metric_events (agentId, tokens, responseTime, cost, ts) VALUES (?, ?, ?, ?, ?)'),
  getRecentEvents: db.prepare('SELECT * FROM metric_events ORDER BY ts DESC LIMIT ?'),
  getTodayCost: db.prepare("SELECT COALESCE(SUM(cost), 0) as total FROM metric_events WHERE ts >= ?"),
};

// Seed demo data if empty
function seedDemoData() {
  const msgCount = stmts.getLastMessageId.get();
  if (msgCount.id) return;

  const demoMessages = [
    { agentId: 'hermes', text: '团队，我们有个新任务：搭建用户认证系统。Claude Code负责后端API，Codex负责前端组件，OpenCode写单元测试。', ts: Date.now() - 120000, type: 'normal' },
    { agentId: 'claude', text: '收到，后端用JWT + bcrypt，我先搭好基础架构。', ts: Date.now() - 90000, type: 'normal' },
    { agentId: 'codex', text: '前端组件我用React + Tailwind，预计2小时完成。', ts: Date.now() - 60000, type: 'normal' },
    { agentId: 'opencode', text: '测试框架选Vitest，覆盖率达到90%以上。', ts: Date.now() - 30000, type: 'normal' },
  ];
  for (const m of demoMessages) {
    stmts.insertMessage.run(m.agentId, m.text, m.ts, m.type, null);
  }

  const demoTasks = [
    { name: '用户认证API', agentId: 'hermes', status: 'running', progress: 75 },
    { name: '登录页面组件', agentId: 'codex', status: 'running', progress: 45 },
    { name: '单元测试编写', agentId: 'opencode', status: 'pending', progress: 20 },
    { name: '数据库设计', agentId: 'claude', status: 'done', progress: 100 },
  ];
  for (const t of demoTasks) {
    stmts.insertTask.run(t.name, t.agentId, t.status, t.progress);
  }
}

seedDemoData();

function getNextMsgId() {
  const row = stmts.getLastMessageId.get();
  return (row.id || 0) + 1;
}

function getNextTaskId() {
  const row = stmts.getLastTaskId.get();
  return (row.id || 0) + 1;
}

module.exports = {
  db,
  stmts,
  getNextMsgId,
  getNextTaskId,
  getMessages: () => stmts.getMessages.all(),
  getTasks: () => stmts.getTasks.all(),

  // ========== Session API ==========
  createSession: (type, parentId = null) => {
    const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    stmts.insertSession.run(id, type, parentId, Date.now());
    console.log(`[Store] 创建会话: ${id} (type=${type})`);
    return id;
  },
  closeSession: (sessionId) => {
    stmts.closeSession.run(Date.now(), sessionId);
  },
  getSession: (sessionId) => stmts.getSession.get(sessionId),
  getActiveSessions: () => stmts.getActiveSessions.all(),
  getMessagesBySession: (sessionId) => stmts.getMessagesBySession.all(sessionId),
  getRecentBySession: (sessionId, limit = 20) => stmts.getRecentBySession.all(sessionId, limit),

  // ========== Message API (sessionId 可选，向后兼容) ==========
  addMessage: (agentId, text, ts, type = 'normal', sessionId = null) => {
    stmts.insertMessage.run(agentId, text, ts, type, sessionId);
    return stmts.getLastMessageId.get().id;
  },
  addTask: (name, agentId, status = 'pending', progress = 0) => {
    stmts.insertTask.run(name, agentId, status, progress);
    return stmts.getLastTaskId.get().id;
  },
  updateTask: (id, status, progress) => {
    stmts.updateTask.run(status, progress, id);
  },
  reassignTask: (id, agentId) => {
    stmts.reassignTask.run(agentId, 'pending', 0, id);
  },
  getTask: (id) => {
    return db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  },
  getMessageCount: () => {
    return db.prepare('SELECT COUNT(*) as count FROM messages').get().count;
  },
  getRecentMessages: (limit = 5) => {
    return db.prepare('SELECT * FROM messages ORDER BY ts DESC LIMIT ?').all(limit).reverse();
  },
  recordMetric: (agentId, tokens, responseTime, cost) => {
    stmts.updateAgentMetrics.run(1, tokens, responseTime, cost, agentId);
    stmts.insertMetricEvent.run(agentId, tokens, responseTime, cost, Date.now());
  },
  getAllMetrics: () => stmts.getAllMetrics.all(),
  getAgentMetrics: (agentId) => stmts.getAgentMetrics.get(agentId),
  getRecentEvents: (limit = 20) => stmts.getRecentEvents.all(limit),
  getTodayCost: () => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    return stmts.getTodayCost.get(startOfDay.getTime()).total;
  },
  getAvgResponseTime: () => {
    const row = db.prepare('SELECT COALESCE(AVG(responseTime), 0) as avg FROM metric_events').get();
    return row.avg;
  },
  getTotalCalls: () => {
    const row = db.prepare('SELECT COALESCE(SUM(totalCalls), 0) as total FROM agent_metrics').get();
    return row.total;
  },
  getTotalTokens: () => {
    const row = db.prepare('SELECT COALESCE(SUM(totalTokens), 0) as total FROM agent_metrics').get();
    return row.total;
  },

  // ========== Project API ==========
  getProjects: () => {
    return db.prepare('SELECT * FROM projects WHERE archived = 0 ORDER BY updatedAt DESC').all();
  },
  getProject: (id) => {
    return db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  },
  createProject: (id, name, description = '', color = '#8B5CF6', icon = '📁') => {
    const now = Date.now();
    db.prepare('INSERT INTO projects (id, name, description, color, icon, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, description, color, icon, now, now);
    return { id, name, description, color, icon, createdAt: now, updatedAt: now };
  },
  updateProject: (id, updates) => {
    const sets = [];
    const vals = [];
    for (const [k, v] of Object.entries(updates)) {
      if (['name', 'description', 'color', 'icon'].includes(k)) {
        sets.push(`${k} = ?`);
        vals.push(v);
      }
    }
    if (sets.length === 0) return false;
    sets.push('updatedAt = ?');
    vals.push(Date.now());
    vals.push(id);
    db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return true;
  },
  archiveProject: (id) => {
    db.prepare('UPDATE projects SET archived = 1, updatedAt = ? WHERE id = ?').run(Date.now(), id);
  },

  // 按项目过滤的消息和任务
  getMessagesByProject: (projectId, limit = 200) => {
    if (!projectId) {
      return db.prepare('SELECT * FROM messages WHERE projectId IS NULL ORDER BY ts ASC LIMIT ?').all(limit);
    }
    return db.prepare('SELECT * FROM messages WHERE projectId = ? ORDER BY ts ASC LIMIT ?').all(projectId, limit);
  },
  getTasksByProject: (projectId) => {
    if (!projectId) {
      return db.prepare('SELECT * FROM tasks WHERE projectId IS NULL ORDER BY id ASC').all();
    }
    return db.prepare('SELECT * FROM tasks WHERE projectId = ? ORDER BY id ASC').all(projectId);
  },
  addMessageToProject: (agentId, text, ts, type = 'normal', sessionId = null, projectId = null) => {
    db.prepare('INSERT INTO messages (agentId, text, ts, type, sessionId, projectId) VALUES (?, ?, ?, ?, ?, ?)')
      .run(agentId, text, ts, type, sessionId, projectId);
    return db.prepare('SELECT MAX(id) as id FROM messages').get().id;
  },
  addTaskToProject: (name, agentId, status = 'pending', progress = 0, projectId = null) => {
    db.prepare('INSERT INTO tasks (name, agentId, status, progress, projectId) VALUES (?, ?, ?, ?, ?)')
      .run(name, agentId, status, progress, projectId);
    return db.prepare('SELECT MAX(id) as id FROM tasks').get().id;
  },
  getProjectStats: (projectId) => {
    const msgCount = projectId
      ? db.prepare('SELECT COUNT(*) as c FROM messages WHERE projectId = ?').get(projectId).c
      : db.prepare('SELECT COUNT(*) as c FROM messages WHERE projectId IS NULL').get().c;
    const taskCount = projectId
      ? db.prepare('SELECT COUNT(*) as c FROM tasks WHERE projectId = ?').get(projectId).c
      : db.prepare('SELECT COUNT(*) as c FROM tasks WHERE projectId IS NULL').get().c;
    const activeTasks = projectId
      ? db.prepare("SELECT COUNT(*) as c FROM tasks WHERE projectId = ? AND status IN ('running','pending')").get(projectId).c
      : db.prepare("SELECT COUNT(*) as c FROM tasks WHERE projectId IS NULL AND status IN ('running','pending')").get().c;
    return { msgCount, taskCount, activeTasks };
  },
};
