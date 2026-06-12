/**
 * Task Engine Routes
 * Extracted from server.js for modularity
 */
const express = require('express');

module.exports = function createTaskEngineRoutes({ taskEngine, authenticate }) {
  const router = express.Router();

  // 发布任务（Hermes自动拆解分派）
  router.post('/publish', authenticate, async (req, res) => {
    try {
      const { task, mode = 'normal' } = req.body;
      if (!task) {
        return res.status(400).json({ error: '缺少task参数' });
      }
      const result = await taskEngine.publishTask(task, 'user', mode);
      res.json({ success: true, task: result });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 用户审核任务
  router.post('/review', authenticate, async (req, res) => {
    try {
      const { taskId, action, feedback } = req.body;
      if (!taskId || !action) {
        return res.status(400).json({ error: '缺少taskId或action' });
      }
      const result = await taskEngine.userReview(taskId, action, feedback);
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 请求决策
  router.post('/decision', authenticate, async (req, res) => {
    try {
      const { taskId, agentId, question, options } = req.body;
      if (!taskId || !agentId || !question) {
        return res.status(400).json({ error: '缺少参数' });
      }
      const result = await taskEngine.handleDecisionRequest(taskId, agentId, question, options);
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 跨专家协作
  router.post('/collab', authenticate, async (req, res) => {
    try {
      const { taskId, fromAgent, toAgent, message } = req.body;
      if (!taskId || !fromAgent || !toAgent || !message) {
        return res.status(400).json({ error: '缺少参数' });
      }
      const result = await taskEngine.requestCrossCollab(taskId, fromAgent, toAgent, message);
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 获取所有任务引擎任务
  router.get('/tasks', authenticate, (req, res) => {
    try {
      const tasks = taskEngine.getAllTasks();
      res.json({ tasks });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 获取活跃求助
  router.get('/help-requests', authenticate, (req, res) => {
    try {
      const helpRequests = taskEngine.getActiveHelpRequests();
      res.json({ helpRequests });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 获取所有求助（包括已解决的）
  router.get('/help-requests/all', authenticate, (req, res) => {
    try {
      const helpRequests = taskEngine.getAllHelpRequests();
      res.json({ helpRequests });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Agent接手求助
  router.post('/help/:helpId/offer', authenticate, async (req, res) => {
    try {
      const { helpId } = req.params;
      const { agentId, solution } = req.body;
      if (!agentId) {
        return res.status(400).json({ error: '缺少agentId参数' });
      }
      const result = await taskEngine.offerHelp(helpId, agentId, solution);
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
