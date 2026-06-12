# 🤖 多智能体协同系统 (Multi-Agent Collaboration System)

一个基于 Node.js/Electron 的多智能体协同工作平台，通过多个 AI Agent 的分工协作，实现高效的任务自动化处理。

## 🏗️ 系统架构

```
┌─────────────────────────────────────────────────┐
│              🧠 Hermes (主脑/协调者)              │
│         接入 Hindsight 保持长期记忆               │
│         保存和管理 Skills，可共享给其他 Agent      │
├─────────┬──────────────┬────────────┬────────────┤
│         │              │            │            │
│  📝 Claude Code   🔧 Codex    ✅ OpenCode   🔄 其他Agent
│  顶级编程专家     桌面操控能力强  验证收尾专家
│                                   (搭载免费
│                                    DeepSeek V4)
└─────────┴──────────────┴────────────┴────────────┘
```

### 各 Agent 职责

| Agent | 角色 | 特点 |
|-------|------|------|
| **Hermes** | 主脑 / 协调者 | 接入 Hindsight 保持长期记忆，负责任务分配和全局调度 |
| **Claude Code** | 顶级编程专家 | 代码编写、架构设计、复杂逻辑实现 |
| **Codex** | 执行者 | 桌面操控能力强，适合执行系统级操作和自动化任务 |
| **OpenCode** | 验证收尾专家 | 搭载免费 DeepSeek V4，负责代码审查和质量验证 |

### 架构特点

- 🔄 **Skill 共享机制**：主脑 Hermes 保存的 Skill 可以共享给其他 Agent 使用，避免重复劳动
- 🧠 **长期记忆**：通过 Hindsight 接口保持跨会话的记忆连续性
- 📊 **任务流水线**：内置 Pipeline 和 Task Engine，支持复杂任务编排
- 💬 **讨论引擎**：Agent 之间可以通过 Discussion Engine 进行多轮对话协同

## 📁 项目结构

```
multi-agent-collab-system/
├── server.js              # 主服务器 (Express + WebSocket)
├── electron.js            # Electron 桌面应用入口
├── package.json           # 项目配置和依赖
├── lib/                   # 核心库
│   ├── agents/            # Agent 适配器
│   ├── auto-mode.js       # 自动模式控制
│   ├── config.js          # 配置管理
│   ├── context-manager.js # 上下文管理器
│   ├── custom-apps.js     # 自定义应用支持
│   ├── discussion-engine.js # 讨论引擎
│   ├── health-check.js    # 健康检查
│   ├── intent-classifier.js # 意图分类器
│   ├── logger.js          # 日志系统
│   ├── message-buffer.js  # 消息缓冲
│   ├── monitor.js         # 监控模块
│   ├── pipeline.js        # 任务流水线
│   ├── skill-loader.js    # Skill 加载器
│   ├── store.js           # 数据存储
│   └── task-engine.js     # 任务引擎
├── routes/                # API 路由
│   ├── agents.js          # Agent 管理接口
│   ├── custom-apps.js     # 自定义应用接口
│   ├── desktop.js         # 桌面操控接口
│   ├── messages.js        # 消息处理接口
│   ├── projects.js        # 项目管理接口
│   ├── task-engine.js     # 任务引擎接口
│   └── tasks.js           # 任务管理接口
├── public/                # 前端静态文件
│   ├── index.html         # 主页面
│   ├── app.js             # 前端逻辑
│   └── style.css          # 样式表
├── skills/                # Agent Skills 存储
├── data/                  # 数据和配置文件
├── docs/                  # 文档
├── assets/                # 资源文件
└── dist/                  # 构建输出
```

## 🚀 快速开始

### 环境要求

- Node.js >= 18
- npm 或 yarn

### 安装

```bash
# 克隆仓库
git clone https://github.com/oldslc/multi-agent-collab-system.git
cd multi-agent-collab-system

# 安装依赖
npm install
```

### 运行

```bash
# Web 模式
npm start

# 开发模式 (热重载)
npm run dev

# Electron 桌面应用
npm run electron
```

### 构建

```bash
# 构建 Windows 安装包
npm run build

# 构建便携版
npm run build:portable
```

## 🔧 配置

配置文件位于 `data/config.json`，可配置：
- Agent 连接参数
- API 密钥
- 服务端口
- 日志级别等

## 📖 文档

详细的 Agent 集成协议文档请参阅 [docs/agent-integration-protocol.md](docs/agent-integration-protocol.md)

## 📄 许可证

本项目采用 [MIT 许可证](LICENSE) 开源。

Copyright (c) 2026 oldslc
