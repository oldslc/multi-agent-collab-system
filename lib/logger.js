/**
 * Logger - 轻量级日志模块
 *
 * 功能:
 * - 带时间戳和级别的日志输出
 * - 可配置日志级别 (debug/info/warn/error)
 * - 结构化日志（可选 JSON 格式）
 * - 模块前缀标识
 *
 * 使用:
 *   const logger = require('./lib/logger')('Server');
 *   logger.info('启动完成');
 *   logger.error('连接失败', { host, port });
 */

const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const LEVEL_COLORS = {
  debug: '\x1b[36m',  // cyan
  info: '\x1b[32m',   // green
  warn: '\x1b[33m',   // yellow
  error: '\x1b[31m',  // red
};
const RESET = '\x1b[0m';

// 全局日志级别（可通过环境变量或配置设置）
let globalLevel = LOG_LEVELS[process.env.LOG_LEVEL] || LOG_LEVELS.info;

function setLevel(level) {
  if (LOG_LEVELS[level] !== undefined) {
    globalLevel = LOG_LEVELS[level];
  }
}

function timestamp() {
  return new Date().toISOString().replace('T', ' ').substring(0, 19);
}

function createLogger(prefix) {
  function log(level, ...args) {
    if (LOG_LEVELS[level] < globalLevel) return;

    const ts = timestamp();
    const color = LEVEL_COLORS[level] || '';
    const levelTag = level.toUpperCase().padEnd(5);
    const prefixTag = prefix ? `[${prefix}]` : '';

    // 提取结构化数据（最后一个参数如果是对象）
    let meta = null;
    const msgArgs = [];
    for (const arg of args) {
      if (arg && typeof arg === 'object' && !Array.isArray(arg) && !(arg instanceof Error)) {
        meta = arg;
      } else {
        msgArgs.push(arg);
      }
    }

    const msg = msgArgs.map(a => {
      if (a instanceof Error) return a.message + (a.stack ? '\n' + a.stack : '');
      if (typeof a === 'object') return JSON.stringify(a);
      return String(a);
    }).join(' ');

    const line = `${color}${ts} ${levelTag}${RESET} ${prefixTag} ${msg}`;

    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }

    // 如果有结构化数据，打印在下一行
    if (meta && globalLevel <= LOG_LEVELS.debug) {
      console.log(`  ${JSON.stringify(meta)}`);
    }
  }

  return {
    debug: (...args) => log('debug', ...args),
    info: (...args) => log('info', ...args),
    warn: (...args) => log('warn', ...args),
    error: (...args) => log('error', ...args),
  };
}

module.exports = createLogger;
module.exports.setLevel = setLevel;
module.exports.LEVELS = LOG_LEVELS;
