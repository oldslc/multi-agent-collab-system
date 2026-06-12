/**
 * Agent Store - Persistent storage for agent configurations
 * Stores agent definitions in data/agents.json
 */
const fs = require('fs');
const path = require('path');

// 确定数据目录：Electron 环境用 AppData
function getDataDir() {
  if (process.resourcesPath && __dirname.includes('app.asar')) {
    const appData = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'multi-agent-collab', 'data');
  }
  return path.join(__dirname, '..', 'data');
}

const AGENTS_PATH = path.join(getDataDir(), 'agents.json');

// Built-in agents (cannot be deleted, only modified)
const BUILTIN_AGENTS = {
  hermes: {
    id: 'hermes',
    name: 'Hermes',
    type: 'cli',
    platform: 'wsl',
    role: '主脑调度',
    description: '协调智能体任务分配，负责团队管理、决策分析',
    skills: ['任务调度', '决策分析', '团队协调', '进度管理'],
    icon: '🧠',
    color: '#8B5CF6',
    config: {
      command: 'hermes',
      args: ['-z', '{prompt}'],
      timeout: 120000,
    },
    enabled: true,
    priority: 0,
    maxConcurrent: 99,
    builtin: true,
  },
  claude: {
    id: 'claude',
    name: 'Claude Code',
    type: 'cli',
    platform: 'wsl',
    role: '代码专家',
    description: '负责代码生成、架构设计、代码审查、调试修复',
    skills: ['代码生成', '架构设计', '代码审查', '调试修复', 'Python', 'JavaScript', 'Go'],
    icon: '🧠',
    color: '#3B82F6',
    config: {
      command: 'claude',
      args: ['-p', '{prompt}', '--output-format', 'json', '--max-turns', '5'],
      model: 'claude-sonnet-4',
      timeout: 120000,
    },
    enabled: true,
    priority: 1,
    maxConcurrent: 1,
    builtin: true,
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    type: 'cli',
    platform: 'windows',
    role: '任务执行',
    description: '负责任务执行、自动化脚本、部署运维、文件处理',
    skills: ['任务执行', '自动化脚本', '部署运维', '文件处理', 'Shell脚本', 'CI/CD'],
    icon: '⚡',
    color: '#10B981',
    config: {
      command: 'codex',
      args: ['exec', '-'],
      timeout: 300000,
    },
    enabled: true,
    priority: 2,
    maxConcurrent: 1,
    builtin: true,
  },
  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    type: 'cli',
    platform: 'auto',
    role: '编程助手',
    description: '负责测试编写、质量检查、覆盖率分析、文档生成',
    skills: ['测试编写', '质量检查', '覆盖率分析', '文档生成', '单元测试', '集成测试'],
    icon: '🔧',
    color: '#F59E0B',
    config: {
      command: 'opencode',
      args: ['run'],
      timeout: 120000,
    },
    enabled: true,
    priority: 3,
    maxConcurrent: 1,
    builtin: true,
  },
};

class AgentStore {
  constructor() {
    this.agents = new Map();
    this.load();
  }

  /**
   * Load agents from persistent storage, merge with built-in defaults
   */
  load() {
    // Start with built-in agents
    for (const [id, agent] of Object.entries(BUILTIN_AGENTS)) {
      this.agents.set(id, { ...agent });
    }

    // Load saved agents
    try {
      if (fs.existsSync(AGENTS_PATH)) {
        const saved = JSON.parse(fs.readFileSync(AGENTS_PATH, 'utf8'));
        for (const [id, agent] of Object.entries(saved)) {
          const existing = this.agents.get(id);
          if (existing && existing.builtin) {
            // Merge saved config into built-in agent (deep merge config, preserve builtin flag)
            const mergedConfig = { ...existing.config, ...agent.config };
            this.agents.set(id, { ...existing, ...agent, config: mergedConfig, builtin: true, id });
          } else {
            // Custom agent, load as-is
            this.agents.set(id, { ...agent, id });
          }
        }
        console.log(`[AgentStore] 加载了 ${this.agents.size} 个agent配置`);
      }
    } catch (e) {
      console.error('[AgentStore] 加载配置失败:', e.message);
    }
  }

