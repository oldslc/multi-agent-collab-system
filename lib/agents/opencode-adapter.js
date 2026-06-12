const { spawn, execSync } = require('child_process');
const BaseAdapter = require('./base-adapter');
const { detectPlatform, spawnPlatformCommand, execPlatformCommand } = require('./platform-utils');

class OpenCodeAdapter extends BaseAdapter {
  constructor(config) {
    super({ ...config, name: config.name || 'opencode' });
    this.platform = config.platform || 'auto';
  }

  detectPlatform() {
    return detectPlatform(this.config.command || 'opencode', this.config);
  }

  /**
   * Build context injection for the prompt.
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
    const enrichedPrompt = this.buildContextPrompt(prompt, options);
    const fs = require('fs');
    const start = Date.now();

    // 对于长prompt（>500字符），用临时文件 + --file 方式传递，避免命令行长度限制
    const useTempFile = enrichedPrompt.length > 500;
    let tmpFile = null;

    const args = ['run'];
    if (options.workdir) {
      args.push(options.workdir);
    }

    if (options.model) {
      args.push('--model', options.model);
    }

    if (options.agent) {
      args.push('--agent', options.agent);
    }

    if (options.attachFiles) {
      const files = Array.isArray(options.attachFiles) ? options.attachFiles : [options.attachFiles];
      for (const f of files) {
        args.push('--file', f);
      }
    }

    if (useTempFile) {
      // 长prompt：写入临时文件，用 --file 附加
      tmpFile = `/tmp/opencode_prompt_${Date.now()}.txt`;
      fs.writeFileSync(tmpFile, enrichedPrompt, 'utf8');
      args.push('--file', tmpFile);
      args.push('请查看附件中的任务指令并执行。');
      console.log(`[OpenCode] 长prompt(${enrichedPrompt.length}字符)使用临时文件: ${tmpFile}`);
    } else {
      // 短prompt：直接作为消息参数
      args.push(enrichedPrompt);
    }

    return new Promise((resolve, reject) => {
      const proc = spawnPlatformCommand('opencode', args, {
        platform,
        cwd: options.workdir || process.env.HOME,
        timeout: options.timeout || this.timeout,
        env: options.env || process.env,
      });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        stdout += text;
        this.emit('stream', { agent: 'opencode', text });
      });

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      proc.on('close', (code) => {
        // 清理临时文件
        if (tmpFile) {
          try { fs.unlinkSync(tmpFile); } catch {}
        }

        if (code === 0) {
          resolve({
            success: true,
            output: stdout,
            usage: this.parseUsage(stdout),
            duration: Date.now() - start,
            platform,
          });
        } else {
          reject(new Error(`OpenCode退出码 ${code}: ${stderr}`));
        }
      });

      proc.on('error', (err) => {
        if (tmpFile) {
          try { fs.unlinkSync(tmpFile); } catch {}
        }
        reject(new Error(`OpenCode启动失败 (${platform}): ${err.message}`));
      });
    });
  }

  async healthCheck() {
    const platform = this.getResolvedPlatform();
    try {
      execPlatformCommand('opencode', ['--version'], {
        platform,
        timeout: 5000,
        stdio: 'pipe',
      });
      return { status: 'online', message: `OpenCode CLI 可用 (${platform})`, platform };
    } catch (e) {
      return { status: 'offline', message: `OpenCode CLI 不可用 (${platform}): ${e.message}`, platform };
    }
  }

  parseUsage(output) {
    return {
      input_tokens: Math.floor(output.length * 0.3),
      output_tokens: Math.floor(output.length * 0.15)
    };
  }
}

module.exports = OpenCodeAdapter;
