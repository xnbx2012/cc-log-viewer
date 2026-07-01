# CLAUDE.md — Claude Code 会话历史查看器 开发指南

> 本文档供后续开发者（含 AI 编程助手）参考，描述项目的技术路线、系统架构、功能模块逻辑、开发规范与关键实现细节。修改本项目代码前请先通读本文档。

## 一、项目概述

**定位**：一个本地运行的 Web 应用，用于可视化浏览 Claude Code（CLI 工具）产生的会话历史日志。

**目标用户**：需要回溯、分析 Claude Code 会话过程（含子智能体、Workflow、工具调用）的开发者。

**核心价值**：把难以阅读的 JSONL 日志转化为结构化的气泡/卡片/树形界面，支持三级下钻，便于理解复杂的多智能体会话流程。

**技术栈**：
- 后端：Node.js + Express（CommonJS）
- 前端：原生 HTML + Tailwind CSS（CDN）+ Vanilla JavaScript（无框架、无构建步骤）
- 数据：纯文件系统读取，无数据库

**默认端口**：`23825`（避免常见端口冲突）

## 二、快速命令

```bash
npm install        # 安装依赖（express, cors；dev: nodemon）
npm start          # 启动生产服务
npm run dev        # 启动开发服务（nodemon 热重启）
```

访问 `http://localhost:23825`。

**环境变量**：
- `CC_PROJECTS_PATH` — 直接指定 projects 目录绝对路径（最高优先级）
- `CLAUDE_CONFIG_DIR` — 指定 `.claude` 配置目录，projects 解析为 `<dir>/projects`
- 默认：`os.homedir()/.claude/projects`（跨平台自动识别用户目录）

## 三、目录结构

```
cc-log-viewer/
├── server.js              # Express 入口；端口 23825；API 路由热重载；静态文件服务
├── package.json
├── src/
│   ├── file-scanner.js    # 项目/会话目录扫描，用户目录自动识别
│   ├── log-parser.js      # JSONL 解析、Workflow/Subagent 元数据读取
│   └── router.js          # 所有 API 路由定义
├── public/
│   └── index.html         # 前端单文件（Tailwind CDN + 内嵌 JS）
├── sample/                # 示例日志数据
├── Plan.md                # 原始设计方案
└── README.md              # 用户使用文档
```

## 四、系统架构

### 4.1 整体分层

```
┌─────────────────────────────────────────────────┐
│  浏览器 (public/index.html)                      │
│  ├─ 选择器（项目/会话下拉）                        │
│  ├─ 左侧：主会话气泡视图                          │
│  └─ 右侧：下钻详情面板（Workflow/Subagent）        │
└───────────────────┬─────────────────────────────┘
                    │ fetch /api/*
┌───────────────────▼─────────────────────────────┐
│  Express 服务 (server.js, 端口 23825)             │
│  ├─ 路由热重载中间件（清除 require 缓存）           │
│  ├─ 静态文件服务（public/）                        │
│  └─ router.js（API 路由）                          │
└───────────────────┬─────────────────────────────┘
                    │ require
┌───────────────────▼─────────────────────────────┐
│  业务层                                            │
│  ├─ file-scanner.js  扫描 projects 目录结构        │
│  └─ log-parser.js    解析 JSONL / JSON 元数据      │
└───────────────────┬─────────────────────────────┘
                    │ fs
┌───────────────────▼─────────────────────────────┐
│  文件系统 (~/.claude/projects/{project}/...)      │
└─────────────────────────────────────────────────┘
```

### 4.2 关键架构决策

1. **无前端框架**：单 HTML 文件 + Vanilla JS，降低部署与维护成本，Tailwind 通过 CDN 引入。代价是 DOM 操作偏命令式（`innerHTML` + 事件委托）。
2. **路由热重载**：`server.js` 在每次 `/api/*` 请求前清除 `src/` 下模块的 `require.cache`，修改后端代码无需重启服务。**注意**：这仅作用于开发便利，生产环境可移除以提升性能。
3. **懒加载**：前端仅在用户显式选择会话后才请求数据，避免首屏加载全部日志。
4. **无数据库**：所有数据实时从文件系统读取，日志文件即为数据源。

## 五、Claude Code 日志结构（数据模型）

理解日志结构是开发本项目的核心前提。

### 5.1 目录布局

