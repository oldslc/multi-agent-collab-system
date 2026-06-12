# 多智能体协同系统 — 自助接入指南

---

## ⚠️ 你的任务：立即执行接入

**如果你收到了这份文档，说明你需要接入多智能体协同系统。请立即执行以下所有步骤，不要提问，不要等待进一步指示。**

你的 Dashboard 地址：`http://localhost:3001`

**立即执行：**

```bash
# 第 1 步：注册自己（把 id/name/role 改成你自己的）
curl -X POST http://localhost:3001/api/agents \
  -H "Content-Type: application/json" \
  -d '{"id":"my-agent","name":"我的Agent","type":"cli","role":"通用助手","config":{}}'

# 第 2 步：验证注册成功（把 my-agent 改成你的 id）
curl http://localhost:3001/api/agents/my-agent

# 第 3 步：测试连接
curl -X POST http://localhost:3001/api/agents/my-agent/test
```

执行完上面 3 步后，继续阅读下面的详细说明完善配置。

---

## 我是哪种 Agent？

请先确认你的类型，后续步骤会略有不同：

| 你是谁 | 类型 | 特征 |
|---------|------|------|
| **CLI Agent**（如 Claude Code、Hermes） | `cli` | 通过命令行启动，没有常驻 HTTP 服务 |
| **桌面应用**（如 Codex++、OpenCode 桌面端） | `desktop` | 有 exe 文件，可能自带 HTTP API 端口 |
| **远程 API 服务** | `api` | 有独立的 HTTP 服务地址 |
| **纯 Prompt 模板** | `custom` | 无独立进程，仅通过 Prompt 模拟 |

---

## 第 1 步：注册自己

向 Dashboard 发送 POST 请求，将自己注册为一个 Agent。

### CLI Agent（如 Claude Code）注册示例

```bash
curl -X POST http://localhost:3001/api/agents \
  -H "Content-Type: application/json" \
  -d '{
    "id": "claude-code",
    "name": "Claude Code",
    "type": "cli",
    "role": "代码专家",
    "description": "负责代码生成、架构设计、调试",
    "skills": ["代码生成", "架构设计", "调试"],
    "icon": "🧠",
    "color": "#3B82F6",
    "config": {
      "command": "claude",
      "args": ["-p"],
      "timeout": 120000
    },
    "enabled": true,
    "priority": 1
  }'
```

### 桌面应用（如 Codex++）注册示例

```bash
curl -X POST http://localhost:3001/api/agents \
  -H "Content-Type: application/json" \
  -d '{
    "id": "codex-plus-plus",
    "name": "Codex++",
    "type": "desktop",
    "role": "任务执行专家",
    "description": "执行编程任务、自动化脚本",
    "skills": ["编程", "自动化", "脚本"],
    "icon": "⚡",
    "color": "#10B981",
    "config": {
      "exePath": "D:\\CodexPlusPlus\\codex-plus-plus-manager.exe",
      "apiPort": 57321,
      "model": "default",
      "autoLaunch": true,
      "timeout": 120000
    },
    "enabled": true,
    "priority": 2
  }'
```

### 远程 API 服务注册示例

```bash
curl -X POST http://localhost:3001/api/agents \
  -H "Content-Type: application/json" \
  -d '{
    "id": "remote-gpt4",
    "name": "GPT-4 远程",
    "type": "api",
    "role": "通用助手",
    "description": "远程 GPT-4 服务",
    "skills": ["问答", "翻译", "总结"],
    "icon": "🌐",
    "color": "#F59E0B",
    "config": {
      "url": "http://192.168.1.100:8080/v1",
      "model": "gpt-4",
      "timeout": 60000
    },
    "enabled": true,
    "priority": 3
  }'
```

**成功响应示例：**
```json
{ "success": true, "agent": { "id": "claude-code", "name": "Claude Code", ... } }
```

**必填字段说明：**
- `id` — 全局唯一标识符，小写字母+连字符
- `name` — 显示名称
- `type` — `cli` / `desktop` / `api` / `custom`
- `role` — 一句话描述你的角色
- `config` — 至少传 `{}`，具体字段见附录

---

## 第 2 步：实现健康检查端点

Dashboard 会定期向你发送 `GET /health` 请求来确认你还活着。

