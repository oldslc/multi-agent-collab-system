/**
 * Projects Routes
 * Manages project spaces for task/message isolation
 */
const express = require('express');

module.exports = function createProjectRoutes({ store, broadcast, getStats, authenticate }) {
  const router = express.Router();

  // 获取所有项目
  router.get('/', authenticate, (req, res) => {
    try {
      const projects = store.getProjects();
      // 附加统计信息
      const enriched = projects.map(p => ({
        ...p,
        stats: store.getProjectStats(p.id)
      }));
      // 加上"默认"项目的统计
      const defaultStats = store.getProjectStats(null);
      enriched.unshift({ id: null, name: '默认', description: '未分组的消息和任务', color: '#6B7280', icon: '📋', stats: defaultStats });
      res.json({ projects: enriched });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 创建项目
  router.post('/', authenticate, (req, res) => {
    try {
      const { name, description, color, icon } = req.body;
      if (!name) {
        return res.status(400).json({ error: '缺少项目名称' });
      }
      const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const project = store.createProject(id, name, description || '', color || '#8B5CF6', icon || '📁');
      broadcast({ type: 'project_created', project });
      res.json({ success: true, project });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 更新项目
  router.put('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const project = store.getProject(id);
      if (!project) {
        return res.status(404).json({ error: '项目不存在' });
      }
      store.updateProject(id, req.body);
      const updated = store.getProject(id);
      broadcast({ type: 'project_updated', project: updated });
      res.json({ success: true, project: updated });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 归档项目
  router.delete('/:id', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      const project = store.getProject(id);
      if (!project) {
        return res.status(404).json({ error: '项目不存在' });
      }
      store.archiveProject(id);
      broadcast({ type: 'project_archived', projectId: id });
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // 获取项目详情（含消息和任务）
  router.get('/:id/detail', authenticate, (req, res) => {
    try {
      const { id } = req.params;
      if (id === 'null' || id === 'default') {
        const messages = store.getMessagesByProject(null);
        const tasks = store.getTasksByProject(null);
        const stats = store.getProjectStats(null);
        return res.json({ project: { id: null, name: '默认' }, messages, tasks, stats });
      }
      const project = store.getProject(id);
      if (!project) {
        return res.status(404).json({ error: '项目不存在' });
      }
      const messages = store.getMessagesByProject(id);
      const tasks = store.getTasksByProject(id);
      const stats = store.getProjectStats(id);
      res.json({ project, messages, tasks, stats });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
