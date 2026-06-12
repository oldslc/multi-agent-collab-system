// --- State ---
let agents = [], messages = [], tasks = [], currentStats = {};
let ws, reconnectTimer;
let typingAgent = null;
let soundEnabled = false;
let projects = [];
let currentProjectId = null; // null = 默认项目

// --- Project Management ---
let selectedProjectIcon = '📁';
let selectedProjectColor = '#8B5CF6';

async function loadProjects() {
  try {
    const result = await apiGet('/api/projects');
    projects = result.projects || [];
  } catch (e) {
    console.error('加载项目列表失败:', e);
    // 失败时至少有默认项目
    if (projects.length === 0) {
      projects = [{ id: null, name: '默认', description: '未分组的消息和任务', color: '#6B7280', icon: '📋', stats: { msgCount: 0, taskCount: 0, activeTasks: 0 } }];
    }
  }
  renderProjectMenu();
  renderProjectGrid();
}

async function toggleProjectMenu() {
  const menu = document.getElementById('project-menu');
  const isHidden = menu.classList.contains('hidden');

  if (isHidden) {
    // 确保项目列表已加载
    if (projects.length === 0) {
      await loadProjects();
    }
    renderProjectMenu();
    menu.classList.remove('hidden');
    // 点击外部关闭
    const closeHandler = (e) => {
      if (!document.getElementById('project-selector').contains(e.target)) {
        menu.classList.add('hidden');
        document.removeEventListener('click', closeHandler);
      }
    };
    setTimeout(() => document.addEventListener('click', closeHandler), 0);
  } else {
    menu.classList.add('hidden');
  }
}

function renderProjectMenu() {
  const menu = document.getElementById('project-menu');
  if (!menu) return;

  let html = `<button onclick="openCreateProjectForm()" class="w-full text-left px-3 py-2 hover:bg-gray-700/50 transition flex items-center gap-2 text-green-400">
    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
    <span class="text-sm font-medium">新建项目</span>
  </button>
  <button onclick="openProjectPanel()" class="w-full text-left px-3 py-2 hover:bg-gray-700/50 transition flex items-center gap-2 text-purple-400">
    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"/></svg>
    <span class="text-sm font-medium">管理项目</span>
  </button>
  <div class="border-t border-gray-700 my-1"></div>`;

  for (const p of projects) {
    const isActive = p.id === currentProjectId;
    const stats = p.stats || {};
    html += `<button onclick="switchProject('${p.id || ''}')" class="w-full text-left px-3 py-2 hover:bg-gray-700/50 transition flex items-center gap-2 ${isActive ? 'bg-purple-600/10' : ''}">
      <span class="text-lg">${p.icon || '📁'}</span>
      <div class="flex-1 min-w-0">
        <div class="text-sm font-medium ${isActive ? 'text-purple-300' : 'text-gray-300'}">${escapeHtml(p.name)}</div>
        <div class="text-[10px] text-gray-500">${stats.msgCount || 0} 消息 · ${stats.taskCount || 0} 任务</div>
      </div>
      ${isActive ? '<svg class="w-4 h-4 text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>' : ''}
    </button>`;
  }

  menu.innerHTML = html;
}

// Project Panel
function openProjectPanel() {
  const menu = document.getElementById('project-menu');
  if (menu) menu.classList.add('hidden');
  document.getElementById('project-panel').classList.remove('hidden');
  loadProjects();
}

function closeProjectPanel() {
  document.getElementById('project-panel').classList.add('hidden');
}

function renderProjectGrid() {
  const grid = document.getElementById('project-grid');
  if (!grid) return;

  // Update stats
  let totalMsgs = 0, totalTasks = 0, totalActive = 0;
  projects.forEach(p => {
    const s = p.stats || {};
    totalMsgs += s.msgCount || 0;
    totalTasks += s.taskCount || 0;
    totalActive += s.activeTasks || 0;
  });
  const statTotal = document.getElementById('proj-stat-total');
  const statMsgs = document.getElementById('proj-stat-msgs');
  const statTasks = document.getElementById('proj-stat-tasks');
  const statActive = document.getElementById('proj-stat-active');
  if (statTotal) statTotal.textContent = projects.length;
  if (statMsgs) statMsgs.textContent = totalMsgs;
  if (statTasks) statTasks.textContent = totalTasks;
  if (statActive) statActive.textContent = totalActive;

  grid.innerHTML = projects.map(p => {
    const stats = p.stats || {};
    const isActive = p.id === currentProjectId;
    const color = p.color || '#8B5CF6';
    const completionRate = stats.taskCount > 0
      ? Math.round(((stats.taskCount - stats.activeTasks) / stats.taskCount) * 100)
      : 0;

    return `<div class="project-card ${isActive ? 'active' : ''}" style="--project-color: ${color}" onclick="switchProject('${p.id || ''}'); closeProjectPanel();">
      <div class="project-actions">
        ${p.id ? `<button class="project-action-btn" onclick="event.stopPropagation(); editProject('${p.id}')" title="编辑">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
        </button>
        <button class="project-action-btn hover:!bg-red-600/30 hover:!text-red-400" onclick="event.stopPropagation(); deleteProject('${p.id}')" title="删除">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
        </button>` : ''}
      </div>
      <div class="flex items-start gap-4">
        <div class="project-icon" style="background: ${color}">${p.icon || '📁'}</div>
        <div class="flex-1 min-w-0">
          <div class="project-name">${escapeHtml(p.name)}</div>
          <div class="project-desc">${escapeHtml(p.description || '暂无描述')}</div>
        </div>
      </div>
      <div class="project-stats">
        <div class="project-stat">
          <div class="value" style="color: ${color}">${stats.msgCount || 0}</div>
          <div class="label">消息</div>
        </div>
        <div class="project-stat">
          <div class="value" style="color: ${color}">${stats.taskCount || 0}</div>
          <div class="label">任务</div>
        </div>
        <div class="project-stat">
          <div class="value" style="color: ${color}">${stats.activeTasks || 0}</div>
          <div class="label">进行中</div>
        </div>
        <div class="project-stat">
          <div class="value" style="color: ${color}">${completionRate}%</div>
          <div class="label">完成率</div>
        </div>
      </div>
    </div>`;
  }).join('');
}

// Project Create/Edit
function openCreateProjectForm() {
  document.getElementById('project-edit-title').innerHTML = '<svg class="w-5 h-5 text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg> 新建项目';
  document.getElementById('project-edit-id').value = '';
  document.getElementById('project-edit-name').value = '';
  document.getElementById('project-edit-desc').value = '';
  document.getElementById('project-edit-submit').textContent = '创建项目';
  selectedProjectIcon = '📁';
  selectedProjectColor = '#8B5CF6';
  updateIconColorUI();
  document.getElementById('project-edit-modal').classList.remove('hidden');
}

function editProject(projectId) {
  const p = projects.find(x => x.id === projectId);
  if (!p) return;
  document.getElementById('project-edit-title').innerHTML = '<svg class="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg> 编辑项目';
  document.getElementById('project-edit-id').value = projectId;
  document.getElementById('project-edit-name').value = p.name || '';
  document.getElementById('project-edit-desc').value = p.description || '';
  document.getElementById('project-edit-submit').textContent = '保存修改';
  selectedProjectIcon = p.icon || '📁';
  selectedProjectColor = p.color || '#8B5CF6';
  updateIconColorUI();
  document.getElementById('project-edit-modal').classList.remove('hidden');
}

async function deleteProject(projectId) {
  const p = projects.find(x => x.id === projectId);
  if (!p) return;
  if (!confirm(`确定要删除项目「${p.name}」吗？\n\n项目内的消息和任务将移回默认项目。`)) return;

  try {
    await apiDelete(`/api/projects/${projectId}`);
    showToast('项目已删除: ' + p.name);
    if (currentProjectId === projectId) {
      currentProjectId = null;
      document.getElementById('project-icon').textContent = '📋';
      document.getElementById('project-name').textContent = '默认';
      switchProject(null);
    }
    loadProjects();
  } catch (e) {
    showToast('删除失败: ' + e.message, 'error');
  }
}

function closeProjectEditModal() {
  document.getElementById('project-edit-modal').classList.add('hidden');
}

function pickProjectIcon(icon) {
  selectedProjectIcon = icon;
  updateIconColorUI();
}

function pickProjectColor(color) {
  selectedProjectColor = color;
  updateIconColorUI();
}

function updateIconColorUI() {
  document.querySelectorAll('.project-icon-btn').forEach(btn => {
    btn.classList.toggle('active', btn.textContent.trim() === selectedProjectIcon);
  });
  document.querySelectorAll('.project-color-btn').forEach(btn => {
    const bg = btn.style.backgroundColor || btn.className.match(/bg-(\w+)-500/)?.[0];
    btn.classList.remove('ring-2', 'ring-offset-2', 'ring-offset-gray-800');
  });
  // Highlight selected color
  const colorMap = {
    '#8B5CF6': 'purple', '#3B82F6': 'blue', '#10B981': 'green',
    '#F59E0B': 'yellow', '#EF4444': 'red', '#EC4899': 'pink',
    '#06B6D4': 'cyan', '#F97316': 'orange'
  };
  const colorName = colorMap[selectedProjectColor];
  if (colorName) {
    const btn = document.querySelector(`.project-color-btn.bg-${colorName}-500`);
    if (btn) {
      btn.classList.add('ring-2', 'ring-offset-2', 'ring-offset-gray-800');
      btn.style.ringColor = selectedProjectColor;
    }
  }
}

async function submitProjectEdit() {
  const id = document.getElementById('project-edit-id').value;
  const name = document.getElementById('project-edit-name').value.trim();
  const desc = document.getElementById('project-edit-desc').value.trim();

  if (!name) {
    showToast('请输入项目名称', 'error');
    return;
  }

  try {
    if (id) {
      // Edit
      await apiPut(`/api/projects/${id}`, { name, description: desc, icon: selectedProjectIcon, color: selectedProjectColor });
      showToast('项目已更新');
    } else {
      // Create
      await apiPost('/api/projects', { name, description: desc, icon: selectedProjectIcon, color: selectedProjectColor });
      showToast('项目已创建');
    }
    closeProjectEditModal();
    loadProjects();
  } catch (e) {
    showToast('操作失败: ' + e.message, 'error');
  }
}

async function switchProject(projectId) {
  currentProjectId = projectId || null;
  const menu = document.getElementById('project-menu');
  if (menu) menu.classList.add('hidden');

  // 更新按钮显示
  const current = projects.find(p => p.id === currentProjectId) || projects[0];
  if (current) {
    document.getElementById('project-icon').textContent = current.icon || '📋';
    document.getElementById('project-name').textContent = current.name || '默认';
  }

  // 加载该项目的消息和任务
  try {
    if (currentProjectId) {
      const detail = await apiGet(`/api/projects/${currentProjectId}/detail`);
      messages = detail.messages || [];
      tasks = detail.tasks || [];
    } else {
      // 默认项目
      const snapshot = await apiGet('/api/messages?limit=200');
      messages = snapshot.messages || [];
      const taskSnap = await apiGet('/api/tasks');
      tasks = taskSnap.tasks || [];
    }
    renderMessages();
    renderTasks();
    renderProjectMenu();
    showToast(`已切换到: ${current ? current.name : '默认'}`);
  } catch (e) {
    console.error('切换项目失败:', e);
  }
}

// --- Audio ---
// P2 修复：复用单个 AudioContext，防止浏览器限制（~6个上限）
let audioCtx = null;
function playNotifSound() {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.frequency.value = 800; osc.type = 'sine';
    gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
    osc.start(audioCtx.currentTime); osc.stop(audioCtx.currentTime + 0.3);
  } catch(e) {}
}

// --- Helpers ---
const $ = s => document.getElementById(s);
const agentMap = () => {
  const map = Object.fromEntries(agents.map(a => [a.id, a]));
  // 添加用户身份
  map['user'] = { id: 'user', name: '用户', color: '#10B981', role: '任务发布者' };
  return map;
};
const statusColor = s => ({ online: 'bg-green-500', busy: 'bg-yellow-500', offline: 'bg-gray-500', error: 'bg-red-500' }[s] || 'bg-gray-500');
const statusLabelMap = { online: '在线', busy: '忙碌', offline: '离线', error: '错误' };
const statusLabel = s => statusLabelMap[s] || s;
const fmtTime = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const taskStatusColor = s => ({ pending: 'text-gray-400', running: 'text-blue-400', done: 'text-green-400', failed: 'text-red-400', verifying: 'text-yellow-400' }[s] || 'text-gray-400');
const taskStatusLabel = s => ({ pending: '等待中', running: '进行中', done: '已完成', failed: '失败', verifying: '验证中' }[s] || s);
const taskStatusPill = s => ({ pending: 'pending', running: 'running', done: 'done', failed: 'failed', verifying: 'verifying' }[s] || 'pending');
const taskBarColor = s => ({ pending: 'progress-pending', running: 'progress-gradient', done: 'progress-done', failed: 'progress-failed', verifying: 'progress-verifying' }[s] || 'progress-pending');