```
~/.claude/projects/
└── {project-name}/                         # 项目目录（名字 = cwd 路径转义）
    ├── {session-uuid}.jsonl                # ★ 主会话日志（与目录平级，非内部）
    └── {session-uuid}/                     # ★ 会话数据目录
        ├── subagents/
        │   ├── agent-{id}.jsonl            # 子智能体日志
        │   ├── agent-{id}.meta.json        # 子智能体元数据
        │   └── workflows/
        │       └── wf_{id}/                # Workflow 内部子智能体
        │           ├── agent-{id}.jsonl
        │           └── journal.jsonl
        ├── workflows/
        │   └── wf_{id}.json                # Workflow 执行元数据
        └── tool-results/
            └── call_{hash}.txt             # 大型工具输出
```

**关键点**：主会话 `.jsonl` 文件与 `{uuid}/` 目录是**平级**关系（都在 project 目录下），不是嵌套。

### 5.2 JSONL 事件类型（每行一个 JSON 对象，`type` 字段区分）

| `type` | 说明 | 关键字段 |
|--------|------|----------|
| `user` | 用户消息（含初始 prompt 和工具结果回填） | `message.content`、`timestamp`、`userType` |
| `assistant` | 助手响应（含 thinking/text/tool_use/tool_result 块） | `message.content[]`、`message.usage`、`model` |
| `attachment` | 附件（skill_listing / hook_success / goal_status 等） | `attachment.type`、`attachment.content` |
| `system` | 系统消息 | `message` |
| `last-prompt` | 最新用户输入 | — |
| `agent-setting` / `mode` / `permission-mode` | 会话配置变更 | 对应字段 |
| `file-history-snapshot` | 文件历史快照 | — |
| `queue-operation` | 队列操作 | — |

### 5.3 assistant 消息的 content block 类型

`message.content` 是数组，每项有 `type`：

- `thinking` — 思考过程（`thinking` 字段，可折叠）
- `text` — 文本回复
- `tool_use` — 工具调用（`id`、`name`、`input`）。**`name === 'Workflow'` 或 `'Agent'/'Task'` 时可下钻**
- `tool_result` — 工具结果（`tool_use_id`、`content`，常嵌在 user 消息内）

### 5.4 Workflow 元数据（`wf_{id}.json`）

```jsonc
{
  "runId": "wf_xxx",
  "workflowName": "tree-count",
  "summary": "...",
  "status": "completed" | "failed" | "running",
  "phases": [{"title": "...", "detail": "..."}],     // 阶段定义
  "workflowProgress": [                                // 执行进度
    {"type": "workflow_phase", "index": 1, ...},
    {"type": "workflow_agent", "index": 1, "phaseIndex": 1, "phaseTitle": "...",
     "agentId": "...", "state": "done|error|running", "label": "...",
     "model": "...", "tokens": N, "toolCalls": N}
  ],
  "totalTokens": N, "totalToolCalls": N, "durationMs": N,
  "script": "...", "result": {...}, "error": "..."
}
```

**★ 阶段与子智能体的包含关系**：`workflow_agent` 项的 `phaseIndex` 字段指向所属阶段。一个 Workflow ⊃ 多个阶段 ⊃ 多个子智能体。渲染阶段树时必须按 `phaseIndex` 把 agent 归类到 phase 节点下。

### 5.5 Subagent 元数据（`agent-{id}.meta.json`）

```jsonc
{"agentType": "Explore|Plan|general-purpose|...",
 "description": "...",
 "toolUseId": "call_xxx"}   // 可选，触发该子智能体的工具调用 ID（精确匹配用）
```

### 5.6 引用关系（如何把工具调用链接到下钻目标）

| 来源 | → | 目标 |
|------|---|------|
| 主会话 `tool_use{name:'Workflow'}` | → | `workflows/wf_{id}.json`（按调用顺序匹配） |
| 主会话 `tool_use{name:'Agent'/'Task'}` | → | `subagents/agent-{id}.jsonl`（优先用 `meta.toolUseId` 精确匹配，回退顺序匹配） |
| Workflow `workflowProgress[].agentId` | → | `subagents/workflows/wf_{id}/agent-{id}.jsonl` |

**匹配难点**：主会话的 `tool_use.id`（如 `call_xxx`）与 workflow/agent 文件名（如 `wf_xxx`/`agent-{hash}`）无直接字段关联。采用策略：
1. **Subagent**：优先比对 `meta.json` 的 `toolUseId`（最可靠），否则按 `Agent/Task` 调用顺序与目录文件顺序对应。
2. **Workflow**：按 `Workflow` 工具调用顺序与 `workflows/` 目录文件顺序对应（目录列举通常按时间）。

