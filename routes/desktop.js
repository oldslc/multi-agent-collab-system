/**
 * Desktop App Routes
 * Extracted from server.js for modularity
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const DesktopAdapter = require('../lib/agents/desktop-adapter');

module.exports = function createDesktopRoutes({ customAppsManager, authenticate }) {
  const router = express.Router();

  // Desktop App Discovery
  router.get('/discover', authenticate, async (req, res) => {
    try {
      const apps = await DesktopAdapter.discoverAll();
      res.json({ apps, registry: DesktopAdapter.getRegistry() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Desktop App Launch
  router.post('/launch', authenticate, async (req, res) => {
    const { appId } = req.body;
    if (!appId) {
      return res.status(400).json({ error: '缺少 appId 参数' });
    }
    try {
      const customApp = customAppsManager.getApp(appId);
      if (customApp) {
        const { execFileSync } = require('child_process');
        const winPath = customApp.exePath
          .replace(/^\/mnt\/([a-z])\//i, (_, drive) => `${drive.toUpperCase()}:\\`)
          .replace(/\//g, '\\');
        execFileSync('cmd.exe', ['/c', 'start', '', winPath], { timeout: 5000, stdio: 'pipe' });
        res.json({ success: true, message: `${customApp.name} 已启动` });
      } else {
        const adapter = new DesktopAdapter({ agentId: appId });
        await adapter.discover();
        await adapter.launch();
        res.json({ success: true, message: `${appId} 已启动` });
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Desktop Browse Exe
  router.get('/browse', authenticate, async (req, res) => {
    const browsePath = req.query.path || '/mnt/c/Users';
    const recursive = req.query.recursive === 'true';
    const maxDepth = parseInt(req.query.maxDepth) || 1;

    try {
      const resolvedPath = path.resolve(browsePath);
      if (!resolvedPath.startsWith('/mnt/')) {
        return res.status(403).json({ error: '只能浏览 /mnt/ 下的路径（Windows驱动器）' });
      }
      if (!fs.existsSync(resolvedPath)) {
        return res.status(404).json({ error: `路径不存在: ${resolvedPath}` });
      }
      const stat = fs.statSync(resolvedPath);
      if (!stat.isDirectory()) {
        return res.status(400).json({ error: '路径不是目录' });
      }

      const entries = [];
      function scanDir(dir, depth) {
        if (depth > maxDepth) return;
        try {
          const items = fs.readdirSync(dir, { withFileTypes: true });
          for (const item of items) {
            const fullPath = path.join(dir, item.name);
            if (item.isDirectory()) {
              if (item.name.startsWith('.') || item.name === 'node_modules' || item.name === '$Recycle.Bin' || item.name === 'System Volume Information') continue;
              entries.push({ type: 'dir', name: item.name, path: fullPath });
              if (recursive) scanDir(fullPath, depth + 1);
            } else if (item.isFile()) {
              const ext = path.extname(item.name).toLowerCase();
              if (ext === '.exe') {
                const size = fs.statSync(fullPath).size;
                entries.push({ type: 'file', name: item.name, path: fullPath, size });
              }
            }
          }
        } catch (e) { /* skip unreadable dirs */ }
      }

      scanDir(resolvedPath, 0);
      entries.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      res.json({ path: resolvedPath, entries });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Desktop Auto-Scan
  router.get('/auto-scan', authenticate, async (req, res) => {
    const SCAN_PATHS = [
      { path: '/mnt/c/Users/27871/OneDrive/Desktop', maxDepth: 1, label: '桌面' },
      { path: '/mnt/c/Users/27871/AppData/Local', maxDepth: 2, label: '本地应用' },
      { path: '/mnt/c/Program Files', maxDepth: 2, label: 'Program Files' },
      { path: '/mnt/c/Program Files (x86)', maxDepth: 2, label: 'Program Files (x86)' },
      { path: '/mnt/d', maxDepth: 1, label: 'D盘' },
    ];

    const SKIP_PATTERNS = [
      /^uninstall/i, /^update/i, /^setup/i, /^installer/i,
      /^crash/i, /^error_report/i, /^uninst/i, /^remove/i,
      /^repair/i, /^patch/i, /^helper\.exe$/i, /^rundll/i,
      /^regsvr/i, /^conhost/i, /^cmd\.exe$/i, /^powershell\.exe$/i,
      /^notepad\.exe$/i, /^explorer\.exe$/i, /^mspaint\.exe$/i,
      /^calc\.exe$/i, /^write\.exe$/i, /^winver\.exe$/i,
    ];

    const KNOWN_AGENTS = {
      'codex-plus-plus-manager.exe': { name: 'Codex++', icon: '⚡', color: '#10B981' },
      'opencode.exe': { name: 'OpenCode', icon: '🔧', color: '#F59E0B' },
      'claude.exe': { name: 'Claude Code', icon: '🧠', color: '#3B82F6' },
      'cursor.exe': { name: 'Cursor', icon: '✏️', color: '#8B5CF6' },
      'windsurf.exe': { name: 'Windsurf', icon: '🌊', color: '#06B6D4' },
    };

    function shouldSkipExe(filename) {
      return SKIP_PATTERNS.some(p => p.test(filename));
    }

    function scanDir(dir, maxDepth, currentDepth = 0) {
      const results = [];
      if (currentDepth > maxDepth) return results;
      try {
        const items = fs.readdirSync(dir, { withFileTypes: true });
        for (const item of items) {
          const fullPath = path.join(dir, item.name);
          if (item.isDirectory()) {
            if (item.name.startsWith('.') || item.name === 'node_modules' ||
                item.name === '$Recycle.Bin' || item.name === 'System Volume Information' ||
                item.name === 'Windows' || item.name === '$WinREAgent' ||
                item.name === 'Temp' || item.name === 'tmp' ||
                item.name === 'cache' || item.name === 'Cache' ||
                item.name === 'logs' || item.name === 'Logs') continue;
            results.push(...scanDir(fullPath, maxDepth, currentDepth + 1));
          } else if (item.isFile() && path.extname(item.name).toLowerCase() === '.exe') {
            if (shouldSkipExe(item.name)) continue;
            try {
              const stat = fs.statSync(fullPath);
              const basename = item.name.toLowerCase();
              const known = KNOWN_AGENTS[basename];
              results.push({
                name: known ? known.name : item.name.replace(/\.exe$/i, '').replace(/[-_]/g, ' '),
                fileName: item.name,
                path: fullPath,
                size: stat.size,
                icon: known ? known.icon : '📦',
                isKnownAgent: !!known,
                knownInfo: known || null,
                source: SCAN_PATHS.find(sp => fullPath.startsWith(sp.path))?.label || '其他',
              });
            } catch (e) { /* skip unreadable files */ }
          }
        }
      } catch (e) { /* skip unreadable dirs */ }
      return results;
    }

    try {
      let allApps = [];
      for (const scanPath of SCAN_PATHS) {
        if (fs.existsSync(scanPath.path)) {
          allApps.push(...scanDir(scanPath.path, scanPath.maxDepth));
        }
      }

      const seen = new Set();
      allApps = allApps.filter(app => {
        if (seen.has(app.path)) return false;
        seen.add(app.path);
        return true;
      });

      allApps.sort((a, b) => {
        if (a.isKnownAgent && !b.isKnownAgent) return -1;
        if (!a.isKnownAgent && b.isKnownAgent) return 1;
        return a.name.localeCompare(b.name);
      });

      res.json({ apps: allApps, total: allApps.length, scanTime: Date.now() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Desktop App Status
  router.get('/status', authenticate, async (req, res) => {
    try {
      const apps = await DesktopAdapter.discoverAll();
      const statuses = {};
      for (const [id, info] of Object.entries(apps)) {
        statuses[id] = {
          name: info.name,
          discovered: info.discovered,
          processRunning: info.processRunning,
          apiReachable: info.apiReachable,
          defaultPort: info.defaultPort,
        };
      }
      res.json(statuses);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};
