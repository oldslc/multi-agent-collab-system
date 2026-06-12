/**
 * SkillLoader - 技能加载器
 *
 * 扫描技能目录，加载所有 SKILL.md，
 * 按关键词匹配将相关 skill 注入到 agent prompt 中。
 *
 * 优先级：本地 skills/ > Hermes 目录（如果存在）
 * 支持递归扫描多层级目录结构
 */
const fs = require('fs');
const path = require('path');

// 确定应用根目录：Electron 环境用 exe 同级目录（技能目录跟随应用）
function getAppRoot() {
  if (process.resourcesPath && __dirname.includes('app.asar')) {
    return path.dirname(process.execPath);
  }
  return path.join(__dirname, '..');
}

// 技能目录：优先本地，其次 Hermes（可通过 config.json 覆盖）
const LOCAL_SKILLS_DIR = path.join(getAppRoot(), 'skills');
const HERMES_SKILLS_DIR = '/mnt/d/hermes/Hermes Agent CN Desktop/.hermes/skills';

class SkillLoader {
  constructor() {
    this.skills = new Map();
    this.loaded = false;
  }

  load() {
    if (this.loaded) return;
    let count = 0;

    // 读取配置中的技能目录
    let dirs = [LOCAL_SKILLS_DIR, HERMES_SKILLS_DIR];
    try {
      const config = require('./config');
      const configDirs = config.get('skills.dirs');
      if (configDirs && Array.isArray(configDirs)) {
        // 将相对路径转为绝对路径
        dirs = configDirs.map(d => path.isAbsolute(d) ? d : path.join(__dirname, '..', d));
      }
    } catch (e) {}

    // 去重并过滤不存在的目录
    const uniqueDirs = [...new Set(dirs)];
    for (const dir of uniqueDirs) {
      if (!fs.existsSync(dir)) continue;
      count += this._scanDir(dir, dir);
    }

    this.loaded = true;
    console.log(`[SkillLoader] 加载 ${count} 个 skill`);
  }

  // 递归扫描目录，查找所有 SKILL.md
  _scanDir(baseDir, currentDir) {
    let count = 0;
    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          // 递归扫描子目录
          count += this._scanDir(baseDir, fullPath);
        } else if (entry.name === 'SKILL.md') {
          try {
            const raw = fs.readFileSync(fullPath, 'utf8');
            const skill = this._parse(raw, path.basename(currentDir));
            // 补充 DESCRIPTION.md（同级目录）
            const descFile = path.join(currentDir, 'DESCRIPTION.md');
            if (!skill.description && fs.existsSync(descFile)) {
              skill.description = fs.readFileSync(descFile, 'utf8').trim().substring(0, 200);
            }
            skill.source = baseDir === LOCAL_SKILLS_DIR ? 'local' : 'hermes';
            skill.path = path.relative(baseDir, currentDir);
            // slug 去重：如果已存在，加路径前缀
            if (this.skills.has(skill.slug)) {
              skill.slug = skill.path.replace(/[\/\\]/g, '-');
            }
            this.skills.set(skill.slug, skill);
            count++;
          } catch (e) {}
        }
      }
    } catch (e) {}
    return count;
  }

  _parse(raw, fallback) {
    const s = { slug: fallback, name: fallback, description: '', category: '', keywords: [], content: '' };
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (m) {
      const fm = m[1]; s.content = m[2].trim();
      const g = (k) => { const r = fm.match(new RegExp(`^${k}:\\s*["']?([^"'\n]+)["']?`, 'm')); return r ? r[1].trim() : ''; };
      s.name = g('name') || fallback; s.slug = s.name;
      s.description = g('description'); s.category = g('category');
    } else { s.content = raw.trim(); }
    // 提取关键词
    const heads = (s.content.match(/^#+\s+(.+)$/gm) || []).map(h => h.replace(/^#+\s+/, '').toLowerCase());
    s.keywords = [...heads, s.name.toLowerCase(), s.category.toLowerCase()];
    if (s.description) s.keywords.push(...s.description.toLowerCase().split(/[\s,，.。;；:：]+/).filter(w => w.length >= 3));
    return s;
  }

  matchSkills(text, max = 3) {
    if (!this.loaded) this.load();
    if (!this.skills.size) return [];
    const lower = text.toLowerCase();
    const scored = [];
    for (const [slug, skill] of this.skills) {
      let score = 0;
      if (lower.includes(slug)) score += 10;
      for (const kw of skill.keywords) { if (kw.length >= 2 && lower.includes(kw)) score++; }
      if (skill.category && lower.includes(skill.category.toLowerCase())) score += 3;
      if (score > 0) scored.push({ skill, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, max).map(s => s.skill);
  }

  getSkillPrompt(text) {
    const matched = this.matchSkills(text);
    if (!matched.length) return '';
    const sections = matched.map(s => {
      const c = s.content.length > 1500 ? s.content.substring(0, 1500) + '\n...' : s.content;
      return `### 📚 ${s.name}\n${c}`;
    });
    return `\n\n---\n## 共享 Skill 参考\n${sections.join('\n\n')}\n---\n`;
  }

  listAll() {
    if (!this.loaded) this.load();
    return Array.from(this.skills.values()).map(s => ({
      slug: s.slug, name: s.name, description: s.description, category: s.category, keywords: s.keywords || [], source: s.source || 'local'
    }));
  }

  getSkill(slug) {
    if (!this.loaded) this.load();
    return this.skills.get(slug) || null;
  }
}

module.exports = new SkillLoader();