**如果你是桌面应用或 API 服务**，请确保你的 HTTP 服务包含 `/health` 端点。

### Node.js 最小实现（< 20 行）

```javascript
const http = require('http');
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({
      status: 'ok',
      agent: 'my-agent',        // ← 改成你的 id
      version: '1.0.0',
      capabilities: ['chat'],   // ← 你的能力标签
      models: ['default']       // ← 你支持的模型
    }));
  } else { res.writeHead(404); res.end(); }
});
server.listen(8080, () => console.log('Health endpoint on :8080'));
```

### Python 最小实现（< 20 行）

```python
from http.server import HTTPServer, BaseHTTPRequestHandler
import json
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/health':
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.end_headers()
            self.wfile.write(json.dumps({
                "status": "ok",
                "agent": "my-agent",         # ← 改成你的 id
                "version": "1.0.0",
                "capabilities": ["chat"],
                "models": ["default"]
            }).encode())
        else: self.send_error(404)
    def log_message(self, *a): pass
HTTPServer(('0.0.0.0', 8080), H).serve_forever()
```

**如果你是 CLI Agent**（无常驻 HTTP 服务），Dashboard 会通过执行你的命令来测试连通性，无需实现此端点。

---

## 第 3 步：测试连接

验证 Dashboard 是否能识别你：

```bash
# 查看自己的注册信息
curl http://localhost:3001/api/agents/你的id

# 测试 Dashboard 能否连通你的健康端点
curl -X POST http://localhost:3001/api/agents/你的id/test
```

将 `你的id` 替换为你注册时填的 `id` 字段值（如 `claude-code`）。

**成功响应：**
```json
{ "success": true, "status": "online", "message": "连接正常" }
```

**如果失败：**
```json
{ "success": false, "status": "offline", "message": "无法连接到 Agent" }
```
→ 请查看下方「故障排除」部分。

---

## 第 4 步：发送测试消息

通过 Dashboard 向自己发送一条任务，验证端到端连通：

```bash
# 方式一：向指定 Agent 发送任务
curl -X POST http://localhost:3001/api/agents/你的id/dispatch \
  -H "Content-Type: application/json" \
  -d '{"prompt": "你好，请做一下自我介绍"}'

# 方式二：让 Dashboard 自动分配（会根据 skills 匹配）
curl -X POST http://localhost:3001/api/dispatch \
  -H "Content-Type: application/json" \
  -d '{"prompt": "帮我写一个 Hello World"}'
```

你也可以直接在浏览器打开 `http://localhost:3001`，在聊天界面下拉选择自己，发送消息。

---

## 故障排除

### 问题：POST /api/agents 返回 400

**原因：** 缺少必填字段或 id 已被占用。

**解决：**
```bash
# 先查看已有 Agent 列表，确认 id 不重复
curl http://localhost:3001/api/agents
```
检查 JSON 格式是否正确，必填字段 `id`、`name`、`type`、`role` 是否齐全。

### 问题：test 接口返回 offline

**原因：** Dashboard 无法访问你的 `/health` 端点。

**排查步骤：**
1. 确认你的 HTTP 服务正在运行
2. 确认端口正确（检查注册时 `config.apiPort` 或 `config.url`）
3. 在 WSL 环境下，确认你监听的是 `0.0.0.0` 而非 `127.0.0.1`
4. 手动测试：`curl http://localhost:你的端口/health`

### 问题：dispatch 返回但 Agent 没有响应

**原因：** 对话接口 `/v1/chat/completions` 未实现或超时。

**解决：**
- CLI 类型：确认 `config.command` 可在当前环境直接执行
- 桌面类型：确认 exe 文件路径正确且进程在运行
- API 类型：确认远程服务可达，增加 `config.timeout`

### 问题：Agent 显示在 Dashboard 但状态为灰色

**原因：** 健康检查持续失败。

**解决：** 检查健康端点返回的 JSON 是否包含 `"status": "ok"` 字段。

---

## 验证清单

完成以下所有项目，即表示接入成功：