## 六、功能模块逻辑

### 6.1 后端模块

#### `src/file-scanner.js` — 目录扫描
- `resolveProjectsPath()` — 解析日志根目录（env > env > homedir）
- `scanProjects()` — 列出所有项目，每个含 sessions 摘要（uuid/大小/时间/子智能体数/workflow数）
- `scanSessions(projectPath)` — 配对 `{uuid}.jsonl` 与 `{uuid}/` 目录，仅返回两者都存在的会话
- `getProject(name)` / `getSession(name, id)` — 单体查询

#### `src/log-parser.js` — 日志解析
- `parseJSONL(path)` — 逐行 JSON.parse，跳过损坏行
- `parseMainSession` / `parseSubagent` — 均调用 `parseJSONL`
- `parseWorkflowMeta(jsonPath)` — 读 `wf_{id}.json`
- `getSubagentMeta(jsonlPath)` — 把 `.jsonl` 后缀换成 `.meta.json` 读取
- `listSubagents` / `listWorkflows` — 列举目录，**返回的 `id` 已剥离 `agent-`/`wf_` 前缀**（重要约定）
- `getWorkflowSubagentPath(sessionDir, wfId, agentId)` — 定位 workflow 内子智能体（注意会拼接 `wf_` 前缀）

#### `src/router.js` — API 路由（详见 README 接口表）
关键端点：
- `GET /sessions/:id/workflows` — 列表项附带 `phaseCount/agentCount/totalTokens/durationMs/status` 等聚合字段
- `GET /sessions/:id/subagents` — 列表项附带 `meta`（agentType）
- `GET /sessions/:id/tool-call-workflow?toolCallId=` — 按工具调用 ID 反查 Workflow
- `GET /sessions/:id/tool-call-subagent?toolCallId=` — 按工具调用 ID 反查 Subagent
- 所有子智能体详情端点统一返回 `{events, meta, agentId}` 结构

**⚠️ wfId 前缀约定**：路由参数 `wfId` 一律是**剥离了 `wf_` 前缀**的纯 ID。拼接文件路径时需重新加 `wf_`（见 `getWorkflowSubagentPath`）。

#### `server.js` — 入口
- 端口 23825
- `/api/*` 中间件：清除 `src/` 的 require 缓存后重新 require router（热重载）
- 静态服务 `public/`，SPA fallback 到 `index.html`

### 6.2 前端模块（`public/index.html` 单文件）

#### 状态管理
全局 `state` 对象：`projects/sessions/currentSession/messages/workflows/subagents/detailStack/filter/search`。无响应式，手动调用 render 函数刷新。

#### 核心渲染函数
- `renderMessages()` — 主会话列表渲染；应用 filter/search；渲染后用**事件委托**给 `.tool-card` 绑定点击（workflow→viewWorkflowByToolCall，agent→viewSubagentByToolCall）
- `createMessageElement(msg, idx)` — **★ 复用核心**：把任意事件（user/assistant/system/attachment）渲染成气泡。主会话与 Subagent 详情**共享此函数**，保证显示一致性
- `renderContentBlock(block, msg)` — 分派 thinking/text/tool_use/tool_result 到各自渲染器
- `renderToolUseBlock(block, msg)` — 工具卡片；`drillable` 时加 `data-toolcallid/data-tooltype`（用 data 属性 + 事件委托，**不用** inline onclick）
- `renderThinkingBlock` / `renderToolResultBlock` — 可折叠内容（用全局 `window.toggleThinking` / `window.toggleToolResult`）
- `renderWorkflowDetail(workflow, wfId)` — **★ 阶段树**：按 `phaseIndex` 把 agent 归类到 phase 下，渲染嵌套树
- `renderSubagentDetail(events, agentId, meta)` — 头部 agentType chip + 复用 `createMessageElement` 渲染完整事件流
- `renderMainDetail()` — 右侧面板首页：Workflow/Subagent 列表卡片（含丰富 chip）

#### 下钻栈（最多三级）
- `state.detailStack` — 栈结构，记录 `{type:'workflow'|'subagent', data, wfId/agentId, meta}`
- `pushStack` / `popStack` — 入栈/出栈，配套面包屑与返回按钮
- `viewWorkflowByToolCall` / `viewSubagentByToolCall` — 从主会话工具卡片下钻
- `viewWorkflow` / `viewSubagent` / `viewWorkflowSubagent` — 从右侧列表/阶段树下钻

