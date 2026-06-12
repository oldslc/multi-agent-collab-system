/**
 * 多智能体协同系统 - Electron 主进程
 */
const { app, BrowserWindow, shell, Tray, Menu, nativeImage, dialog } = require('electron');
const path = require('path');
const http = require('http');
const { execSync } = require('child_process');

// 设置应用名称和数据目录
app.setName('multi-agent-collab');

// 防止多实例
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow = null;
let tray = null;
let SERVER_PORT = 3001;
let SERVER_URL = `http://localhost:${SERVER_PORT}`;

// 杀死占用端口的进程
function killPortProcess(port) {
  try {
    if (process.platform === 'win32') {
      const result = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, { encoding: 'utf8' });
      const pid = result.trim().split(/\s+/).pop();
      if (pid && pid !== '0') {
        execSync(`taskkill /F /PID ${pid}`, { encoding: 'utf8' });
        return true;
      }
    }
  } catch (e) {}
  return false;
}

// 检查端口是否可用
function checkPort(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://localhost:${port}`, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => { req.destroy(); resolve(false); });
  });
}

// 启动后端服务器
async function startServer() {
  // 检查端口是否已被占用（可能是之前的实例）
  const portInUse = await checkPort(SERVER_PORT);
  if (portInUse) {
    // 尝试杀死占用端口的进程
    killPortProcess(SERVER_PORT);
    await new Promise(r => setTimeout(r, 1000));
  }
  // 在主进程中启动 server.js
  require('./server.js');
}

// 等待服务器就绪
function waitForServer(timeout = 15000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      http.get(SERVER_URL, (res) => {
        if (res.statusCode === 200 || res.statusCode === 304) {
          resolve();
        } else {
          retry();
        }
      }).on('error', retry);
    };
    const retry = () => {
      if (Date.now() - start > timeout) {
        reject(new Error('服务器启动超时'));
      } else {
        setTimeout(check, 300);
      }
    };
    check();
  });
}

// 创建主窗口
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: '多智能体协同系统',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
    // 自定义标题栏样式
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#1F2937',
      symbolColor: '#9CA3AF',
      height: 36,
    },
    backgroundColor: '#111827',
    show: false, // 等待加载完成后再显示
  });

  // 加载应用
  mainWindow.loadURL(SERVER_URL);

  // 窗口准备好后显示（避免白屏闪烁）
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // 外部链接用默认浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // 关闭窗口时最小化到托盘
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// 创建系统托盘
function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  let icon;
  try {
    icon = nativeImage.createFromPath(iconPath);
  } catch {
    // 如果没有图标文件，创建一个简单的
    icon = nativeImage.createEmpty();
  }

  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('多智能体协同系统');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示主窗口',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: '在浏览器中打开',
      click: () => shell.openExternal(SERVER_URL),
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);

  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// 应用生命周期
app.whenReady().then(async () => {
  // 启动服务器
  startServer();

  // 等待服务器就绪
  try {
    await waitForServer();
    console.log('服务器已就绪');
  } catch (e) {
    console.error('服务器启动失败:', e.message);
  }

  // 创建窗口和托盘
  createWindow();
  createTray();

  // macOS: 点击 dock 图标时重新创建窗口
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

// 所有窗口关闭时（非 macOS 退出应用）
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.isQuitting = true;
    app.quit();
  }
});

// 第二个实例尝试启动时，聚焦到已有窗口
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});