// Border color per agent id to distinguish agents
const agentBorderColor = id => {
  const agent = agents.find(a => a.id === id);
  return agent?.color || '#6B7280';
};

const msgTypeConfig = {
  normal: { label: '', badge: '', bg: '' },
  system: { label: '系统', badge: 'bg-purple-500/20 text-purple-400', bg: 'border-l-2 border-purple-500' },
  task_assign: { label: '📋 分派', badge: 'bg-blue-500/20 text-blue-400', bg: 'border-l-2 border-blue-500' },
  code: { label: '代码', badge: 'bg-green-500/20 text-green-400', bg: 'border-l-2 border-green-500' },
  error: { label: '错误', badge: 'bg-red-500/20 text-red-400', bg: 'border-l-2 border-red-500' },
  help: { label: '🆘 求助', badge: 'bg-red-500/20 text-red-400', bg: 'msg-help' },
  offer: { label: '🤝 接手', badge: 'bg-green-500/20 text-green-400', bg: 'msg-offer' },
  result: { label: '✅ 执行结果', badge: 'bg-emerald-500/20 text-emerald-400', bg: 'border-l-2 border-emerald-500' },
  plan_submit: { label: '📝 方案', badge: 'bg-cyan-500/20 text-cyan-400', bg: 'border-l-2 border-cyan-500' },
  plan_reject: { label: '❌ 拒绝', badge: 'bg-orange-500/20 text-orange-400', bg: 'border-l-2 border-orange-500' },
  plan_approve: { label: '✅ 批准', badge: 'bg-green-500/20 text-green-400', bg: 'border-l-2 border-green-500' },
  task_result: { label: '📤 结果', badge: 'bg-blue-500/20 text-blue-400', bg: 'border-l-2 border-blue-500' },
  task_reject: { label: '🔁 打回', badge: 'bg-red-500/20 text-red-400', bg: 'border-l-2 border-red-500' },
  help_request: { label: '🆘 求助', badge: 'bg-red-500/20 text-red-400', bg: 'border-l-2 border-red-500' },
  decision_request: { label: '🤔 决策', badge: 'bg-yellow-500/20 text-yellow-400', bg: 'border-l-2 border-yellow-500' },
  decision_feedback: { label: '💡 反馈', badge: 'bg-purple-500/20 text-purple-400', bg: 'border-l-2 border-purple-500' },
  cross_collab: { label: '🤝 协作', badge: 'bg-teal-500/20 text-teal-400', bg: 'border-l-2 border-teal-500' },
  discussion: { label: '💬 讨论', badge: 'bg-gray-500/20 text-gray-400', bg: '' },
  final_review: { label: '📊 汇总', badge: 'bg-purple-500/20 text-purple-400', bg: 'border-l-2 border-purple-500' },
  auto_optimize: { label: '🔄 优化', badge: 'bg-indigo-500/20 text-indigo-400', bg: 'border-l-2 border-indigo-500' },
};

// --- Tab Switching ---
function switchTab(tabName) {
  document.querySelectorAll('.rp-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.rp-tab-content').forEach(el => {
    el.classList.toggle('active', el.id === 'tab-' + tabName);
  });
  // 加载技能列表
  if (tabName === 'skills' && !skillsLoaded) {
    loadSkills();
  }
}

// --- Collapsible Sections ---
function toggleSection(section) {
  const el = document.querySelector(`[data-section="${section}"]`);
  if (el) el.classList.toggle('collapsed');
}

// --- Task Filter ---
let currentTaskFilter = 'all';

function setTaskFilter(filter) {
  currentTaskFilter = filter;
  document.querySelectorAll('.task-filter-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === filter);
  });
  renderTasks();
}

// --- Activity Feed ---
const activityFeed = [];
const MAX_ACTIVITY = 50;

function addActivity(type, text, detail) {
  activityFeed.unshift({ type, text, detail, ts: Date.now() });
  if (activityFeed.length > MAX_ACTIVITY) activityFeed.pop();
  renderActivityFeed();
}

function renderActivityFeed() {
  const container = document.getElementById('activity-feed');
  if (!container) return;

  const countEl = document.getElementById('activity-count');
  if (countEl) countEl.textContent = activityFeed.length > 0 ? `${activityFeed.length} 条` : '';

  if (activityFeed.length === 0) {
    container.innerHTML = '<div class="text-center py-8 text-gray-600 text-xs">暂无活动</div>';
    return;
  }

  container.innerHTML = activityFeed.slice(0, 30).map(a => {
    const timeStr = new Date(a.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `<div class="activity-item">
      <div class="activity-dot ${a.type}"></div>
      <div class="flex-1 min-w-0">
        <div class="text-[11px] text-gray-300">${escapeHtml(a.text)}</div>
        ${a.detail ? `<div class="text-[10px] text-gray-600 truncate">${escapeHtml(a.detail)}</div>` : ''}
      </div>
      <span class="text-[9px] text-gray-600 shrink-0">${timeStr}</span>
    </div>`;
  }).join('');
}

// --- Skills List ---
let skillsLoaded = false;

async function loadSkills() {
  try {
    const result = await apiGet('/api/skills');
    const skills = result.skills || [];
    skillsLoaded = true;
    renderSkillsList(skills);
  } catch (e) {
    console.error('加载技能失败:', e);
    const container = document.getElementById('skills-list');
    if (container) container.innerHTML = '<div class="text-center py-8 text-red-400 text-xs">加载失败</div>';
  }
}

function renderSkillsList(skills) {
  const container = document.getElementById('skills-list');
  const countEl = document.getElementById('skills-count');
  if (!container) return;

  if (countEl) countEl.textContent = skills.length > 0 ? `${skills.length} 个` : '';

  if (skills.length === 0) {
    container.innerHTML = `<div class="text-center py-8 text-gray-600 text-xs">
      <div class="text-2xl mb-2">🔌</div>
      <div>暂无已加载的技能</div>
      <div class="text-[10px] text-gray-700 mt-1">将 SKILL.md 文件放入技能目录即可自动加载</div>
    </div>`;
    return;
  }

  container.innerHTML = skills.map(s => {
    const keywords = (s.keywords || []).slice(0, 5);
    const keywordsHtml = keywords.map(k => `<span class="skill-keyword">${escapeHtml(k)}</span>`).join('');
    return `<div class="skill-card">
      <div class="flex items-center gap-2 mb-1">
        <span class="text-sm">🔧</span>
        <span class="skill-name">${escapeHtml(s.name || s.slug || '未命名')}</span>
      </div>
      ${s.description ? `<div class="skill-desc">${escapeHtml(s.description)}</div>` : ''}
      ${keywordsHtml ? `<div class="skill-keywords">${keywordsHtml}</div>` : ''}
    </div>`;
  }).join('');
}

// --- Render Stats ---
function renderStats(stats) {
  if (!stats) return;
  currentStats = stats;
  $('stat-calls').textContent = (stats.totalCalls || 0).toLocaleString();
  $('stat-tokens').textContent = formatTokens(stats.totalTokens || 0);
  $('stat-resp').textContent = (stats.avgResponseTime || 0) + 's';
  $('stat-cost').textContent = '$' + (stats.todayCost || 0).toFixed(4);
  $('stat-active').textContent = stats.activeTasks || 0;
  const total = (stats.completedTasks || 0) + (stats.activeTasks || 0);
  const rate = total > 0 ? Math.round((stats.completedTasks / total) * 100) : 0;
  $('stat-rate').textContent = rate + '%';

  // Update monitor tab stats too
  if ($('monitor-calls')) $('monitor-calls').textContent = (stats.totalCalls || 0).toLocaleString();
  if ($('monitor-tokens')) $('monitor-tokens').textContent = formatTokens(stats.totalTokens || 0);
  if ($('monitor-resp')) $('monitor-resp').textContent = (stats.avgResponseTime || 0) + 's';
  if ($('monitor-cost')) $('monitor-cost').textContent = '$' + (stats.todayCost || 0).toFixed(4);
}

function formatTokens(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return n.toString();
}

// --- Render Metrics Panel ---
function renderMetrics(metrics) {
  if (!metrics) return;

  // Response time bar chart - show last 10
  const chart = $('response-chart');
  const history = (metrics.responseTimeHistory || []).slice(-10);
  if (history.length > 0) {
    const maxVal = Math.max(...history.map(h => h.value), 1);
    chart.innerHTML = history.map(h => {
      const pct = Math.max(5, (h.value / maxVal) * 100);
      return `<div class="chart-bar" style="height:${pct}%" data-tip="${h.value.toFixed(2)}s"></div>`;
    }).join('');
  } else {
    chart.innerHTML = '<div class="text-xs text-gray-600 w-full text-center py-6">暂无数据</div>';
  }

  // Per agent metrics - table format
  const tableBody = $('metrics-table-body');
  const perAgent = metrics.perAgent || [];
  tableBody.innerHTML = perAgent.map(m => {
    const agent = agents.find(a => a.id === m.agentId);
    if (!agent) return '';
    return `<tr>
      <td>
        <div class="flex items-center gap-2">
          <div class="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white" style="background:${escapeAttr(agent.color)}">${escapeHtml(agent.name)[0]}</div>
          <span style="color:${escapeAttr(agent.color)}" class="font-medium">${escapeHtml(agent.name)}</span>
        </div>
      </td>
      <td class="font-semibold">${m.calls}</td>
      <td>${formatTokens(m.tokens)}</td>
      <td><span class="status-glow ${agent.status || 'offline'}" style="display:inline-block;vertical-align:middle"></span> <span class="text-xs text-gray-400">${statusLabel(agent.status)}</span></td>
    </tr>`;
  }).join('');

  // Also update agent-metrics grid for backward compat if it exists
  const agentMetrics = $('agent-metrics');
  if (agentMetrics) {
    agentMetrics.innerHTML = perAgent.map(m => {
      const agent = agents.find(a => a.id === m.agentId);
      if (!agent) return '';
      return `<div class="bg-gray-700 rounded p-2 text-center">
        <div class="text-xs font-medium mb-1" style="color:${agent.color}">${agent.name}</div>
        <div class="text-lg font-bold text-white">${m.calls}</div>
        <div class="text-[10px] text-gray-400">次调用 · ${formatTokens(m.tokens)} tokens</div>
      </div>`;
    }).join('');
  }
}

// --- Render Chat ---
function renderMessages() {
  const el = $('chat-messages');
  const am = agentMap();
  // 空状态提示（带欢迎引导）
  if (messages.length === 0) {
    el.innerHTML = `<div class="flex flex-col items-center justify-center h-full text-gray-500 py-20">
      <div class="text-5xl mb-4">🤖</div>
      <div class="text-base font-medium text-gray-300 mb-1">欢迎使用多智能体协作面板</div>
      <div class="text-xs text-gray-500 mb-6">在下方输入消息开始对话</div>
      <div class="grid grid-cols-2 gap-2 max-w-xs">
        <button onclick="document.getElementById('msg-input').value='!帮我看看当前目录的文件';sendMessage()" class="text-left text-xs bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-lg px-3 py-2 transition">
          <span class="text-purple-400">⚡</span> 直接执行指令
        </button>
        <button onclick="setTaskMode('plan');document.getElementById('msg-input').value='写一个Hello World Python脚本';document.getElementById('msg-input').focus()" class="text-left text-xs bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-lg px-3 py-2 transition">
          <span class="text-blue-400">📋</span> 发布任务
        </button>
        <button onclick="document.getElementById('msg-input').value='大家觉得这个项目架构怎么样？';sendMessage()" class="text-left text-xs bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-lg px-3 py-2 transition">
          <span class="text-green-400">💬</span> 发起讨论
        </button>
        <button onclick="openDispatch()" class="text-left text-xs bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-lg px-3 py-2 transition">
          <span class="text-yellow-400">🚀</span> 调度Agent
        </button>
      </div>
      <div class="mt-6 text-[10px] text-gray-600 space-y-0.5">
        <div><kbd class="bg-gray-800 px-1 rounded">!</kbd> 前缀 = 直接执行 · <kbd class="bg-gray-800 px-1 rounded">Enter</kbd> 发送 · <kbd class="bg-gray-800 px-1 rounded">Shift+Enter</kbd> 换行</div>
      </div>
    </div>`;
    return;
  }
  el.innerHTML = messages.map((m, idx) => {
    const a = am[m.agentId] || { name: '?', color: '#888', id: '?' };
    const tc = msgTypeConfig[m.type] || msgTypeConfig.normal;
    const badgeHtml = tc.label ? `<span class="msg-badge ${tc.badge}">${tc.label}</span>` : '';
    const processedText = processMessageText(m.text);
    // 接手按钮 - 只对help类型消息且有helpId的显示
    const offerBtn = (m.type === 'help' && m.helpId) ?
      `<div class="mt-2"><button class="btn-offer-help" onclick="offerHelp('${escapeAttr(m.helpId)}')">🤝 我来接手</button></div>` : '';
    const safeId = escapeAttr(a.id);
    const safeName = escapeHtml(a.name);
    const safeColor = escapeAttr(a.color);

    // 消息分组：连续同agent消息合并头像
    const prevMsg = idx > 0 ? messages[idx - 1] : null;
    const sameAgent = prevMsg && prevMsg.agentId === m.agentId && m.type !== 'system';
    const timeDiff = prevMsg ? (m.ts - prevMsg.ts) : Infinity;
    const groupClose = sameAgent && timeDiff < 60000; // 1分钟内同agent算一组

    if (groupClose) {
      // 紧凑模式：不显示头像和名称
      return `<div class="fade-in flex gap-3 items-start ${tc.bg} rounded-r px-2 py-0.5 -mx-2 ml-12">
        <div class="flex-1 min-w-0">
          <div class="text-sm text-gray-300 leading-relaxed">${processedText}</div>
          ${offerBtn}
        </div>
      </div>`;
    }

    return `<div class="fade-in flex gap-3 items-start ${tc.bg} rounded-r px-2 py-1 -mx-2">
      <div class="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white cursor-pointer hover:opacity-80 transition" style="background:${safeColor}" onclick="openProfile('${safeId}')">${safeName[0]}</div>
      <div class="flex-1 min-w-0">
        <div class="flex items-baseline gap-2 mb-0.5">
          <span class="font-semibold text-sm cursor-pointer hover:underline" style="color:${safeColor}" onclick="openProfile('${safeId}')">${safeName}</span>
          ${badgeHtml}
          <span class="text-xs text-gray-500">${fmtTime(m.ts)}</span>
        </div>
        <div class="text-sm text-gray-300 leading-relaxed">${processedText}</div>
        ${offerBtn}
      </div>
    </div>`;
  }).join('');

  // 滚动到底部按钮
  updateScrollButton(el);

  // 只在用户已经在底部时自动滚动
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 150) {
    el.scrollTop = el.scrollHeight;
  }
}

