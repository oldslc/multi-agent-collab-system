const { spawn, execSync } = require('child_process');
const BaseAdapter = require('./base-adapter');
const { detectPlatform, spawnPlatformCommand, execPlatformCommand } = require('./platform-utils');

class ClaudeAdapter extends BaseAdapter {
  constructor(config) {
    super({ ...config, name: config.name || 'claude' });
    this.platform = config.platform || 'auto';
  }

  detectPlatform() {
    return detectPlatform('claude', this.config);
  }

  /**
   * Build context injection for the prompt.
   * When workdir is specified, prepend project context info.
   */
  buildContextPrompt(prompt, options = {}) {
    const parts = [];
    const workdir = options.workdir;

    if (workdir) {
      parts.push(`[系统上下文] 你的工作目录是: ${workdir}`);
      parts.push(`你正在该目录下执行任务。你可以读写该目录下的文件，运行脚本等。`);
      parts.push('');
    }

    if (options.taskMode) {
      parts.push(`[任务模式] 这是一个多步骤任务，请自主规划并执行以下任务，必要时创建/修改文件、运行命令。完成后总结结果。`);
      parts.push('');
    }

    parts.push(prompt);
    return parts.join('\n');
  }

  async send(prompt, options = {}) {
    const platform = this.getResolvedPlatform();
    const start = Date.now();

    // Build context-enriched prompt
    const enrichedPrompt = this.buildContextPrompt(prompt, options);

    // ⚠️ 关键修复：用stdin传prompt（-p -），不用命令行参数（Windows有~8191字符限制会截断）
    const args = [
      '-p', '-',  // 从stdin读取prompt
      '--output-format', 'json',
      '--max-turns', String(options.maxTurns || 15)  // task模式需要更多轮次
    ];

    if (options.model) {
      args.push('--model', options.model);
    }

    // 🆕 支持 --allowedTools：让Claude能读写文件、执行bash
    if (options.allowedTools) {
      // allowedTools可以是数组或逗号分隔字符串
      const tools = Array.isArray(options.allowedTools)
        ? options.allowedTools
        : options.allowedTools.split(',').map(t => t.trim());
      args.push('--allowedTools', ...tools);
    }

    // 🆕 支持 --dangerously-skip-permissions：跳过所有权限检查
    if (options.skipPermissions) {
      args.push('--dangerously-skip-permissions');
    }

    // 🆕 支持 --add-dir：允许访问额外目录
    if (options.addDirs) {
      const dirs = Array.isArray(options.addDirs) ? options.addDirs : [options.addDirs];
      args.push('--add-dir', ...dirs);
    }

    // 🆕 支持 --append-system-prompt：注入额外系统提示
    if (options.systemPrompt) {
      args.push('--append-system-prompt', options.systemPrompt);
    }

    return new Promise((resolve, reject) => {
      let proc;

      if (platform === 'windows') {
        // Windows平台：用cmd.exe /c直接调用（powershell不正确转发stdin）
        const cmd = ['claude', ...args].map(a => {
          const s = String(a);
          return s.includes(' ') ? `\"${s}\"` : s;
        }).join(' ');
        proc = spawn('cmd.exe', ['/c', cmd], {
          cwd: options.workdir || process.env.HOME,
          timeout: options.timeout || 180000,
          env: options.env || process.env,
          shell: false,
        });
      } else {
        // WSL/native平台：直接spawn
        proc = spawn('claude', args, {
          cwd: options.workdir || process.env.HOME,
          timeout: options.timeout || 180000,
          env: options.env || process.env,
        });
      }

      // 通过stdin传递prompt（避免命令行长度限制）
      proc.stdin.write(enrichedPrompt);
      proc.stdin.end();

      let stdout = '';
      let stderr = '';
      let settled = false;

      // 显式超时kill（spawn的timeout不可靠）
      const timeoutMs = options.timeout || 180000;
      const killTimer = setTimeout(() => {
        if (!settled) {
          try { proc.kill('SIGTERM'); } catch {}
          setTimeout(() => {
            if (!settled) {
              try { proc.kill('SIGKILL'); } catch {}
              settled = true;
              reject(new Error('Claude CLI timeout after ' + (timeoutMs/1000) + 's'));
            }
          }, 3000);
        }
      }, timeoutMs);

      proc.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        stdout += text;
        this.emit('stream', { agent: 'claude', text });
      });

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      proc.on('close', (code) => {
        clearTimeout(killTimer);
        if (settled) return;
        settled = true;

        // null = killed by signal (timeout)
        if (code === null) {
          reject(new Error('Claude CLI timeout'));
          return;
        }

        // code 0 = success, code 1 = max turns (still has useful output)
        if (code === 0 || code === 1) {
          try {
            const result = JSON.parse(stdout);
            const isMaxTurns = result.subtype === 'error_max_turns';
            resolve({
              success: !isMaxTurns,
              output: result.result || result.output || stdout,
              usage: result.usage || {},
              duration: Date.now() - start,
              platform,
              maxTurnsReached: isMaxTurns,
            });
          } catch (e) {
            if (code === 0) {
              resolve({
                success: true,
                output: stdout,
                usage: {},
                duration: Date.now() - start,
                platform,
              });
            } else {
              reject(new Error(`Claude退出码 ${code}: ${stderr || stdout}`));
            }
          }
        } else {
          reject(new Error(`Claude退出码 ${code}: ${stderr}`));
        }
      });

      proc.on('error', (err) => {
        clearTimeout(killTimer);
        if (settled) return;
        settled = true;
        reject(new Error(`Claude启动失败 (${platform}): ${err.message}`));
      });
    });
  }

  async healthCheck() {
    const platform = this.getResolvedPlatform();
    try {
      const cmd = platform === 'windows' ? 'powershell.exe -Command "claude --version"' : 'claude --version';
      execSync(cmd, { timeout: 5000, stdio: 'pipe' });
      return { status: 'online', message: `Claude CLI 可用 (${platform})`, platform };
    } catch (e) {
      return { status: 'offline', message: e.message, platform };
    }
  }
}

module.exports = ClaudeAdapter;