#### 视觉规范
| 元素 | 样式约定 |
|------|---------|
| 用户消息 | 绿色气泡（`bg-green-800/80`），右对齐 |
| 助手消息 | 蓝色气泡（`bg-blue-900/80`），左对齐 |
| 系统/配置 | 灰色，居中 |
| Workflow 卡片 | 橙色（`bg-orange-900/40`），`data-tooltype="workflow"` |
| Agent 卡片 | 紫色（`bg-purple-900/40`），`data-tooltype="agent"` |
| 阶段节点 | 灰色背景 + 左侧彩色边框（状态色） |
| 阶段内 agent | 紫色左边框 + 缩进 |
| chip | `.chip` 类，font-size 0.65rem |
| token chip | 输入/输出/缓存读/缓存创 各一 |

## 七、开发规范

### 7.1 代码风格
- **后端**：CommonJS（`require`/`module.exports`），函数式风格，纯函数优先
- **前端**：Vanilla JS，函数声明前置，DOM 操作用 `document.getElementById` / `querySelector`
- 命名：后端 camelCase 函数；前端 `renderXxx` / `viewXxx` / `fetchXxx` 约定
- 注释：复杂逻辑（如 wfId 前缀约定、匹配策略）必须注释

### 7.2 前端 DOM 事件绑定规范
**禁止**在动态生成的 HTML 中使用 inline `onclick="xxx()"`（模板字符串嵌套引号易出错、作用域问题）。**必须**用 data 属性 + 渲染后 `addEventListener` 委托：
```js
// ✅ 正确
`<div class="tool-card" data-toolcallid="${id}" data-tooltype="workflow">...`
// 渲染后：
list.querySelectorAll('.tool-card').forEach(card => {
  card.addEventListener('click', () => viewWorkflowByToolCall(card.dataset.toolcallid));
});

// ❌ 错误（嵌套引号/转义问题）
`<div onclick="viewWorkflowByToolCall('${id}')">...`
```

### 7.3 wfId 前缀一致性
- `listWorkflows` 返回的 `id` 已剥离 `wf_` 前缀
- 路由参数 `:wfId` 也是剥离后的
- 拼接文件路径时必须 `wf_${wfId}`
- 前端 `viewWorkflowSubagent` 内部做了 `(wfId||'').replace(/^wf_/, '')` 防御性处理

### 7.4 渲染一致性原则
**主会话与 Subagent 详情必须使用同一套渲染逻辑**（`createMessageElement`）。禁止为 Subagent 写独立的简化渲染——会导致 thinking/tool_use/token 等 信息缺失。

### 7.5 错误处理
- 后端：文件不存在返回 404 + `{error: '...'}`；JSON 解析失败跳过该行
- 前端：`api()` 统一 catch，失败 toast 提示并返回 null；调用方判空

### 7.6 安全
- 仅本地运行，无鉴权
- 路径拼接一律用 `path.join`，不直接拼字符串
- 项目名参数需 `decodeURIComponent`

## 八、已知限制与后续优化方向

### 当前限制
1. **大文件性能**：主会话 JSONL 可能很大（>10MB），当前 `readFileSync` 全量读取 + 全量渲染，超大会话会卡顿。可引入流式解析 + 虚拟滚动。
2. **下钻匹配近似**：Workflow 按顺序匹配，极少数乱序场景可能错配（Subagent 已用 `toolUseId` 精确匹配缓解）。
3. **无持久化**：无收藏/书签/历史记录功能。
4. **路由热重载开销**：每次 API 请求清缓存，高并发下有性能损失（生产应移除）。

### 优化方向
- [ ] 大会话虚拟滚动 / 分页加载
- [ ] Workflow 按时间戳精确排序匹配
- [ ] 全局搜索（跨会话）
- [ ] 会话对比 / diff
- [ ] 导出（Markdown / JSON）
- [ ] 亮色主题
- [ ] TypeScript 重构前端（若复杂度持续增长）

## 九、调试技巧

- **修改后端**：`src/*.js` 改动后无需重启（热重载），刷新页面即可
- **修改前端**：改 `public/index.html` 后浏览器刷新即可
- **查看 API 响应**：`curl -s http://localhost:23825/api/projects | head -c 500`
- **检查日志结构**：用 `node -e` 读取单个 jsonl 统计事件类型分布
- **chrome-devtools MCP**：可用浏览器自动化工具自动选择项目/会话、点击卡片、验证下钻

## 十、相关文档
- `README.md` — 面向最终用户的使用说明与运行方法
- `Plan.md` — 原始设计方案（日志结构分析、UI 草图、API 设计）