// 滚动到底部按钮
function updateScrollButton(el) {
  let btn = document.getElementById('scroll-bottom-btn');
  const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;

  if (isNearBottom) {
    if (btn) btn.remove();
    return;
  }

  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'scroll-bottom-btn';
    btn.className = 'fixed bottom-24 right-8 w-10 h-10 rounded-full bg-purple-600 hover:bg-purple-500 text-white shadow-lg z-30 flex items-center justify-center transition opacity-80 hover:opacity-100';
    btn.innerHTML = '<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 14l-7 7m0 0l-7-7m7 7V3"/></svg>';
    btn.onclick = () => {
      el.scrollTop = el.scrollHeight;
      btn.remove();
    };
    document.body.appendChild(btn);
  }
}

// 监听聊天面板滚动
document.addEventListener('DOMContentLoaded', () => {
  const chatEl = document.getElementById('chat-messages');
  if (chatEl) {
    chatEl.addEventListener('scroll', () => updateScrollButton(chatEl));
  }
});

// P0 修复：配置 marked 禁止原始 HTML 渲染
if (typeof marked !== 'undefined') {
  marked.setOptions({ headerIds: false, mangle: false });
  // 拦截所有 HTML 标签，只允许 markdown 语法
  const renderer = new marked.Renderer();
  const origHTML = renderer.html;
  renderer.html = (html) => escapeHtml(typeof html === 'object' ? html.text || '' : html);
  marked.setOptions({ renderer });
}

function processMessageText(text) {
  // Handle code blocks
  if (text.includes('```')) {
    return text.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
      return `<div class="msg-code"><div class="text-xs text-gray-500 mb-1">${escapeHtml(lang || 'code')}</div><pre class="whitespace-pre-wrap">${escapeHtml(code.trim())}</pre></div>`;
    });
  }
  return marked.parse(text);
}

// P0 修复：统一的 HTML 转义函数（转义 &, <, >, ", ' 防止 XSS）
function escapeHtml(str) {
  if (typeof str !== 'string') return String(str);
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function escapeAttr(str) { return escapeHtml(str); }

// --- Render Agent Cards (Redesigned) ---
let agentModels = {}; // Store fetched models per agent: { agentId: [models] }

function renderAgentCards() {
  // Update online count
  const onlineCount = agents.filter(a => a.status === 'online' || a.status === 'busy').length;
  const onlineEl = document.getElementById('online-count');
  if (onlineEl) onlineEl.textContent = `${onlineCount}/${agents.length} 在线`;

  $('agent-cards').innerHTML = agents.map(a => {
    const glowClass = a.status || 'offline';
    const isOnline = glowClass === 'online' || glowClass === 'busy';
    const models = agentModels[a.id];
    const currentModel = a.currentModel || '';
    const safeAId = escapeAttr(a.id);
    const safeAColor = escapeAttr(a.color);
    const safeAName = escapeHtml(a.name);
    const safeARole = escapeHtml(a.role || '');
    const safeType = a.type === 'cli' ? 'CLI' : a.type === 'desktop' ? '桌面' : a.type === 'api' ? 'API' : a.type === 'builtin' ? '内置' : escapeHtml(a.type);

    // Model selector
    let modelHtml = '';
    if (isOnline && a.hasApiPort && models && models.length > 0) {
      const optionsHtml = models.map(m =>
        `<option value="${escapeAttr(m.id)}" ${m.id === currentModel ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
      ).join('');
      modelHtml = `<select class="model-select w-full mt-2"
        onchange="event.stopPropagation(); saveAgentModel('${a.id}', this.value)" onclick="event.stopPropagation()">
        ${optionsHtml}
      </select>`;
    } else if (currentModel) {
      modelHtml = `<div class="text-[10px] text-gray-500 mt-2 truncate" title="${escapeAttr(currentModel)}">🔧 ${escapeHtml(currentModel)}</div>`;
    }

    // Task display
    const taskHtml = a.task && a.task !== '暂无任务'
      ? `<div class="text-[10px] text-gray-400 mt-1.5 flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse"></span>${escapeHtml(a.task)}</div>`
      : '';

    return `
    <div class="agent-status-card" onclick="openProfile('${safeAId}')" data-agent-id="${safeAId}"
      style="--agent-color: ${safeAColor}"
      ondragover="event.preventDefault(); this.style.borderColor='rgba(139,92,246,0.5)'"
      ondragleave="this.style.borderColor=''"
      ondrop="handleTaskDrop(event, '${safeAId}'); this.style.borderColor=''">
      <div class="flex items-start gap-3">
        <!-- Avatar -->
        <div class="agent-avatar" style="background:${safeAColor}">
          ${safeAName[0]}
        </div>
        <!-- Info -->
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-0.5">
            <span class="text-[13px] font-bold text-white">${safeAName}</span>
            <span class="status-badge ${glowClass}">
              <span class="status-glow ${glowClass}"></span>
              ${statusLabelMap[glowClass] || '离线'}
            </span>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-[10px] text-gray-500">${safeARole}</span>
            <span class="text-[9px] px-1.5 py-0.5 rounded bg-white/5 text-gray-500 border border-white/5">${safeType}</span>
          </div>
          ${taskHtml}
          ${modelHtml}
        </div>
        <!-- Actions -->
        <div class="flex flex-col gap-1 shrink-0">
          <button class="agent-action-btn" onclick="event.stopPropagation(); dispatchAgent('${safeAId}')" title="调度任务">
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          </button>
          <button class="agent-action-btn" onclick="event.stopPropagation(); toggleAgent('${safeAId}')" title="切换状态">
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
          </button>
        </div>
      </div>
    </div>`;
  }).join('');
}

// 快捷调度函数
function dispatchAgent(agentId) {
  $('dispatch-agent').value = agentId;
  openDispatch();
}

// escapeAttr 已在文件顶部统一定义

// Fetch available models for an agent
async function fetchAgentModels(agentId) {
  try {
    const result = await apiGet(`/api/agents/${agentId}/models`);
    if (result.success) {
      agentModels[agentId] = result.models || [];
      // Update current model in agents array
      const agent = agents.find(a => a.id === agentId);
      if (agent && result.currentModel) {
        agent.currentModel = result.currentModel;
      }
      renderAgentCards();
    }
  } catch (e) {
    console.error(`获取 ${agentId} 模型列表失败:`, e.message);
    agentModels[agentId] = [];
    renderAgentCards();
  }
}

// Save model selection for an agent
async function saveAgentModel(agentId, model) {
  try {
    const result = await apiPut(`/api/agents/${agentId}/model`, { model });
    if (result.success) {
      // Update local state
      const agent = agents.find(a => a.id === agentId);
      if (agent) {
        agent.currentModel = model;
      }
      showToast(`模型已切换为 ${model}`);
    } else {
      showToast(`保存失败: ${result.error || '未知错误'}`);
    }
  } catch (e) {
    showToast(`保存失败: ${e.message}`);
  }
}

function calcUptime(start) {
  const s = Math.floor((Date.now() - start) / 1000);
  const m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m ${s % 60}s`;
}

// --- Clear Chat ---
function clearChat() {
  if (!confirm('确定清空所有对话记录？')) return;
  fetch('/api/messages/clear', { method: 'POST' })
    .then(r => r.json())
    .then(d => {
      if (d.success) {
        messages = [];
        renderMessages();
        showToast('对话已清空');
      }
    })
    .catch(() => showToast('清空失败'));
}

// --- Clear Completed Tasks ---
function clearCompletedTasks() {
  if (!ws || ws.readyState !== 1) return;
  
  // 清理store中已完成的任务
  fetch('/api/tasks/clear-completed', { method: 'POST' })
    .then(r => r.json())
    .then(d => {
      if (d.success) {
        showToast(`已清理 ${d.cleared || 0} 个已完成任务`);
        // 清理前端任务列表
        tasks = tasks.filter(t => t.status !== 'done');
        teTasks = teTasks.filter(t => t.status !== 'completed');
        renderTasks();
        renderTETasks();
      }
    })
    .catch(() => showToast('清理失败'));
}

// --- Render Tasks (Redesigned) ---
function renderTasks() {
  // Update task count
  const activeTasks = tasks.filter(t => t.status === 'running' || t.status === 'pending').length;
  const taskCountEl = document.getElementById('task-count');
  if (taskCountEl) taskCountEl.textContent = activeTasks > 0 ? `${activeTasks} 进行中` : '';

  if (tasks.length === 0) {
    $('task-list').innerHTML = `<div class="text-center py-6 text-gray-600 text-xs">暂无任务</div>`;
    return;
  }

  // 按状态排序: running > pending > done
  let sorted = [...tasks].sort((a, b) => {
    const order = { running: 0, pending: 1, done: 2, failed: 3 };
    return (order[a.status] ?? 9) - (order[b.status] ?? 9);
  });

  // 应用筛选
  if (currentTaskFilter !== 'all') {
    sorted = sorted.filter(t => t.status === currentTaskFilter);
  }

  const am = agentMap();

  if (sorted.length === 0) {
    $('task-list').innerHTML = `<div class="text-center py-4 text-gray-600 text-xs">
      ${currentTaskFilter === 'all' ? '暂无任务' : '无匹配任务'}
    </div>`;
    return;
  }

  $('task-list').innerHTML = sorted.slice(0, 20).map(t => {
    const agent = am[t.agentId] || { name: '?', color: '#6B7280' };
    const statusIcon = t.status === 'running' ? '⏳' : t.status === 'done' ? '✅' : t.status === 'failed' ? '❌' : '⏸️';
    const nameClass = t.status === 'done' ? 'line-through text-gray-600' : 'text-gray-300';
    const progressHtml = t.status === 'running' && t.progress > 0
      ? `<div class="task-progress-mini mt-1"><div class="task-progress-mini-bar" style="width:${t.progress}%"></div></div>`
      : '';

    return `<div class="task-item">
      <div class="task-status-icon ${t.status}">${statusIcon}</div>
      <div class="flex-1 min-w-0">
        <div class="text-[11px] ${nameClass} truncate">${escapeHtml(t.name)}</div>
        <div class="flex items-center gap-2 mt-0.5">
          <span class="text-[9px] px-1 py-0.5 rounded" style="background:${escapeAttr(agent.color)}15;color:${escapeAttr(agent.color)}">${escapeHtml(agent.name)}</span>
          ${t.progress > 0 && t.status === 'running' ? `<span class="text-[9px] text-gray-500">${t.progress}%</span>` : ''}
        </div>
        ${progressHtml}
      </div>
    </div>`;
  }).join('');
}

function handleTaskDrop(event, agentId) {
  const taskId = parseInt(event.dataTransfer.getData('taskId'));
  if (!taskId || !ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'reassign_task', taskId, agentId }));
}

function reassignTask(taskId) {
  // Cycle to next agent
  const agentIds = agents.map(a => a.id);
  const task = tasks.find(t => t.id === taskId);
  if (!task) return;
  const currentIdx = agentIds.indexOf(task.agentId);
  const nextIdx = (currentIdx + 1) % agentIds.length;
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'reassign_task', taskId, agentId: agentIds[nextIdx] }));
}

