/**
 * Custom Desktop Apps Routes
 * Extracted from server.js for modularity
 */
const express = require('express');

module.exports = function createCustomAppRoutes({ customAppsManager, broadcast, authenticate }) {
  const router = express.Router();

  router.get('/', authenticate, (req, res) => {
    try {
      const apps = customAppsManager.getAll();
      res.json({ apps });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/identify', authenticate, (req, res) => {
    try {
      const { exePath } = req.body;
      if (!exePath) {
        return res.status(400).json({ error: '缺少exe路径' });
      }
      const result = customAppsManager.identifyAndSuggest(exePath);
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/', authenticate, (req, res) => {
    try {
      const result = customAppsManager.addApp(req.body);
      if (result.success) {
        broadcast({ type: 'custom_app_added', app: result.app });
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.put('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const result = customAppsManager.updateApp(id, req.body);
      if (result.success) {
        broadcast({ type: 'custom_app_updated', app: result.app });
        res.json(result);
      } else {
        res.status(404).json(result);
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.delete('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const success = customAppsManager.removeApp(id);
      if (success) {
        broadcast({ type: 'custom_app_removed', appId: id });
        res.json({ success: true });
      } else {
        res.status(404).json({ error: '应用不存在' });
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/known', authenticate, (req, res) => {
    try {
      const known = customAppsManager.getKnownAgents();
      res.json({ known });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