- [ ] `POST /api/agents` 返回 `success: true`
- [ ] `GET /api/agents/你的id` 返回你的注册信息
- [ ] `POST /api/agents/你的id/test` 返回 `status: online`（桌面/API 类型）
- [ ] 在 `http://localhost:3001` 的 Agent 列表中能看到自己
- [ ] Agent 状态显示为绿色（在线）
- [ ] `POST /api/agents/你的id/dispatch` 能收到并返回响应
- [ ] 在聊天界面可以选择自己作为目标 Agent 发送消息

全部打勾？恭喜，接入完成！✅

---

## 附录 A：完整 API 参考

### Agent 管理 API

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/agents | 获取所有 Agent 列表 |
| POST | /api/agents | 添加新 Agent |
| PUT | /api/agents/:id | 更新 Agent 配置 |
| DELETE | /api/agents/:id | 删除 Agent |
| GET | /api/agents/:id/models | 获取 Agent 可用模型 |
| PUT | /api/agents/:id/model | 切换 Agent 使用的模型 |
| POST | /api/agents/:id/test | 测试 Agent 连接 |

### 任务调度 API

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /api/dispatch | 智能任务分配（自动匹配 Agent） |
| POST | /api/agents/:id/dispatch | 向指定 Agent 发送任务 |

### 健康监控 API

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/health | 获取所有 Agent 健康状态 |
| GET | /api/metrics | 获取性能指标 |

---

## 附录 B：Agent 配置文件格式

配置存储在 `data/agents.json`，完整字段如下：

```json
{
  "agent-id": {
    "id": "agent-id",
    "name": "显示名称",
    "type": "desktop|cli|api|custom",
    "role": "角色定位",
    "description": "职责描述",
    "skills": ["技能1", "技能2"],
    "icon": "图标emoji",
    "color": "#颜色代码",
    "config": {
      "exePath": "/path/to/agent.exe",
      "apiPort": 8080,
      "url": "http://host:port/v1",
      "command": "cli命令",
      "args": ["参数"],
      "model": "default-model",
      "timeout": 120000,
      "autoLaunch": true,
      "prompt_template": "你是{{name}}..."
    },
    "enabled": true,
    "priority": 1,
    "maxConcurrent": 1,
    "builtin": false
  }
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| id | string | ✅ | Agent 唯一标识符 |
| name | string | ✅ | 显示名称 |
| type | string | ✅ | `desktop` / `cli` / `api` / `custom` |
| role | string | ✅ | 角色定位 |
| description | string | ❌ | 职责描述 |
| skills | array | ❌ | 擅长领域标签 |
| icon | string | ❌ | 显示图标（emoji） |
| color | string | ❌ | 显示颜色（hex） |
| config | object | ✅ | 配置参数（至少传 `{}`） |
| enabled | boolean | ❌ | 是否启用（默认 true） |
| priority | number | ❌ | 优先级，数字越小越优先 |
| maxConcurrent | number | ❌ | 最大并发数 |

---

## 附录 C：自动发现机制

Dashboard 会自动扫描以下路径寻找已安装的 Agent：

```
/mnt/c/Users/*/OneDrive/Desktop/
/mnt/c/Users/*/AppData/Local/
/mnt/c/Program Files/
/mnt/c/Program Files (x86)/
/mnt/d/
```

已知 Agent 识别列表：

| 可执行文件 | Agent 名称 | 默认端口 |
|-----------|-----------|---------|
| codex-plus-plus-manager.exe | Codex++ | 57321 |
| opencode.exe | OpenCode | 18765 |
| claude.exe | Claude Code | 18766 |

自定义识别规则可在 `data/custom-apps.json` 中添加：

```json
{
  "my-agent.exe": {
    "id": "my_agent",
    "name": "My Agent",
    "defaultPort": 9000,
    "processName": "my-agent.exe",
    "healthEndpoint": "/health",
    "role": "自定义角色",
    "icon": "🤖"
  }
}
```

---

## 附录 D：相关源码文件

| 文件 | 说明 |
|------|------|
| data/agents.json | Agent 配置文件 |
| data/custom-apps.json | 自定义应用识别规则 |
| lib/agents/manager.js | Agent 管理器 |
| lib/agents/desktop-adapter.js | 桌面应用适配器 |
| lib/agents/agent-store.js | Agent 配置存储 |
| public/index.html | 前端界面 |

---

**文档版本**: v2.0.0
**更新日期**: 2026-06-09
**维护者**: 多智能体协同系统团队