// --- Workflow Visualization (simplified) ---
function renderWorkflow() {
  // Find active task
  const activeTask = tasks.find(t => t.status === 'running');
  const activeTaskName = activeTask ? activeTask.name : '';
  
  // Update task name in status tab
  const taskNameEl = $('workflow-task-name');
  if (taskNameEl) {
    taskNameEl.textContent = activeTaskName ? `当前任务: ${activeTaskName}` : '';
  }
}

// --- Selects ---
function populateSelects() {
  const opts = '<option value="auto">🤖 自动分配</option>' +
    agents.filter(a => a.enabled !== false).map(a => `<option value="${a.id}">${a.icon || '📦'} ${a.name}</option>`).join('');
  $('agent-select').innerHTML = opts;

  // Update dispatch modal select
  const dispatchSelect = $('dispatch-agent');
  if (dispatchSelect) {
    dispatchSelect.innerHTML = agents
      .filter(a => a.id !== 'hermes' && a.enabled !== false)
      .map(a => `<option value="${a.id}">${a.icon || '📦'} ${a.name} (${a.role || ''})</option>`)
      .join('');
  }

  // Update task modal select
  const taskSelect = $('task-agent');
  if (taskSelect) {
    taskSelect.innerHTML = '<option value="">自动分配</option>' +
      agents.filter(a => a.enabled !== false).map(a => `<option value="${a.id}">${a.icon || '📦'} ${a.name}</option>`).join('');
  }
}

// --- WebSocket ---
function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    $('conn-dot').className = 'w-2.5 h-2.5 rounded-full bg-green-500 inline-block conn-pulse';
    $('conn-label').textContent = '已连接';
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    // 重连成功提示
    if (reconnectDelay > 2000) {
      showToast('连接已恢复');
    }
  };

  // P2 修复：WebSocket 重连指数退避
  let reconnectDelay = 2000;
  ws.onclose = () => {
    $('conn-dot').className = 'w-2.5 h-2.5 rounded-full bg-red-500 inline-block pulse';
    $('conn-label').textContent = '连接断开，正在重连...';
    reconnectTimer = setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 1.5, 30000); // 最大30秒
      connect();
    }, reconnectDelay);
  };

  ws.onerror = () => ws.close();

  ws.onmessage = (e) => {
    // P1 修复：JSON.parse try/catch 防止崩溃
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    reconnectDelay = 2000; // 连接成功，重置退避
    switch (msg.type) {
      case 'snapshot':
        agents = msg.agents; messages = msg.messages; tasks = msg.tasks;
        populateSelects();
        renderMessages(); renderAgentCards(); renderTasks(); renderWorkflow();
        renderStats(msg.stats);
        renderMetrics(msg.metrics);
        // 加载项目列表
        loadProjects();
        // Auto-fetch models for online agents with API ports
        agents.filter(a => (a.status === 'online' || a.status === 'busy') && a.hasApiPort)
          .forEach(a => fetchAgentModels(a.id));
        break;
      case 'messages_cleared':
        messages = [];
        renderMessages();
        break;
      case 'tasks_cleared':
        tasks = tasks.filter(t => t.status !== 'done');
        renderTasks();
        break;
      case 'message_new':
        messages.push(msg.message);
        if (messages.length > 500) messages.splice(0, messages.length - 500);
        renderMessages();
        if (msg.stats) renderStats(msg.stats);
        playNotifSound();
        // 活动流：记录非用户消息
        if (msg.message.agentId !== 'user') {
          const agentName = (agents.find(a => a.id === msg.message.agentId) || {}).name || msg.message.agentId;
          addActivity(msg.message.type === 'error' ? 'error' : 'message',
            `${agentName}: ${(msg.message.text || '').substring(0, 60)}...`,
            msg.message.type !== 'normal' ? `[${msg.message.type}]` : '');
        }
        break;
      case 'agent_status':
        const idx = agents.findIndex(a => a.id === msg.agent.id);
        if (idx >= 0) {
          const oldStatus = agents[idx].status;
          agents[idx] = { ...agents[idx], ...msg.agent };
          const newStatus = msg.agent.status;
          if (oldStatus !== newStatus) {
            addActivity('agent', `${msg.agent.name || msg.agent.id} 状态: ${statusLabelMap[newStatus] || newStatus}`);
          }
          if ((newStatus === 'online' || newStatus === 'busy') && oldStatus !== newStatus) {
            if (msg.agent.hasApiPort) fetchAgentModels(msg.agent.id);
          }
        }
        renderAgentCards(); renderWorkflow();
        break;
      case 'task_add':
        tasks.push(msg.task);
        renderTasks(); renderWorkflow();
        if (msg.stats) renderStats(msg.stats);
        addActivity('task', `新任务: ${msg.task.name}`, `分配给 ${(agents.find(a => a.id === msg.task.agentId) || {}).name || msg.task.agentId}`);
        break;
      case 'task_update':
        const ti = tasks.findIndex(t => t.id === msg.task.id);
        if (ti >= 0) {
          const oldTask = tasks[ti];
          tasks[ti] = msg.task;
          // 活动流：记录状态变化
          if (oldTask.status !== msg.task.status) {
            const statusLabels = { done: '✅ 完成', failed: '❌ 失败', running: '⚡ 开始执行' };
            if (statusLabels[msg.task.status]) {
              addActivity('task', `${statusLabels[msg.task.status]}: ${msg.task.name}`);
            }
          }
        }
        renderTasks(); renderWorkflow();
        if (msg.stats) renderStats(msg.stats);
        break;
      case 'typing':
        showTyping(msg.agentId);
        break;
      case 'stats_update':
        renderStats(msg.stats);
        break;
      case 'metrics_update':
        if (msg.metrics) renderMetrics(msg.metrics);
        if (msg.stats) renderStats(msg.stats);
        break;
      case 'agents_update':
        if (msg.agents) { agents = msg.agents; renderAgentCards(); renderWorkflow(); populateSelects(); }
        break;
      case 'agent_added':
      case 'agent_updated':
      case 'agent_removed':
        // Refresh agent list when agents are modified
        apiGet('/api/agents').then(result => {
          agents = (result.agents || []).map(a => ({
            ...a,
            status: a.status || 'offline',
            task: a.task || '暂无任务',
            uptime: a.uptime || Date.now(),
            profile: { skills: a.skills || [], strengths: [], stats: {} }
          }));
          renderAgentCards();
          renderWorkflow();
          populateSelects();
          // Refresh models for online agents with API ports
          agents.filter(a => (a.status === 'online' || a.status === 'busy') && a.hasApiPort)
            .forEach(a => fetchAgentModels(a.id));
        }).catch(e => console.error('刷新agent列表失败:', e));
        break;
      case 'auto_mode_started':
        autoModeActive = true;
        updateAutoModeUI(true);
        break;
      case 'auto_mode_stopped':
        autoModeActive = false;
        updateAutoModeUI(false);
        break;
      case 'auto_mode_status':
        if (msg.status && $('autoRound')) {
          $('autoRound').textContent = msg.status.round || 0;
        }
        break;
      case 'export_data':
        $('export-content').value = msg.markdown;
        $('export-modal').classList.remove('hidden');
        break;
      // Task Engine events
      case 'task_published':
        teTasks.push(msg.task);
        renderTETasks();
        break;
      case 'task_decomposed':
        updateTETask(msg.task);
        renderTETasks();
        break;
      case 'task_completed':
        updateTETask(msg.task);
        renderTETasks();
        break;
      case 'task_failed':
        updateTETask(msg.task);
        renderTETasks();
        break;
      case 'task_status':
        // Update task status from v2 engine
        const statusTask = teTasks.find(t => t.id === msg.task?.id);
        if (statusTask && msg.task) {
          statusTask.status = msg.task.status;
          statusTask.autoRound = msg.task.autoRound || statusTask.autoRound;
        }
        renderTETasks();
        break;
      case 'subtask_started':
        updateTESubtask(msg.taskId, msg.subtask);
        renderTETasks();
        break;
      case 'subtask_completed':
        updateTESubtask(msg.taskId, msg.subtask);
        renderTETasks();
        break;
      case 'subtask_failed':
        updateTESubtask(msg.taskId, msg.subtask);
        renderTETasks();
        break;
      case 'help_requested':
        activeHelpRequests.push(msg.helpRequest);
        renderHelpRequests();
        break;
      case 'help_offered':
      case 'help_accepted':
        // Remove from active help requests
        activeHelpRequests = activeHelpRequests.filter(h => h.id !== msg.helpRequest?.id);
        renderHelpRequests();
        break;
      // 🆕 Dispatch事件处理
      case 'dispatch_start':
        const dAgent = agents.find(a => a.id === msg.agentId);
        if (dAgent) {
          dAgent.status = 'busy';
          dAgent.task = msg.taskMode ? '执行任务...' : '处理调度...';
          renderAgentCards();
          renderWorkflow();
        }
        addActivity('task', `${msg.agentId} 开始执行调度任务`, msg.taskMode ? '任务模式' : '');
        if (!$('dispatch-modal').classList.contains('hidden')) {
          showDispatchProgress(`${msg.agentId} 开始执行${msg.taskMode ? '(任务模式)' : ''}...`);
        }
        break;
      case 'dispatch_complete':
        const dcAgent = agents.find(a => a.id === msg.agentId);
        if (dcAgent) {
          dcAgent.status = 'online';
          dcAgent.task = '任务完成';
          renderAgentCards();
          renderWorkflow();
        }
        const dur = msg.duration ? (msg.duration / 1000).toFixed(1) : '?';
        addActivity('task', `${msg.agentId} 调度完成`, `耗时 ${dur}s`);
        if (!$('dispatch-modal').classList.contains('hidden')) {
          $('dispatch-progress-bar').style.width = '100%';
          updateDispatchProgress('✅ 执行完成！', 100);
          $('dispatch-result-info').textContent = `耗时 ${dur}s`;
        }
        break;
      case 'dispatch_error':
        // Agent dispatch失败
        const deAgent = agents.find(a => a.id === msg.agentId);
        if (deAgent) {
          deAgent.status = 'error';
          deAgent.task = '任务失败';
          renderAgentCards();
          renderWorkflow();
        }
        if (!$('dispatch-modal').classList.contains('hidden')) {
          updateDispatchProgress('❌ ' + (msg.error || '执行失败'), 0);
          $('dispatch-status-text').className = 'text-sm text-red-400';
        }
        break;
      // Project events
      case 'project_created':
      case 'project_updated':
      case 'project_archived':
        loadProjects();
        break;
    }
  };
}

// --- Typing Indicator ---
// P2 修复：清除上一个 timeout，防止新指示器被旧 timeout 取消
let typingTimeout = null;
function showTyping(agentId) {
  const a = agents.find(a => a.id === agentId);
  if (!a) return;
  if (typingTimeout) clearTimeout(typingTimeout);
  typingAgent = agentId;
  $('typing-agent').textContent = a.name;
  $('typing-agent').style.color = a.color;
  $('typing-bar').classList.remove('hidden');
  typingTimeout = setTimeout(() => {
    $('typing-bar').classList.add('hidden');
    typingAgent = null;
    typingTimeout = null;
  }, 2000);
}

// --- Actions ---
function autoResize(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

function sendMessage() {
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text) return;
  // 断连时给用户反馈
  if (!ws || ws.readyState !== 1) {
    showToast('连接断开，消息发送失败，请等待重连', 'error');
    return;
  }

  // 先把用户消息显示在聊天中（所有模式都需要）
  const userMsg = {
    id: Date.now(),
    agentId: 'user',
    text: text,
    ts: Date.now(),
    type: 'normal'
  };
  messages.push(userMsg);
  renderMessages();

  // 根据模式分发
  if (currentTaskMode === 'plan') {
    // 计划模式：强制走讨论，禁止直接执行
    // 即使有 ! 前缀也只讨论不操作
    ws.send(JSON.stringify({ type: 'send_message', agentId: 'user', text: '[计划模式] ' + text, msgType: 'normal', forceChat: true }));
    showToast('📋 已提交讨论（只分析不执行）');
  } else if (currentTaskMode === 'auto') {
    // 全自动模式：发布到任务引擎，自动执行+协作
    ws.send(JSON.stringify({ type: 'publish_task', task: text, mode: 'auto' }));
    showToast('⚡ 全自动模式，Agent自主执行中...');
  } else {
    // 标准模式：走正常消息流程，由意图分类器决定
    ws.send(JSON.stringify({ type: 'send_message', agentId: 'user', text, msgType: 'normal' }));
  }

  input.value = '';
  input.style.height = 'auto';
  input.focus();
}

