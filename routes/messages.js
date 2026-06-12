/**
 * Messages Routes
 * Extracted from server.js for modularity
 */
const express = require('express');

module.exports = function createMessageRoutes({ store, broadcast, getStats, authenticate }) {
  const router = express.Router();

  router.get('/', authenticate, (req, res) => {
    try {
      const { agent, type, limit = 50, offset = 0 } = req.query;
      let query = 'SELECT * FROM messages WHERE 1=1';
      const params = [];
      if (agent) { query += ' AND agentId = ?'; params.push(agent); }
      if (type) { query += ' AND type = ?'; params.push(type); }
      query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
      params.push(Number(limit), Number(offset));
      const messages = store.db.prepare(query).all(...params);
      res.json({ messages, total: messages.length });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 清空对话记录
  router.post('/clear', authenticate, (req, res) => {
    try {
      store.db.prepare('DELETE FROM messages').run();
      broadcast({ type: 'messages_cleared' });
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/', authenticate, (req, res) => {
    try {
      const { agentId, text, type = 'normal' } = req.body;
      if (!agentId || !text) {
        return res.status(400).json({ error: '缺少 agentId 或 text 参数' });
      }
      const id = store.addMessage(agentId, text, Date.now(), type);
      const msg = { id, agentId, text, ts: Date.now(), type };
      broadcast({ type: 'message_new', message: msg, stats: getStats() });
      res.json(msg);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
