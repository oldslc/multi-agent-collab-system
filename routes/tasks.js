/**
 * Tasks Routes
 * Extracted from server.js for modularity
 */
const express = require('express');

module.exports = function createTaskRoutes({ store, agentManager, broadcast, getStats, authenticate }) {
  const router = express.Router();

  router.get('/', authenticate, (req, res) => {
    try {
      const { status, agent, limit = 50 } = req.query;
      let query = 'SELECT * FROM tasks WHERE 1=1';
      const params = [];
      if (status) { query += ' AND status = ?'; params.push(status); }
      if (agent) { query += ' AND agentId = ?'; params.push(agent); }
      query += ' ORDER BY id DESC LIMIT ?';
      params.push(Number(limit));
      const tasks = store.db.prepare(query).all(...params);
      res.json({ tasks });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/', authenticate, (req, res) => {
    try {
      const { name, agentId } = req.body;
      if (!name) {
        return res.status(400).json({ error: '缺少任务名称' });
      }
      const assignedAgent = agentId || agentManager.dispatchTask(name);
      const tId = store.addTask(name, assignedAgent, 'pending', 0);
      const task = store.getTask(tId);
      broadcast({ type: 'task_add', task, stats: getStats() });
      res.json(task);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 清理已完成的任务
  router.post('/clear-completed', authenticate, (req, res) => {
    try {
      const result = store.db.prepare("DELETE FROM tasks WHERE status = 'done'").run();
      broadcast({ type: 'tasks_cleared', count: result.changes });
      res.json({ success: true, cleared: result.changes });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.patch('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const { status, progress } = req.body;
      const task = store.getTask(Number(id));
      if (!task) {
        return res.status(404).json({ error: '任务不存在' });
      }
      const newStatus = status || task.status;
      const newProgress = progress !== undefined ? progress : task.progress;
      store.updateTask(Number(id), newStatus, newProgress);
      const updated = store.getTask(Number(id));
      broadcast({ type: 'task_update', task: updated, stats: getStats() });
      res.json({ success: true, task: updated });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