function toggleAgent(id) {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'toggle_agent', agentId: id }));
}

// toggleClaudeApiConfig / toggleCodexApiConfig / toggleOpencodeApiConfig / discoverDesktopApps
// 已移除：引用不存在的 DOM 元素，会导致运行时崩溃

// --- Task Modal ---
function openTaskModal() { $('task-modal').classList.remove('hidden'); $('task-name').value = ''; $('task-name').focus(); }
function closeTaskModal() { $('task-modal').classList.add('hidden'); }

function addTask() {
  const name = $('task-name').value.trim();
  if (!name || !ws || ws.readyState !== 1) return;
  const agentId = $('task-agent').value || '';
  ws.send(JSON.stringify({ type: 'add_task', name, agentId }));
  closeTaskModal();
}

// --- Auto Conversation ---
function openAutoConvo() { $('auto-convo-modal').classList.remove('hidden'); $('auto-convo-input').focus(); }
function closeAutoConvo() { $('auto-convo-modal').classList.add('hidden'); }
function setAutoConvoText(text) { $('auto-convo-input').value = text; }

function startAutoConvo() {
  const taskDesc = $('auto-convo-input').value.trim();
  const template = $('pipeline-template').value;
  if (!taskDesc || !ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'auto_conversation', taskDesc, template }));
  closeAutoConvo();
}

// --- Agent Profile ---
function openProfile(agentId) {
  const a = agents.find(a => a.id === agentId);
  if (!a || !a.profile) return;
  $('profile-avatar').style.background = a.color;
  $('profile-avatar').textContent = a.name[0];
  $('profile-name').textContent = a.name;
  $('profile-name').style.color = a.color;
  $('profile-role').textContent = a.role;
  $('profile-skills').innerHTML = a.profile.skills.map(s => `<span class="text-xs px-2 py-0.5 rounded-full" style="background:${a.color}22;color:${a.color}">${s}</span>`).join('');
  $('profile-strengths').innerHTML = a.profile.strengths.map(s => `<span class="text-xs px-2 py-0.5 rounded-full bg-gray-700 text-gray-300">${s}</span>`).join('');

  const statsHtml = Object.entries(a.profile.stats).map(([k, v]) => {
    const labels = {
      dispatched: '调度任务数', coordinated: '协调对话数',
      linesWritten: '编写代码行', bugsFixed: '修复Bug数',
      tasksExecuted: '执行任务数', filesProcessed: '处理文件数',
      testsWritten: '编写测试数', issuesFound: '发现问题数',
    };
    return `<div class="bg-gray-700 rounded p-2 text-center">
      <div class="text-lg font-bold" style="color:${a.color}">${v}</div>
      <div class="text-[10px] text-gray-400">${labels[k] || k}</div>
    </div>`;
  }).join('');
  $('profile-stats').innerHTML = statsHtml;

  $('profile-modal').classList.remove('hidden');
}
function closeProfile() { $('profile-modal').classList.add('hidden'); }

// --- Settings ---
function openSettings() { $('settings-modal').classList.remove('hidden'); loadConfig(); loadCustomApps(); loadAgentManagement(); }
function closeSettings() { $('settings-modal').classList.add('hidden'); }

// testConnection 已移除：假的 Math.random() 实现。真实测试请用 testAgentById()

// Sound toggle（持久化到 localStorage）
document.addEventListener('DOMContentLoaded', () => {
  const toggle = $('sound-toggle');
  // 恢复上次设置
  const saved = localStorage.getItem('soundEnabled');
  if (saved === 'true') { soundEnabled = true; toggle.checked = true; }
  toggle.addEventListener('change', () => {
    soundEnabled = toggle.checked;
    localStorage.setItem('soundEnabled', String(soundEnabled));
  });
});

// --- Export ---
function exportChat() {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'export_chat' }));
}
function copyExport() {
  const content = $('export-content');
  // 现代 Clipboard API（带回退）
  if (navigator.clipboard) {
    navigator.clipboard.writeText(content.value).then(() => {
      showToast('已复制到剪贴板');
    });
  } else {
    content.select();
    document.execCommand('copy');
    showToast('已复制到剪贴板');
  }
}
function closeExport() { $('export-modal').classList.add('hidden'); }

// P2 修复：点击模态框背景关闭模态框
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-backdrop') || e.target.classList.contains('bg-black/60')) {
    e.target.classList.add('hidden');
  }
});

// --- Sidebar Toggle ---
function toggleSidebar() {
  const sidebar = document.querySelector('.sidebar-panel');
  sidebar.classList.toggle('show');
}

function toggleSidebarPanel() {
  const panel = document.getElementById('sidebar-panel');
  const chatPanel = document.querySelector('.chat-panel');
  panel.classList.toggle('collapsed');

  if (panel.classList.contains('collapsed')) {
    chatPanel.style.width = '100%';
  } else {
    chatPanel.style.width = '';
  }
}

// --- Keyboard Shortcuts ---
document.addEventListener('keydown', (e) => {
  // Enter to send, Shift+Enter for newline
  if (e.key === 'Enter' && !e.shiftKey) {
    const active = document.activeElement;
    if (active && active.id === 'msg-input') {
      e.preventDefault();
      sendMessage();
    }
  }
  // Ctrl+B to toggle sidebar panel
  if (e.ctrlKey && e.key === 'b') {
    e.preventDefault();
    toggleSidebarPanel();
  }
  // Ctrl+/ to toggle mobile sidebar
  if (e.ctrlKey && e.key === '/') {
    e.preventDefault();
    toggleSidebar();
  }
  // Escape to close modals
  if (e.key === 'Escape') {
    closeTaskModal(); closeAutoConvo(); closeSettings(); closeProfile(); closeExport(); closeDispatch(); closeAddAppModal(); closeAgentEditModal(); closeBrowseExeModal(); closeProjectPanel(); closeProjectEditModal();
  }
});

// Uptime ticker
setInterval(() => {
  document.querySelectorAll('.uptime').forEach(el => {
    el.textContent = calcUptime(parseInt(el.dataset.start));
  });
}, 1000);

// --- REST API 调用函数 ---
async function apiGet(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`API错误: ${res.status}`);
  return res.json();
}

async function apiPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: '请求失败' }));
    throw new Error(err.error || `API错误: ${res.status}`);
  }
  return res.json();
}

async function apiPut(path, body) {
  const res = await fetch(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`API错误: ${res.status}`);
  return res.json();
}

async function apiDelete(path) {
  const res = await fetch(path, { method: 'DELETE' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: '请求失败' }));
    throw new Error(err.error || `API错误: ${res.status}`);
  }
  return res.json();
}

async function apiPatch(path, body) {
  const res = await fetch(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`API错误: ${res.status}`);
  return res.json();
}

// --- 真实Agent调度 (增强版) ---
function openDispatch() {
  $('dispatch-modal').classList.remove('hidden');
  $('dispatch-input').focus();
  // 重置进度状态
  hideDispatchProgress();
  $('dispatch-result-info').textContent = '';
}
function closeDispatch() {
  $('dispatch-modal').classList.add('hidden');
  hideDispatchProgress();
}

function showDispatchProgress(text) {
  $('dispatch-progress').classList.remove('hidden');
  $('dispatch-status-text').textContent = text || '正在执行...';
  $('dispatch-progress-bar').style.width = '0%';
  // 启动计时器
  window._dispatchStart = Date.now();
  window._dispatchTimer = setInterval(() => {
    const elapsed = Math.floor((Date.now() - window._dispatchStart) / 1000);
    $('dispatch-elapsed').textContent = `已用时 ${elapsed}s`;
    // 模拟进度条（到90%后停止）
    const pct = Math.min(90, elapsed * 2);
    $('dispatch-progress-bar').style.width = pct + '%';
  }, 1000);
}

function hideDispatchProgress() {
  $('dispatch-progress').classList.add('hidden');
  if (window._dispatchTimer) {
    clearInterval(window._dispatchTimer);
    window._dispatchTimer = null;
  }
}

function updateDispatchProgress(text, pct) {
  $('dispatch-status-text').textContent = text;
  if (pct !== undefined) $('dispatch-progress-bar').style.width = pct + '%';
}