  /**
   * Save all agents to persistent storage
   */
  save() {
    try {
      const dir = path.dirname(AGENTS_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = Object.fromEntries(this.agents);
      fs.writeFileSync(AGENTS_PATH, JSON.stringify(data, null, 2), 'utf8');
      return true;
    } catch (e) {
      console.error('[AgentStore] 保存配置失败:', e.message);
      return false;
    }
  }

  /**
   * Get all agents as array
   */
  getAll() {
    return Array.from(this.agents.values());
  }

  /**
   * Get enabled agents sorted by priority
   */
  getEnabled() {
    return this.getAll()
      .filter(a => a.enabled)
      .sort((a, b) => (a.priority || 99) - (b.priority || 99));
  }

  /**
   * Get a specific agent by ID
   */
  get(id) {
    return this.agents.get(id) || null;
  }

  /**
   * Add a new custom agent
   */
  add(agentData) {
    const { id, name, type, role, description, skills, config, icon, color, priority, maxConcurrent } = agentData;

    if (!id || !name) {
      return { success: false, error: '缺少id或name' };
    }

    if (this.agents.has(id)) {
      return { success: false, error: `Agent ${id} 已存在` };
    }

    const agent = {
      id,
      name,
      type: type || 'custom',
      role: role || '通用助手',
      description: description || '',
      skills: skills || [],
      icon: icon || '📦',
      color: color || '#6B7280',
      config: config || {},
      enabled: true,
      priority: priority !== undefined ? priority : 10,
      maxConcurrent: maxConcurrent || 1,
      builtin: false,
      createdAt: Date.now(),
    };

    this.agents.set(id, agent);
    this.save();

    console.log(`[AgentStore] 添加agent: ${name} (${id})`);
    return { success: true, agent };
  }

  /**
   * Update an existing agent
   */
  update(id, updates) {
    const agent = this.agents.get(id);
    if (!agent) {
      return { success: false, error: `Agent ${id} 不存在` };
    }

    // Don't allow changing id or builtin flag
    delete updates.id;
    delete updates.builtin;

    Object.assign(agent, updates);
    this.agents.set(id, agent);
    this.save();

    console.log(`[AgentStore] 更新agent: ${id}`);
    return { success: true, agent };
  }

  /**
   * Delete a custom agent (built-in agents cannot be deleted)
   */
  delete(id) {
    const agent = this.agents.get(id);
    if (!agent) {
      return { success: false, error: `Agent ${id} 不存在` };
    }

    if (agent.builtin) {
      return { success: false, error: `内置agent ${id} 不能删除，只能禁用` };
    }

    this.agents.delete(id);
    this.save();

    console.log(`[AgentStore] 删除agent: ${id}`);
    return { success: true };
  }

  /**
   * Find the best agent for a task based on keyword matching
   */
  dispatchForTask(taskText) {
    const lower = taskText.toLowerCase();
    const enabled = this.getEnabled().filter(a => a.id !== 'hermes');

    // Score each agent based on skill match
    const scored = enabled.map(agent => {
      let score = 0;
      const skills = agent.skills || [];
      const description = (agent.description || '').toLowerCase();
      const role = (agent.role || '').toLowerCase();

      // Match skills (exact word boundary or full containment)
      for (const skill of skills) {
        const sLower = skill.toLowerCase();
        // Check if the task text contains this skill as a meaningful keyword
        if (lower.includes(sLower) || sLower.split(/[,，/\s]+/).some(w => w.length >= 2 && lower.includes(w))) {
          score += 3;
        }
      }

      // Match role keywords
      if (lower.includes(role)) score += 2;

      // Common keyword matching
      const keywordMap = {
        code: ['代码', '编码', '开发', '函数', '模块', '实现', 'bug', 'api', 'code', 'backend', '前端', '后端', '修复'],
        deploy: ['部署', '执行', '自动化', '批量', '文件', 'deploy', '脚本', '环境', '配置', '安装', '构建', '发布'],
        test: ['测试', '检查', '审查', '质量', '覆盖', 'test', '单元测试', '集成测试', '验证', '断言'],
        plan: ['协调', '规划', '管理', '分析', '拆解', '分配', '调度', '总览'],
        write: ['写作', '文案', '文档', '博客', '文章', '内容'],
      };

      // Match based on agent type/skills
      for (const [category, keywords] of Object.entries(keywordMap)) {
        if (keywords.some(kw => lower.includes(kw))) {
          if (agent.skills.some(s => {
            const sLower = s.toLowerCase();
            return (category === 'code' && (sLower.includes('代码') || sLower.includes('code') || sLower.includes('开发'))) ||
                   (category === 'deploy' && (sLower.includes('部署') || sLower.includes('执行') || sLower.includes('自动化'))) ||
                   (category === 'test' && (sLower.includes('测试') || sLower.includes('检查') || sLower.includes('质量'))) ||
                   (category === 'plan' && (sLower.includes('调度') || sLower.includes('协调') || sLower.includes('管理'))) ||
                   (category === 'write' && (sLower.includes('写作') || sLower.includes('文案') || sLower.includes('文档')));
          })) {
            score += 2;
          }
        }
      }

      // Priority bonus (lower priority number = higher bonus)
      score += Math.max(0, 5 - (agent.priority || 10));

      return { agent, score };
    });

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);

    // Return best match, or hermes as default
    if (scored.length > 0 && scored[0].score > 0) {
      return scored[0].agent.id;
    }

    return 'hermes';
  }
}

module.exports = AgentStore;
