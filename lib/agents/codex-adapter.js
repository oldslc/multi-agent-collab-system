const { spawn, execSync } = require('child_process');
const BaseAdapter = require('./base-adapter');
const { detectPlatform, spawnPlatformCommand, execPlatformCommand, wslToWindows } = require('./platform-utils');

class CodexAdapter extends BaseAdapter {
  constructor(config) {
    super({ ...config, name: config.name || 'codex' });
    this.platform = config.platform || 'auto';
  }

  detectPlatform() {
    return detectPlatform(this.config.command || 'codex', this.config);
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

    // Codex CLI exec mode args
    // 用 stdin 传 prompt（-），避免命令行长度限制
    const args = [
      'exec',
      '-',
      '--skip-git-repo-check',
    ];

    if (options.model) {
      args.push('--model', options.model);
    }

    // 默认使用 --full-auto 跳过交互确认（除非显式指定其他模式）
    if (options.approvalMode && options.approvalMode !== 'full-auto') {
      args.push('--approval-mode', options.approvalMode);
    } else if (options.fullAuto !== false) {
      args.push('--full-auto');
    }

    return new Promise((resolve, reject) => {
      const proc = spawnPlatformCommand('codex', args, {
        platform,
        cwd: options.workdir || process.env.HOME,
        timeout: options.timeout || 300000,
        env: options.env || process.env,
      });

      // 通过stdin传递prompt（避免命令行长度限制）
      proc.stdin.write(enrichedPrompt);
      proc.stdin.end();

      let stdout = '';
      let stderr = '';
      let settled = false;

      // 显式超时kill（spawn的timeout不可靠）
      const timeoutMs = options.timeout || 300000;
      const killTimer = setTimeout(() => {
        if (!settled) {
          try { proc.kill('SIGTERM'); } catch {}
          setTimeout(() => {
            if (!settled) {
              try { proc.kill('SIGKILL'); } catch {}
              settled = true;
              reject(new Error('Codex CLI timeout after ' + (timeoutMs / 1000) + 's'));
            }
          }, 3000);
        }
      }, timeoutMs);

      proc.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        stdout += text;
        this.emit('stream', { agent: 'codex', text });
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
          reject(new Error('Codex CLI timeout'));
          return;
        }

        // code 0 = success
        if (code === 0) {
          // 尝试解析JSON输出（codex exec --quiet 可能输出纯文本）
          let output = stdout.trim();
          try {
            const result = JSON.parse(output);
            resolve({
              success: true,
              output: result.result || result.output || output,
              usage: result.usage || this.parseUsage(output),
              duration: Date.now() - start,
              platform,
            });
          } catch {
            // 纯文本输出，直接返回
            resolve({
              success: true,
              output: output,
              usage: this.parseUsage(output),
              duration: Date.now() - start,
              platform,
            });
          }
        } else {
          reject(new Error(`Codex退出码 ${code}: ${stderr || stdout}`));
        }
      });

      proc.on('error', (err) => {
        clearTimeout(killTimer);
        if (settled) return;
        settled = true;
        reject(new Error(`Codex启动失败 (${platform}): ${err.message}`));
      });
    });
  }

  async healthCheck() {
    const platform = this.getResolvedPlatform();
    try {
      let output;
      if (platform === 'windows') {
        output = execSync('cmd.exe /c codex --version', {
          timeout: 10000,
          encoding: 'utf8',
          stdio: 'pipe',
        });
      } else {
        output = execSync('codex --version', {
          timeout: 10000,
          encoding: 'utf8',
          stdio: 'pipe',
        });
      }
      return {
        status: 'online',
        message: `Codex CLI 可用 (${platform}): ${output.trim()}`,
        platform,
      };
    } catch (e) {
      return {
        status: 'offline',
        message: `Codex CLI 不可用 (${platform}): ${e.message}`,
        platform,
      };
    }
  }

  parseUsage(output) {
    return {
      input_tokens: Math.floor(output.length * 0.3),
      output_tokens: Math.floor(output.length * 0.15),
    };
  }
}

module.exports = CodexAdapter;