async function dispatchToAgent() {
  const agentId = $('dispatch-agent').value;
  const prompt = $('dispatch-input').value.trim();
  const workdir = $('dispatch-workdir').value.trim();
  const taskMode = $('dispatch-task-mode').checked;
  const skipPermissions = $('dispatch-skip-perm').checked;
  const allowedToolsStr = $('dispatch-tools').value.trim();

  if (!prompt) return;

  const btn = $('dispatch-btn');
  btn.disabled = true;
  btn.textContent = '⏳ 执行中...';

  // 显示进度
  const modeText = taskMode ? '任务模式' : '对话模式';
  showDispatchProgress(`正在调度 ${agentId} (${modeText})...`);

  try {
    const body = { prompt };

    // 传递增强参数
    if (workdir) body.workdir = workdir;
    if (taskMode) body.taskMode = true;
    if (skipPermissions) body.skipPermissions = true;
    if (allowedToolsStr) body.allowedTools = allowedToolsStr.split(',').map(t => t.trim());

    const result = await apiPost(`/api/agents/${agentId}/dispatch`, body);

    // 显示成功结果
    $('dispatch-progress-bar').style.width = '100%';
    updateDispatchProgress('✅ 执行完成！', 100);

    const elapsed = result.duration ? (result.duration / 1000).toFixed(1) : '?';
    const tokens = result.usage ? ((result.usage.input_tokens || 0) + (result.usage.output_tokens || 0)) : 0;
    $('dispatch-result-info').textContent = `耗时 ${elapsed}s | ${tokens} tokens | ${result.platform || ''}`;

    // 3秒后自动关闭
    setTimeout(() => {
      closeDispatch();
      $('dispatch-input').value = '';
    }, 3000);

  } catch (e) {
    hideDispatchProgress();
    updateDispatchProgress('❌ 执行失败: ' + e.message, 0);
    $('dispatch-progress').classList.remove('hidden');
    $('dispatch-status-text').classList.remove('text-green-400');
    $('dispatch-status-text').classList.add('text-red-400');
    // 5秒后恢复颜色
    setTimeout(() => {
      $('dispatch-status-text').classList.add('text-green-400');
      $('dispatch-status-text').classList.remove('text-red-400');
    }, 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = '🚀 执行任务';
  }
}

// 浏览工作目录（用常见目录列表）
function browseWorkdir() {
  const commonDirs = [
    '/mnt/c/Users/27871/Desktop',
    '/mnt/c/Users/27871/Documents',
    '/mnt/c/Users/27871/Downloads',
    '/mnt/c/Users/27871/projects',
    '/home/laomao',
    '/home/laomao/projects',
  ];
  const choice = prompt(
    '选择或输入工作目录:\n\n' +
    commonDirs.map((d, i) => `${i+1}. ${d}`).join('\n') +
    '\n\n输入编号(1-' + commonDirs.length + ')或直接输入路径:',
    '1'
  );
  if (!choice) return;
  const num = parseInt(choice);
  if (num >= 1 && num <= commonDirs.length) {
    $('dispatch-workdir').value = commonDirs[num - 1];
  } else {
    $('dispatch-workdir').value = choice;
  }
}

// --- 配置管理 ---
async function loadConfig() {
  try {
    const cfg = await apiGet('/api/config');
    if (cfg.security) {
      $('cfg-auth-toggle').checked = cfg.security.enableAuth || false;
    }
  } catch (e) {
    console.error('加载配置失败:', e);
  }
}

async function saveSettings() {
  const updates = {
    'security.enableAuth': $('cfg-auth-toggle').checked,
  };
  
  try {
    await apiPut('/api/config', updates);
    closeSettings();
    showToast('配置已保存');
  } catch (e) {
    alert('保存配置失败: ' + e.message);
  }
}

// --- Agent Management (Dynamic) ---
async function loadAgentManagement() {
  try {
    const result = await apiGet('/api/agents');
    renderAgentManagement(result.agents || []);
  } catch (e) {
    console.error('加载Agent列表失败:', e);
  }
}

function renderAgentManagement(agentList) {
  const list = $('agent-management-list');
  const empty = $('agent-management-empty');

  if (!agentList.length) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  list.innerHTML = agentList.map(a => {
    const typeLabel = { cli: 'CLI', desktop: '桌面应用', api: 'API', custom: '自定义', builtin: '内置' }[a.type] || a.type;
    const platformLabel = { auto: '', wsl: ' · WSL', windows: ' · Win' }[a.platform] || '';
    const builtinBadge = a.builtin ? '<span class="text-[10px] bg-gray-600/40 text-gray-400 px-1.5 py-0.5 rounded">内置</span>' : '';
    const enabledDot = a.enabled
      ? '<span class="w-2 h-2 rounded-full bg-green-500"></span>'
      : '<span class="w-2 h-2 rounded-full bg-gray-500"></span>';
    const skillsHtml = (a.skills || []).slice(0, 3).map(s =>
      `<span class="text-[10px] px-1.5 py-0.5 rounded" style="background:${a.color || '#6B7280'}22;color:${a.color || '#6B7280'}">${s}</span>`
    ).join('');
    const extraSkills = (a.skills || []).length > 3 ? `<span class="text-[10px] text-gray-500">+${a.skills.length - 3}</span>` : '';

    return `<div class="bg-gray-750 rounded-lg p-3 border border-gray-700 hover:border-gray-600 transition">
      <div class="flex items-center justify-between mb-2">
        <div class="flex items-center gap-2">
          <span class="text-lg">${a.icon || '📦'}</span>
          <div>
            <div class="flex items-center gap-1.5">
              <span class="text-sm font-medium text-gray-200">${escapeHtml(a.name)}</span>
              ${builtinBadge}
              ${enabledDot}
            </div>
            <span class="text-xs text-gray-400">${escapeHtml(a.role || '')} · ${typeLabel}${platformLabel}</span>
          </div>
        </div>
        <div class="flex items-center gap-1">
          <button onclick="testAgentById('${a.id}')" class="text-xs px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 transition" title="测试连接">🔍</button>
          <button onclick="openEditAgent('${a.id}')" class="text-xs px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 transition" title="编辑">✏️</button>
          ${a.builtin ? '' : `<button onclick="deleteAgent('${a.id}')" class="text-xs px-2 py-1 rounded bg-red-600/20 hover:bg-red-600/40 text-red-400 transition" title="删除">✕</button>`}
        </div>
      </div>
      ${skillsHtml || extraSkills ? `<div class="flex flex-wrap gap-1 mb-1">${skillsHtml}${extraSkills}</div>` : ''}
      ${a.description ? `<div class="text-xs text-gray-500 truncate">${escapeHtml(a.description)}</div>` : ''}
    </div>`;
  }).join('');
}

// --- Agent Edit Modal ---
function openAddAgentModal() {
  $('agent-edit-title').innerHTML = '<svg class="w-5 h-5 text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg> 添加Agent';
  $('agent-edit-id').value = '';
  $('agent-edit-agent-id').value = '';
  $('agent-edit-agent-id').disabled = false;
  $('agent-edit-name').value = '';
  $('agent-edit-type').value = 'cli';
  $('agent-edit-icon').value = '🤖';
  $('agent-edit-role').value = '';
  $('agent-edit-description').value = '';
  $('agent-edit-skills').value = '';
  $('agent-edit-color').value = '#6B7280';
  $('agent-edit-priority').value = '5';
  $('agent-edit-max-concurrent').value = '1';
  $('agent-edit-enabled').checked = true;
  $('agent-edit-platform').value = 'auto';
  onAgentTypeChange();
  $('agent-edit-modal').classList.remove('hidden');
}

async function openEditAgent(agentId) {
  try {
    const result = await apiGet('/api/agents');
    const agent = (result.agents || []).find(a => a.id === agentId);
    if (!agent) { alert('Agent不存在'); return; }

    $('agent-edit-title').innerHTML = '<svg class="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg> 编辑Agent';
    $('agent-edit-id').value = agent.id;
    $('agent-edit-agent-id').value = agent.id;
    $('agent-edit-agent-id').disabled = true;
    $('agent-edit-name').value = agent.name || '';
    $('agent-edit-type').value = agent.type || 'cli';
    $('agent-edit-icon').value = agent.icon || '📦';
    $('agent-edit-role').value = agent.role || '';
    $('agent-edit-description').value = agent.description || '';
    $('agent-edit-skills').value = (agent.skills || []).join(', ');
    $('agent-edit-color').value = agent.color || '#6B7280';
    $('agent-edit-priority').value = agent.priority || 5;
    $('agent-edit-max-concurrent').value = agent.maxConcurrent || 1;
    $('agent-edit-enabled').checked = agent.enabled !== false;
    $('agent-edit-platform').value = agent.platform || 'auto';
    onAgentTypeChange();
    // Fill config fields
    fillConfigFields(agent.config || {});
    $('agent-edit-modal').classList.remove('hidden');
  } catch (e) {
    alert('加载Agent信息失败: ' + e.message);
  }
}

function closeAgentEditModal() {
  $('agent-edit-modal').classList.add('hidden');
}

function onAgentTypeChange() {
  const type = $('agent-edit-type').value;
  const container = $('agent-edit-config-fields');

  const configs = {
    cli: [
      { id: 'cfg-command', label: 'CLI命令', placeholder: 'claude', key: 'command' },
      { id: 'cfg-args', label: '默认参数（逗号分隔）', placeholder: '-p, --output-format, json', key: 'argsStr' },
      { id: 'cfg-model', label: '模型', placeholder: 'claude-sonnet-4', key: 'model' },
      { id: 'cfg-timeout', label: '超时(ms)', placeholder: '120000', key: 'timeout', type: 'number' },
    ],
    desktop: [
      { id: 'cfg-exePath', label: '可执行文件路径', placeholder: '/mnt/d/app/app.exe', key: 'exePath' },
      { id: 'cfg-apiPort', label: 'API端口', placeholder: '57321', key: 'apiPort', type: 'number' },
      { id: 'cfg-model', label: '模型', placeholder: 'mimo-v2.5-pro', key: 'model' },
      { id: 'cfg-timeout', label: '超时(ms)', placeholder: '180000', key: 'timeout', type: 'number' },
    ],
    api: [
      { id: 'cfg-url', label: 'API地址', placeholder: 'http://localhost:11434', key: 'url' },
      { id: 'cfg-model', label: '模型', placeholder: 'llama3', key: 'model' },
      { id: 'cfg-apiKey', label: 'API Key（可选）', placeholder: 'sk-...', key: 'apiKey' },
      { id: 'cfg-timeout', label: '超时(ms)', placeholder: '120000', key: 'timeout', type: 'number' },
    ],
    custom: [
      { id: 'cfg-promptTemplate', label: 'Prompt模板', placeholder: '你是{task}专家，请...', key: 'prompt_template', type: 'textarea' },
      { id: 'cfg-url', label: 'API地址（可选）', placeholder: 'http://localhost:11434', key: 'url' },
      { id: 'cfg-model', label: '模型', placeholder: 'default', key: 'model' },
      { id: 'cfg-timeout', label: '超时(ms)', placeholder: '120000', key: 'timeout', type: 'number' },
    ],
  };

  const fields = configs[type] || configs.cli;
  container.innerHTML = fields.map(f => {
    if (f.type === 'textarea') {
      return `<div><label class="text-xs text-gray-400 mb-1 block">${f.label}</label><textarea id="${f.id}" rows="2" placeholder="${f.placeholder}" class="w-full bg-gray-700 text-xs rounded px-2 py-1.5 border border-gray-600 focus:outline-none focus:border-purple-500 text-gray-200 resize-none" data-key="${f.key}"></textarea></div>`;
    }
    return `<div><label class="text-xs text-gray-400 mb-1 block">${f.label}</label><input type="${f.type || 'text'}" id="${f.id}" placeholder="${f.placeholder}" class="w-full bg-gray-700 text-xs rounded px-2 py-1.5 border border-gray-600 focus:outline-none focus:border-purple-500 text-gray-200" data-key="${f.key}" /></div>`;
  }).join('');
}

function fillConfigFields(config) {
  // Fill in the config fields after a short delay to ensure DOM is ready
  setTimeout(() => {
    for (const [key, value] of Object.entries(config)) {
      if (key === 'args' && Array.isArray(value)) {
        const el = document.querySelector('[data-key="argsStr"]');
        if (el) el.value = value.join(', ');
      } else {
        const el = document.querySelector(`[data-key="${key}"]`);
        if (el) el.value = value;
      }
    }
  }, 50);
}

function gatherConfigFromFields() {
  const config = {};
  document.querySelectorAll('#agent-edit-config-fields [data-key]').forEach(el => {
    const key = el.dataset.key;
    let value = el.value;
    if (!value) return;
    if (key === 'argsStr') {
      config.args = value.split(',').map(s => s.trim()).filter(Boolean);
    } else if (el.type === 'number') {
      config[key] = Number(value);
    } else {
      config[key] = value;
    }
  });
  return config;
}

async function submitAgentEdit() {
  const existingId = $('agent-edit-id').value;
  const isEdit = !!existingId;

  const agentId = isEdit ? existingId : $('agent-edit-agent-id').value.trim();
  const name = $('agent-edit-name').value.trim();

  if (!agentId || !name) {
    alert('请填写Agent ID和名称');
    return;
  }

  const data = {
    name,
    type: $('agent-edit-type').value,
    platform: $('agent-edit-platform').value || 'auto',
    icon: $('agent-edit-icon').value || '📦',
    role: $('agent-edit-role').value,
    description: $('agent-edit-description').value,
    skills: $('agent-edit-skills').value.split(',').map(s => s.trim()).filter(Boolean),
    color: $('agent-edit-color').value,
    priority: Number($('agent-edit-priority').value) || 5,
    maxConcurrent: Number($('agent-edit-max-concurrent').value) || 1,
    enabled: $('agent-edit-enabled').checked,
    config: gatherConfigFromFields(),
  };

  if (!isEdit) {
    data.id = agentId;
  }

  const btn = $('agent-edit-submit-btn');
  btn.disabled = true;
  btn.textContent = '保存中...';

  try {
    let result;
    if (isEdit) {
      result = await apiPut(`/api/agents/${agentId}`, data);
    } else {
      result = await apiPost('/api/agents', data);
    }

    if (result.success) {
      closeAgentEditModal();
      await loadAgentManagement();
      // Refresh agent selects
      const agentsResult = await apiGet('/api/agents');
      agents = (agentsResult.agents || []).map(a => ({
        ...a,
        status: a.status || 'offline',
        task: a.task || '暂无任务',
        uptime: a.uptime || Date.now(),
        profile: { skills: a.skills || [], strengths: [], stats: {} }
      }));
      populateSelects();
      showToast(isEdit ? 'Agent已更新' : 'Agent已添加');
    } else {
      alert('操作失败: ' + (result.error || '未知错误'));
    }
  } catch (e) {
    alert('操作失败: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '保存';
  }
}

async function deleteAgent(agentId) {
  if (!confirm(`确定要删除Agent "${agentId}" 吗？此操作不可恢复。`)) return;
  try {
    const res = await fetch(`/api/agents/${agentId}`, { method: 'DELETE' });
    const result = await res.json();
    if (result.success) {
      await loadAgentManagement();
      showToast('Agent已删除');
    } else {
      alert('删除失败: ' + (result.error || '未知错误'));
    }
  } catch (e) {
    alert('删除失败: ' + e.message);
  }
}

async function testAgentById(agentId) {
  try {
    const result = await apiPost(`/api/agents/${agentId}/test`, {});
    if (result.success) {
      showToast(`${agentId}: ${result.health?.message || '连接正常'}`);
    } else {
      showToast(`${agentId}: ${result.error || '连接失败'}`);
    }
  } catch (e) {
    showToast(`${agentId}: 测试失败 - ${e.message}`);
  }
}

// --- Custom Desktop Apps ---
let customApps = [];

function openAddAppModal() {
  document.getElementById('add-app-modal').classList.remove('hidden');
  document.getElementById('add-app-exe').value = '';
  document.getElementById('add-app-name').value = '';
  document.getElementById('add-app-args').value = '';
  document.getElementById('add-app-port').value = '';
  document.getElementById('add-app-autostart').checked = true;
  document.getElementById('add-app-agent-info').classList.add('hidden');
  document.getElementById('exe-identify-result').classList.add('hidden');
  document.getElementById('add-app-exe').focus();
}

function closeAddAppModal() {
  document.getElementById('add-app-modal').classList.add('hidden');
}

async function browseExePath() {
  document.getElementById('browse-exe-modal').classList.remove('hidden');
  runAutoScan();
}

function closeBrowseExeModal() {
  document.getElementById('browse-exe-modal').classList.add('hidden');
}

// --- Auto Scan State ---
let autoScanApps = [];
let autoScanSelectedPath = null;

// WSL路径转Windows路径显示
function wslToWinPath(p) {
  if (!p) return p;
  return p.replace(/^\/mnt\/([a-z])/, (_, d) => d.toUpperCase() + ':').replace(/\//g, '\\');
}

// Windows路径转WSL路径（用于后端API）
function winToWslPath(p) {
  if (!p) return p;
  // 如果已经是WSL路径格式，直接返回
  if (p.startsWith('/mnt/')) return p;
  // C:\path -> /mnt/c/path
  return p.replace(/^([A-Z]):\\?/i, (_, d) => '/mnt/' + d.toLowerCase() + '/').replace(/\\/g, '/');
}

// --- Auto Scan ---
async function runAutoScan() {
  const loadingEl = document.getElementById('auto-scan-loading');
  const listEl = document.getElementById('auto-scan-list');
  const emptyEl = document.getElementById('auto-scan-empty');
  const statsEl = document.getElementById('auto-scan-stats');
  const filterEl = document.getElementById('auto-scan-filter');

  // Reset state
  autoScanSelectedPath = null;
  document.getElementById('auto-scan-selected').textContent = '无';
  document.getElementById('auto-scan-confirm-btn').disabled = true;
  filterEl.value = '';

  loadingEl.classList.remove('hidden');
  listEl.classList.add('hidden');
  emptyEl.classList.add('hidden');
  statsEl.classList.add('hidden');

  try {
    const startTime = Date.now();
    const result = await apiGet('/api/desktop/auto-scan');
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

    loadingEl.classList.add('hidden');
    autoScanApps = result.apps || [];

    if (autoScanApps.length === 0) {
      emptyEl.classList.remove('hidden');
      return;
    }

    // Show stats
    statsEl.classList.remove('hidden');
    document.getElementById('auto-scan-count').textContent = autoScanApps.length;
    document.getElementById('auto-scan-time').textContent = `耗时 ${elapsed}s`;

    const knownCount = autoScanApps.filter(a => a.isKnownAgent).length;
    const knownCountEl = document.getElementById('auto-scan-known-count');
    if (knownCount > 0) {
      knownCountEl.classList.remove('hidden');
      document.getElementById('auto-scan-known-num').textContent = knownCount;
    } else {
      knownCountEl.classList.add('hidden');
    }

    renderAutoScanList(autoScanApps);
    listEl.classList.remove('hidden');
  } catch (e) {
    loadingEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    emptyEl.innerHTML = `<svg class="w-12 h-12 mx-auto mb-3 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg><p class="text-sm text-red-400">扫描失败: ${e.message}</p>`;
  }
}

function renderAutoScanList(apps) {
  const listEl = document.getElementById('auto-scan-list');
  const emptyEl = document.getElementById('auto-scan-empty');

  if (apps.length === 0) {
    listEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    return;
  }

  listEl.classList.remove('hidden');
  emptyEl.classList.add('hidden');

  let html = '';
  for (const app of apps) {
    const sizeMB = (app.size / 1024 / 1024).toFixed(1);
    const sizeKB = (app.size / 1024).toFixed(0);
    const sizeStr = app.size > 1024 * 1024 ? `${sizeMB} MB` : `${sizeKB} KB`;
    const winPath = wslToWinPath(app.path);
    const knownBadge = app.isKnownAgent
      ? `<span class="text-[10px] px-1.5 py-0.5 rounded font-semibold" style="background:${app.knownInfo.color}22;color:${app.knownInfo.color}">已知Agent</span>`
      : '';
    const borderColor = app.isKnownAgent ? `border-l-2` : '';
    const borderStyle = app.isKnownAgent ? `border-left-color:${app.knownInfo.color}` : '';

    html += `<div class="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-gray-700/50 cursor-pointer transition auto-scan-item ${borderColor}"
      style="${borderStyle}" onclick="selectAutoScanItem(this, '${app.path.replace(/'/g, "\\'")}')">
      <span class="text-xl flex-shrink-0">${app.icon}</span>
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2">
          <span class="text-sm font-medium text-gray-200 truncate">${app.name}</span>
          ${knownBadge}
          <span class="text-[10px] text-gray-500 bg-gray-700 px-1.5 py-0.5 rounded">${app.source}</span>
        </div>
        <div class="text-[11px] text-gray-500 truncate font-mono">${winPath}</div>
      </div>
      <span class="text-[11px] text-gray-500 flex-shrink-0">${sizeStr}</span>
    </div>`;
  }
  listEl.innerHTML = html;
}

function filterAutoScanResults() {
  const keyword = document.getElementById('auto-scan-filter').value.trim().toLowerCase();
  if (!keyword) {
    renderAutoScanList(autoScanApps);
    return;
  }
  const filtered = autoScanApps.filter(app =>
    app.name.toLowerCase().includes(keyword) ||
    app.fileName.toLowerCase().includes(keyword) ||
    app.path.toLowerCase().includes(keyword) ||
    app.source.toLowerCase().includes(keyword)
  );
  renderAutoScanList(filtered);
}

function selectAutoScanItem(el, exePath) {
  document.querySelectorAll('.auto-scan-item').forEach(item => item.classList.remove('bg-blue-600/30', 'ring-1', 'ring-blue-500'));
  el.classList.add('bg-blue-600/30', 'ring-1', 'ring-blue-500');
  autoScanSelectedPath = exePath;
  document.getElementById('auto-scan-selected').textContent = wslToWinPath(exePath);
  document.getElementById('auto-scan-confirm-btn').disabled = false;
}

async function confirmAutoScanSelection() {
  if (!autoScanSelectedPath) return;
  document.getElementById('add-app-exe').value = wslToWinPath(autoScanSelectedPath);
  document.getElementById('add-app-exe').dataset.wslPath = autoScanSelectedPath;
  closeBrowseExeModal();
  await onExePathChange();
}

// --- Manual Browse (inside collapsible section) ---
let manualBrowseCurrentPath = '/mnt/c';
let manualBrowseSelectedPath = null;

function updateManualBrowseUI() {
  const pathEl = document.getElementById('manual-browse-path');
  if (pathEl) pathEl.textContent = wslToWinPath(manualBrowseCurrentPath);
}

async function manualBrowseTo(targetPath) {
  manualBrowseCurrentPath = targetPath;
  manualBrowseSelectedPath = null;
  updateManualBrowseUI();

  const listEl = document.getElementById('manual-browse-list');
  const loadingEl = document.getElementById('manual-browse-loading');

  listEl.innerHTML = '';
  loadingEl.classList.remove('hidden');

  try {
    const recursive = document.getElementById('manual-browse-recursive')?.checked || false;
    const result = await apiGet(`/api/desktop/browse?path=${encodeURIComponent(targetPath)}&recursive=${recursive}`);
    loadingEl.classList.add('hidden');

    if (result.entries.length === 0) {
      listEl.innerHTML = '<div class="text-center py-4 text-gray-500">此目录下没有找到文件或子目录</div>';
      return;
    }

    let html = '';
    for (const entry of result.entries) {
      if (entry.type === 'dir') {
        html += `<div class="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-800 cursor-pointer transition group" onclick="manualBrowseTo('${entry.path.replace(/'/g, "\\'")}')">
          <svg class="w-3.5 h-3.5 text-yellow-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>
          <span class="text-xs text-gray-300 truncate">${entry.name}</span>
        </div>`;
      } else {
        const sizeKB = (entry.size / 1024).toFixed(0);
        html += `<div class="flex items-center gap-2 px-2 py-1.5 hover:bg-blue-900/30 cursor-pointer transition manual-browse-item" onclick="selectManualBrowseItem(this, '${entry.path.replace(/'/g, "\\'")}')">
          <svg class="w-3.5 h-3.5 text-green-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          <span class="text-xs text-gray-200 truncate">${entry.name}</span>
          <span class="text-[10px] text-gray-500 ml-auto">${sizeKB} KB</span>
        </div>`;
      }
    }
    listEl.innerHTML = html;
  } catch (e) {
    loadingEl.classList.add('hidden');
    listEl.innerHTML = `<div class="text-center py-4 text-red-400 text-xs">加载失败: ${e.message}</div>`;
  }
}

function manualBrowseRefresh() {
  manualBrowseTo(manualBrowseCurrentPath);
}

function manualBrowseGoBack() {
  const parts = manualBrowseCurrentPath.split('/').filter(Boolean);
  if (parts.length > 1) {
    parts.pop();
    manualBrowseTo('/' + parts.join('/'));
  }
}

function selectManualBrowseItem(el, exePath) {
  document.querySelectorAll('.manual-browse-item').forEach(item => item.classList.remove('bg-blue-600/30'));
  el.classList.add('bg-blue-600/30');
  manualBrowseSelectedPath = exePath;
  // Also set the auto-scan selected for the confirm button
  autoScanSelectedPath = exePath;
  document.getElementById('auto-scan-selected').textContent = wslToWinPath(exePath);
  document.getElementById('auto-scan-confirm-btn').disabled = false;
}

let identifyTimer = null;
async function onExePathChange() {
  const exePathInput = document.getElementById('add-app-exe').value.trim();
  const resultDiv = document.getElementById('exe-identify-result');
  const agentInfo = document.getElementById('add-app-agent-info');
  
  if (!exePathInput) {
    resultDiv.classList.add('hidden');
    agentInfo.classList.add('hidden');
    return;
  }

  // 转换为WSL路径用于API调用
  const exePath = winToWslPath(exePathInput);

  // Debounce
  clearTimeout(identifyTimer);
  identifyTimer = setTimeout(async () => {
    try {
      const result = await apiPost('/api/custom-apps/identify', { exePath });
      
      if (result.isKnown) {
        // Show identification success
        resultDiv.classList.remove('hidden');
        resultDiv.innerHTML = '<span class="text-green-400 text-xs">✓ 已识别为已知Agent类型</span>';
        
        // Auto-fill fields
        const s = result.suggestion;
        if (!document.getElementById('add-app-name').value) {
          document.getElementById('add-app-name').value = s.name;
        }
        if (s.defaultPort && !document.getElementById('add-app-port').value) {
          document.getElementById('add-app-port').value = s.defaultPort;
        }
        
        // Show agent info
        agentInfo.classList.remove('hidden');
        document.getElementById('add-app-agent-icon').textContent = s.icon;
        document.getElementById('add-app-agent-name').textContent = s.name;
        document.getElementById('add-app-agent-role').textContent = s.role;
      } else {
        resultDiv.classList.remove('hidden');
        resultDiv.innerHTML = '<span class="text-yellow-400 text-xs">⚠ 未识别的exe，将作为自定义应用添加</span>';
        agentInfo.classList.add('hidden');
        
        // Auto-fill name from filename
        if (!document.getElementById('add-app-name').value) {
          document.getElementById('add-app-name').value = result.suggestion.name;
        }
      }
    } catch (e) {
      console.error('识别exe失败:', e);
    }
  }, 300);
}

async function submitAddApp() {
  const exePathInput = document.getElementById('add-app-exe').value.trim();
  const name = document.getElementById('add-app-name').value.trim();
  const args = document.getElementById('add-app-args').value.trim();
  const apiPort = document.getElementById('add-app-port').value;
  const autoStart = document.getElementById('add-app-autostart').checked;
  
  if (!exePathInput) {
    alert('请输入exe文件路径');
    return;
  }
  
  // 转换为WSL路径用于后端存储
  const exePath = winToWslPath(exePathInput);
  
  const btn = document.getElementById('add-app-submit-btn');
  btn.disabled = true;
  btn.textContent = '添加中...';
  
  try {
    const result = await apiPost('/api/custom-apps', {
      exePath,
      name: name || undefined,
      args: args || undefined,
      apiPort: apiPort ? parseInt(apiPort) : undefined,
      autoStart,
    });
    
    if (result.success) {
      closeAddAppModal();
      await loadCustomApps();
      showToast('应用添加成功: ' + result.app.name);
    } else {
      alert('添加失败: ' + (result.error || '未知错误'));
    }
  } catch (e) {
    alert('添加失败: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '添加应用';
  }
}

async function loadCustomApps() {
  try {
    const result = await apiGet('/api/custom-apps');
    customApps = result.apps || [];
    renderCustomApps();
  } catch (e) {
    console.error('加载自定义应用失败:', e);
  }
}

function renderCustomApps() {
  const list = document.getElementById('custom-apps-list');
  const empty = document.getElementById('custom-apps-empty');
  
  if (customApps.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  
  empty.classList.add('hidden');
  list.innerHTML = customApps.map(app => {
    const portInfo = app.apiPort ? '<div class="text-xs text-gray-500">\u7aef\u53e3: ' + app.apiPort + '</div>' : '';
    const badge = app.isKnownAgent
      ? '<span class="text-xs bg-blue-600/20 text-blue-400 px-1.5 py-0.5 rounded">\u5df2\u77e5Agent</span>'
      : '<span class="text-xs bg-gray-600/40 text-gray-400 px-1.5 py-0.5 rounded">\u81ea\u5b9a\u4e49</span>';
    return '<div class="bg-gray-750 rounded-lg p-3 border border-gray-700 flex items-center gap-3">' +
      '<span class="text-xl">' + (app.icon || '\ud83d\udce6') + '</span>' +
      '<div class="flex-1 min-w-0">' +
        '<div class="flex items-center gap-2">' +
          '<span class="text-sm font-medium text-gray-200">' + escapeHtml(app.name) + '</span>' +
          badge +
        '</div>' +
        '<div class="text-xs text-gray-500 truncate" title="' + escapeHtml(wslToWinPath(app.exePath)) + '">' + escapeHtml(wslToWinPath(app.exePath)) + '</div>' +
        portInfo +
      '</div>' +
      '<div class="flex items-center gap-1">' +
        '<button onclick="launchCustomApp(\'' + app.id + '\')" class="text-xs bg-green-600/20 hover:bg-green-600/40 text-green-400 px-2 py-1 rounded transition" title="\u542f\u52a8">\u25b6</button>' +
        '<button onclick="removeCustomApp(\'' + app.id + '\')" class="text-xs bg-red-600/20 hover:bg-red-600/40 text-red-400 px-2 py-1 rounded transition" title="\u5220\u9664">\u2715</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

async function launchCustomApp(appId) {
  try {
    const result = await apiPost('/api/desktop/launch', { appId });
    if (result.success) {
      showToast('应用已启动');
    } else {
      alert('启动失败');
    }
  } catch (e) {
    alert('启动失败: ' + e.message);
  }
}

async function removeCustomApp(appId) {
  if (!confirm('确定要删除此应用吗？')) return;
  
  try {
    const res = await fetch('/api/custom-apps/' + appId, { method: 'DELETE' });
    if (res.ok) {
      await loadCustomApps();
      showToast('应用已删除');
    } else {
      alert('删除失败');
    }
  } catch (e) {
    alert('删除失败: ' + e.message);
  }
}

// escapeHtml 已在文件顶部统一定义（P0 修复：去除重复定义）

function showToast(msg, type = 'success') {
  const colors = {
    success: 'bg-green-600',
    error: 'bg-red-600',
    warning: 'bg-yellow-600',
    info: 'bg-blue-600',
  };
  const icons = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: 'ℹ️',
  };
  const toast = document.createElement('div');
  toast.className = `fixed bottom-4 right-4 ${colors[type] || colors.success} text-white px-4 py-2 rounded-lg shadow-lg z-[60] text-sm fade-in`;
  toast.textContent = (icons[type] || '') + ' ' + msg;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// Load custom apps and projects on page load
document.addEventListener('DOMContentLoaded', () => {
  loadCustomApps();
  loadProjects();
});

// testAgentHealth 已移除：与 testAgentById 功能重复

// --- Auto Mode ---
let autoModeActive = false;

function toggleAutoMode() {
  // 关闭下拉菜单
  const menu = document.getElementById('task-mode-menu');
  if (menu) menu.classList.add('hidden');

  if (autoModeActive) {
    stopAutoMode();
  } else {
    startAutoMode();
  }
}

function startAutoMode() {
  const task = prompt('输入初始任务（或留空使用默认）:', '');
  if (task === null) return; // 用户取消

  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({
    type: 'auto_mode_start',
    task: task || '开始自主讨论和优化系统'
  }));

  autoModeActive = true;
  updateAutoModeUI(true);
}

function stopAutoMode() {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'auto_mode_stop' }));
  autoModeActive = false;
  updateAutoModeUI(false);
}

function updateAutoModeUI(active) {
  const btn = document.getElementById('autoModeBtn');
  const status = document.getElementById('autoModeStatus');

  if (active) {
    if (btn) btn.classList.add('active');
    if (status) status.style.display = 'flex';
    showToast('🤖 自主循环已启动');
  } else {
    if (btn) btn.classList.remove('active');
    if (status) status.style.display = 'none';
    showToast('🤖 自主循环已停止');
  }
}

// ============================================================
// Task Engine - 去中心化任务协作
// ============================================================
let teTasks = [];       // Task engine tasks
let activeHelpRequests = []; // Active help requests
let currentTaskMode = 'standard'; // Default mode: standard/plan/auto

// 任务模式下拉菜单
function toggleTaskModeMenu() {
  const menu = document.getElementById('task-mode-menu');
  menu.classList.toggle('hidden');

  // 点击外部关闭
  const closeHandler = (e) => {
    if (!document.getElementById('task-mode-dropdown').contains(e.target)) {
      menu.classList.add('hidden');
      document.removeEventListener('click', closeHandler);
    }
  };
  setTimeout(() => document.addEventListener('click', closeHandler), 0);
}

// 设置任务模式
function setTaskMode(mode) {
  currentTaskMode = mode;
  const menu = document.getElementById('task-mode-menu');
  if (menu) menu.classList.add('hidden');

  const labels = {
    standard: '💬 标准',
    plan: '📋 计划',
    auto: '⚡ 全自动'
  };

  const labelEl = document.getElementById('task-mode-label');
  if (labelEl) labelEl.textContent = labels[mode] || '💬 标准';

  const input = $('msg-input');
  const placeholders = {
    standard: '输入消息或任务... (Enter 发送, !前缀=直接执行)',
    plan: '📋 计划模式：只讨论分析，不会实际执行操作...',
    auto: '⚡ 全自动：Agent自主执行，遇到选择会协作讨论...'
  };
  if (input) input.placeholder = placeholders[mode] || placeholders.standard;

  // 更新提示
  const hint = document.getElementById('input-mode-hint');
  if (hint) {
    const hints = {
      standard: '💬 智能分类意图',
      plan: '📋 只讨论不执行',
      auto: '⚡ 自主执行+协作'
    };
    hint.textContent = hints[mode] || '';
  }

  showToast(`已切换到${labels[mode] || '标准'}模式`);
}

// 接手求助
function offerHelp(helpId) {
  if (!ws || ws.readyState !== 1) return;

  // 让用户选择以哪个agent身份接手
  const agentOpts = agents.filter(a => a.id !== 'hermes' && a.enabled !== false);
  const agentNames = agentOpts.map(a => a.name).join(', ');

  // 默认用第一个可用agent
  const agentId = agentOpts.length > 0 ? agentOpts[0].id : 'claude';

  ws.send(JSON.stringify({
    type: 'offer_help',
    helpId: helpId,
    agentId: agentId,
    solution: '我来尝试解决这个问题'
  }));

  showToast(`${agentId} 正在接手问题...`);
}

// 用户审核任务结果
function userReview(taskId, action) {
  if (!ws || ws.readyState !== 1) return;
  let feedback = '';
  if (action === 'reject') {
    feedback = prompt('请输入打回原因（可选）:', '') || '';
  }
  ws.send(JSON.stringify({
    type: 'user_review',
    taskId,
    action,
    feedback
  }));
  showToast(action === 'approve' ? '✅ 任务已确认完成' : '🔁 任务已打回重做');
}

// 更新任务引擎中的任务
function updateTETask(task) {
  const idx = teTasks.findIndex(t => t.id === task.id);
  if (idx >= 0) {
    teTasks[idx] = { ...teTasks[idx], ...task };
  } else {
    teTasks.push(task);
  }
}

// 更新子任务状态
function updateTESubtask(taskId, subtask) {
  const task = teTasks.find(t => t.id === taskId);
  if (!task || !task.subtasks) return;
  const idx = task.subtasks.findIndex(st => st.id === subtask.id);
  if (idx >= 0) {
    task.subtasks[idx] = { ...task.subtasks[idx], ...subtask };
  }
}

// 渲染任务引擎任务列表（在tasks tab中）
function renderTETasks() {
  const container = $('task-list');
  if (!container) return;

  // 在现有任务列表前插入任务引擎的任务
  let teHtml = '';
  if (teTasks.length > 0) {
    teHtml = teTasks.map(t => {
      const statusIcon = {
        created: '🆕', decomposing: '⏳', assigned: '📋', evaluating: '🔍',
        plan_submitted: '📝', plan_approved: '✅', executing: '⚡',
        result_submitted: '📤', verifying: '🔍', completed: '✅',
        failed: '❌', optimizing: '🔄', awaiting_review: '👀',
        planning: '📋', plan_ready: '📋', discussing: '💬', ready: '📋',
        deadlock: '🔒', partial: '⚠️'
      }[t.status] || '📋';
      const statusLabel = {
        created: '已创建', decomposing: 'Hermes拆解中', assigned: '已分派', evaluating: '专家评估中',
        plan_submitted: '方案已提交', plan_approved: '方案已批准', executing: '执行中',
        result_submitted: '结果已提交', verifying: 'Hermes验证中', completed: '已完成',
        failed: '失败', optimizing: 'Auto优化中', awaiting_review: '等待审核',
        planning: '制定计划中', plan_ready: '计划就绪', discussing: '讨论中', ready: '就绪',
        deadlock: '死锁', partial: '部分完成'
      }[t.status] || t.status;

      const subtasksHtml = (t.subtasks || []).map(st => {
        const stColor = {
          pending: 'bg-gray-500', plan_submitted: 'bg-cyan-500', plan_approved: 'bg-green-500',
          executing: 'bg-yellow-500 animate-pulse', result_submitted: 'bg-blue-500',
          completed: 'bg-green-500', failed: 'bg-red-500', rejected: 'bg-orange-500'
        }[st.status] || 'bg-gray-500';
        const stLabel = {
          pending: '等待', plan_submitted: '方案已提交', plan_approved: '已批准',
          executing: '执行中', result_submitted: '结果已提交',
          completed: '完成', failed: '失败', rejected: '已拒绝'
        }[st.status] || st.status;
        return `<div class="te-subtask">
          <span class="te-subtask-status ${stColor}"></span>
          <span class="text-gray-400">[${escapeHtml(st.agent)}]</span>
          <span class="text-gray-300 flex-1 truncate">${escapeHtml(st.desc || '')}</span>
          <span class="text-[10px] text-gray-500">${stLabel}</span>
        </div>`;
      }).join('');

      const safeTId = escapeAttr(t.id || '');
      return `<div class="te-task-card">
        <div class="flex items-start justify-between mb-2 gap-2">
          <span class="text-[13px] font-bold text-white">${statusIcon} ${escapeHtml(t.original || '')}</span>
          <span class="status-pill shrink-0 ${t.status === 'completed' ? 'done' : t.status === 'executing' || t.status === 'evaluating' || t.status === 'verifying' ? 'running' : t.status === 'failed' ? 'failed' : 'pending'}">${statusLabel}</span>
        </div>
        ${t.mode ? `<div class="text-[10px] text-gray-500 mb-1">模式: ${t.mode === 'normal' ? '🧠 智能' : '⚡ Auto'}${t.autoRound > 0 ? ` · 第${t.autoRound}轮优化` : ''}</div>` : ''}
        ${t.analysis ? `<div class="mt-1 text-xs text-cyan-400/80">${escapeHtml(t.analysis)}</div>` : ''}
        ${t.history && t.history.length > 1 ? `<div class="mt-2 text-[10px] text-gray-500 flex flex-wrap gap-1">${t.history.map(h => `<span class="bg-gray-800 px-1.5 py-0.5 rounded">${escapeHtml(h.state)}</span>`).join('→')}</div>` : ''}
        ${subtasksHtml ? `<div class="mt-2 space-y-1">${subtasksHtml}</div>` : ''}
        ${t.status === 'awaiting_review' ? `<div class="mt-2 flex gap-2"><button onclick="userReview('${safeTId}','approve')" class="bg-green-600 hover:bg-green-500 text-white text-xs px-3 py-1 rounded transition">✅ 确认完成</button><button onclick="userReview('${safeTId}','reject')" class="bg-orange-600 hover:bg-orange-500 text-white text-xs px-3 py-1 rounded transition">🔁 打回重做</button></div>` : ''}
        ${t.summary ? `<div class="mt-2 text-xs text-gray-400 bg-gray-800 rounded p-2">${escapeHtml(t.summary)}</div>` : ''}
      </div>`;
    }).join('');
  }

  // Prepend task engine tasks before existing tasks
  const existingHtml = container.innerHTML;
  if (teHtml) {
    // Check if the placeholder "no tasks" message is there
    if (existingHtml.includes('暂无任务') || existingHtml.includes('text-center py-10')) {
      container.innerHTML = teHtml;
    } else {
      // Only prepend if we haven't already added TE tasks
      const teSection = container.querySelector('.te-task-card');
      if (!teSection && teTasks.length > 0) {
        container.innerHTML = teHtml + existingHtml;
      } else {
        // Re-render the TE tasks section
        const teCards = container.querySelectorAll('.te-task-card');
        teCards.forEach(c => c.remove());
        container.innerHTML = teHtml + container.innerHTML;
      }
    }
  }
}

// 渲染求助请求（在tasks tab中显示）
function renderHelpRequests() {
  // 求助请求会在聊天消息中显示，这里可以在tasks tab中显示摘要
  // 简化实现：只在控制台记录
  console.log('[TaskEngine] Active help requests:', activeHelpRequests.length);
}

// Init
connect();
