/**
 * Platform Utilities - Cross-platform support for WSL + Windows
 * 
 * Provides:
 * - Path conversion between WSL and Windows
 * - Platform detection (auto/wsl/windows)
 * - Windows command execution from WSL
 * - Windows process management
 */
const { execSync } = require('child_process');

// Drive letter mapping between WSL mount points and Windows drives
const WSL_TO_WIN_PATH = {
  '/mnt/c/': 'C:\\',
  '/mnt/d/': 'D:\\',
  '/mnt/e/': 'E:\\',
  '/mnt/f/': 'F:\\',
};

/**
 * Convert WSL path to Windows path
 * e.g. /mnt/c/Users/foo -> C:\Users\foo
 */
function wslToWindows(wslPath) {
  if (!wslPath) return wslPath;
  for (const [prefix, winPrefix] of Object.entries(WSL_TO_WIN_PATH)) {
    if (wslPath.startsWith(prefix)) {
      return winPrefix + wslPath.slice(prefix.length).replace(/\//g, '\\');
    }
  }
  return wslPath;
}

/**
 * Convert Windows path to WSL path
 * e.g. C:\Users\foo -> /mnt/c/Users/foo
 */
function windowsToWsl(winPath) {
  if (!winPath) return winPath;
  for (const [wslPrefix, winPrefix] of Object.entries(WSL_TO_WIN_PATH)) {
    if (winPath.toUpperCase().startsWith(winPrefix.toUpperCase())) {
      return wslPrefix + winPath.slice(winPrefix.length).replace(/\\/g, '/');
    }
  }
  return winPath;
}

/**
 * Detect if a path is a Windows path
 */
function isWindowsPath(p) {
  return /^[A-Z]:\\/i.test(p) || (p && p.includes('.exe'));
}

/**
 * Detect if a path is a WSL path
 */
function isWslPath(p) {
  return p && (p.startsWith('/mnt/') || p.startsWith('/home/'));
}

/**
 * Auto-detect platform from command/config
 * Returns: 'windows' | 'wsl'
 */
function detectPlatform(command, config = {}) {
  // Explicit platform setting takes priority
  if (config.platform && config.platform !== 'auto') {
    return config.platform;
  }

  // Auto-detect from command path
  if (command) {
    // Windows-style path or .exe
    if (/^[A-Z]:\\/i.test(command) || command.endsWith('.exe')) {
      return 'windows';
    }
    // WSL mount path pointing to .exe
    if (command.startsWith('/mnt/') && command.includes('.exe')) {
      return 'windows';
    }
    // Windows-style backslashes
    if (command.includes('\\')) {
      return 'windows';
    }
  }

  // Auto-detect from exePath in config
  if (config.exePath) {
    if (/^[A-Z]:\\/i.test(config.exePath) || config.exePath.endsWith('.exe')) {
      return 'windows';
    }
    if (config.exePath.startsWith('/mnt/') && config.exePath.includes('.exe')) {
      return 'windows';
    }
  }

  // Default: WSL native
  return 'wsl';
}

/**
 * Execute a command, with platform-aware spawning
 * On Windows platform: wraps with powershell.exe -Command
 * On WSL platform: runs directly
 */
function spawnPlatformCommand(command, args, options = {}) {
  const { spawn } = require('child_process');
  const platform = options.platform || 'wsl';

  if (platform === 'windows') {
    // Build the full PowerShell command string
    const fullCmd = [command, ...args].map(a => {
      // Escape double quotes in args
      const escaped = String(a).replace(/"/g, '\\"');
      // Wrap args with spaces in quotes
      return escaped.includes(' ') ? `"${escaped}"` : escaped;
    }).join(' ');

    return spawn('powershell.exe', ['-Command', fullCmd], {
      cwd: options.cwd || process.env.HOME,
      timeout: options.timeout || 120000,
      env: options.env || process.env,
    });
  }

  // WSL/native: direct spawn
  return spawn(command, args, {
    cwd: options.cwd || process.env.HOME,
    timeout: options.timeout || 120000,
    env: options.env || process.env,
  });
}

/**
 * Execute a command synchronously, platform-aware
 */
function execPlatformCommand(command, args, options = {}) {
  const platform = options.platform || 'wsl';

  if (platform === 'windows') {
    const fullCmd = [command, ...args].map(a => {
      const escaped = String(a).replace(/"/g, '\\"');
      return escaped.includes(' ') ? `"${escaped}"` : escaped;
    }).join(' ');

    return execSync(`powershell.exe -Command "${fullCmd}"`, {
      timeout: options.timeout || 10000,
      encoding: 'utf8',
      stdio: options.stdio || 'pipe',
    });
  }

  return execSync(`${command} ${args.join(' ')}`, {
    timeout: options.timeout || 10000,
    encoding: 'utf8',
    stdio: options.stdio || 'pipe',
  });
}

/**
 * Execute a Windows command from WSL via powershell.exe
 */
function execWindowsCommand(command, options = {}) {
  const powershellCmd = `powershell.exe -Command "${command.replace(/"/g, '\\"')}"`;
  return execSync(powershellCmd, {
    timeout: options.timeout || 10000,
    encoding: 'utf8',
    ...options,
  });
}

/**
 * Check if a Windows process is running
 */
function isWindowsProcessRunning(processName) {
  try {
    const result = execWindowsCommand(
      `Get-Process ${processName} -ErrorAction SilentlyContinue | Select-Object -First 1 Id`
    );
    return result.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Start a Windows process from WSL
 */
function startWindowsProcess(exePath, args = []) {
  const winPath = isWslPath(exePath) ? wslToWindows(exePath) : exePath;
  const argStr = args.join(' ');
  execWindowsCommand(
    `Start-Process "${winPath}"${argStr ? ` -ArgumentList "${argStr}"` : ''}`
  );
}

/**
 * Search for an executable in common Windows locations
 * Returns WSL path if found, null otherwise
 */
function findWindowsExecutable(exeName, extraPaths = []) {
  const fs = require('fs');
  const os = require('os');

  // Build candidate paths
  const username = os.userInfo().username;
  const candidates = [
    // Extra paths from config
    ...extraPaths,
    // Common install locations
    `C:\\Users\\${username}\\AppData\\Local\\Programs\\${exeName}`,
    `C:\\Users\\${username}\\AppData\\Local\\Programs\\@${exeName.replace('.exe', '')}\\${exeName}`,
    `C:\\Users\\${username}\\AppData\\Local\\${exeName.replace('.exe', '')}\\${exeName}`,
    `C:\\Program Files\\${exeName}`,
    `C:\\Program Files (x86)\\${exeName}`,
    `D:\\${exeName.replace('.exe', '')}\\${exeName}`,
  ];

  // Check WSL-accessible paths first
  for (const p of candidates) {
    const wslPath = windowsToWsl(p);
    if (fs.existsSync(wslPath)) {
      return wslPath;
    }
  }

  // Try Windows PATH via powershell
  try {
    const result = execWindowsCommand(
      `(Get-Command ${exeName} -ErrorAction SilentlyContinue).Source`
    );
    if (result && result.trim()) {
      const winPath = result.trim();
      const wslPath = windowsToWsl(winPath);
      if (fs.existsSync(wslPath)) {
        return wslPath;
      }
    }
  } catch {
    // Not found
  }

  return null;
}

module.exports = {
  wslToWindows,
  windowsToWsl,
  isWindowsPath,
  isWslPath,
  detectPlatform,
  spawnPlatformCommand,
  execPlatformCommand,
  execWindowsCommand,
  isWindowsProcessRunning,
  startWindowsProcess,
  findWindowsExecutable,
  WSL_TO_WIN_PATH,
};
