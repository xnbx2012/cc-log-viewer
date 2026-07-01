# Claude Code 会话历史查看器

一个基于 Node.js + Tailwind CSS 的本地 Web 应用，用于可视化浏览 Claude Code 的会话历史日志（`~/.claude/projects` 下的 `.jsonl` 文件及其关联的子智能体 / Workflow / 工具执行记录），支持三级下钻（主智能体 → Workflow → Workflow 的子智能体），以气泡、卡片、chip 等方式美观展示完整会话内容。

## 功能特性

- **自动扫描项目与会话**：读取 `C:\Users\{user}\.claude\projects` 下的项目目录及会话日志
- **懒加载**：仅在选择项目和会话后才加载日志数据，保证页面性能
- **气泡式会话视图**：用户/助手/系统/附件等事件以不同颜色气泡区分，完整渲染
  - `thinking` 思考过程（可折叠）
  - `text` 文本回复
  - `tool_use` 工具调用卡片（带参数预览、JSON 语法高亮）
  - `tool_result` 工具结果（长内容可展开）
  - Token 计数 chip（输入/输出/缓存）
  - 元数据 chip（时间戳、userType、entrypoint、version、model、attributionSkill）
- **三级下钻联动**：
  - 主智能体 → Workflow 详情
  - 主智能体 → Subagent 详情
  - Workflow → 阶段树 → 阶段内子智能体（体现"Workflow ⊃ 阶段 ⊃ 子智能体"的包含关系）
- **Workflow 详情面板**：以**阶段树**形式展示（阶段为父节点，子智能体按 `phaseIndex` 嵌套），含状态图标、阶段描述、智能体计数、Token/工具调用/时长统计
- **Subagent 详情面板**：复用主会话的完整渲染逻辑（thinking、tool_use、tool_result、token chip 全部支持），头部显示 `agentType` / `description` chip
- **列表卡片增强**：Workflow 列表显示 workflowName（大标题）、runId（小标题）、阶段数、智能体数、时长、Token、工具数；Subagent 列表显示 agentType chip
- **筛选与搜索**：按事件类型筛选、关键词全文搜索
- **可拖动分屏**：左右面板宽度可调整
- **暗色主题**

## 目录结构

```
cc-log-viewer/
├── server.js              # Express 服务器入口（端口 23825，含路由热重载）
├── package.json
├── src/
│   ├── file-scanner.js    # 项目/会话目录扫描
│   ├── log-parser.js      # JSONL 解析、Workflow/Subagent 元数据读取
│   └── router.js          # API 路由定义
├── public/
│   └── index.html         # 前端单文件（Tailwind CSS CDN + Vanilla JS）
├── sample/                # 示例日志数据（供参考）
└── Plan.md                # 开发方案文档
```

## 运行方法

### 1. 安装依赖

```bash
cd D:\11_ClaudeCode\cc-log-viewer
npm install
```

依赖：`express`、`cors`（开发依赖：`nodemon`）。

### 2. 启动服务

```bash
npm start
```

或者开发模式（文件改动自动重启）：

```bash
npm run dev
```

启动成功后会输出：

```
Claude Code Log Viewer server running at http://localhost:23825
```

### 3. 访问页面

浏览器打开 **http://localhost:23825**

### 4. 使用流程

1. 在顶部 **项目** 下拉框中选择一个 Claude Code 项目
2. 在 **会话** 下拉框中选择一个会话（下拉项显示会话时间、子智能体数、Workflow 数）
3. 点击 **加载会话**，左侧显示主会话气泡视图，右侧显示 Workflow / Subagent 列表
4. **下钻操作**：
   - 点击左侧消息流中的橙色 **Workflow 卡片** → 右侧打开 Workflow 阶段树详情
   - 点击紫色 **Agent 卡片** → 右侧打开 Subagent 完整会话
   - 点击右侧 Workflow 列表项 → 同样打开阶段树详情
   - 在 Workflow 阶段树中点击嵌套的子智能体 → 进入第三级 Subagent 详情
5. 使用顶部 **筛选**（全部/用户/助手/系统/附件）和 **搜索** 过滤消息
6. 点击面包屑旁的 **返回** 按钮回到上级

## 配置说明

- **默认端口**：`23825`（在 `server.js` 中 `const PORT = 23825` 修改）
- **日志根目录**：自动识别当前用户主目录下的 `~/.claude/projects`（通过 `os.homedir()`，跨平台支持 Windows/Linux/macOS）。可通过环境变量覆盖：
  - `CC_PROJECTS_PATH` —— 直接指定 projects 目录的绝对路径（最高优先级）
  - `CLAUDE_CONFIG_DIR` —— 指定 `.claude` 配置目录，projects 解析为 `<dir>/projects`
  
  示例：
  ```bash
  # 使用自定义 projects 路径启动
  CC_PROJECTS_PATH=/data/my-projects npm start
  
  # 指定 .claude 配置目录
  CLAUDE_CONFIG_DIR=/home/user/.claude npm start
  ```
- **日志目录结构要求**（每个会话）：

  ```
  {project}/
  ├── {session-uuid}.jsonl          # 主会话日志（与目录平级）
  └── {session-uuid}/
      ├── subagents/
      │   ├── agent-{id}.jsonl      # 子智能体日志
      │   ├── agent-{id}.meta.json  # 子智能体元数据（agentType/description）
      │   └── workflows/
      │       └── wf_{id}/          # Workflow 内部子智能体
      │           ├── agent-{id}.jsonl
      │           └── journal.jsonl
      ├── workflows/
      │   └── wf_{id}.json          # Workflow 执行元数据
      └── tool-results/
          └── call_{hash}.txt       # 大型工具输出
  ```

## API 接口

所有接口前缀 `/api`，返回 JSON。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/projects` | 列出所有项目 |
| GET | `/projects/:name/sessions` | 列出项目下的会话 |
| GET | `/sessions/:sessionId` | 会话元信息 |
| GET | `/sessions/:sessionId/main` | 主会话事件列表 |
| GET | `/sessions/:sessionId/workflows` | Workflow 列表（含阶段数/智能体数/Token/时长等元数据） |
| GET | `/sessions/:sessionId/subagents` | Subagent 列表（含 agentType 元数据） |
| GET | `/sessions/:sessionId/workflow/:wfId` | Workflow 完整元数据（脚本/阶段树/进度） |
| GET | `/sessions/:sessionId/workflow/:wfId/subagents` | Workflow 内子智能体列表 |
| GET | `/sessions/:sessionId/workflow/:wfId/subagent/:agentId` | Workflow 内子智能体日志 |
| GET | `/sessions/:sessionId/subagent/:agentId` | 子智能体日志（含 meta） |
| GET | `/sessions/:sessionId/tool-call-workflow?toolCallId=` | 按工具调用 ID 查 Workflow |
| GET | `/sessions/:sessionId/tool-call-subagent?toolCallId=` | 按工具调用 ID 查 Subagent |
| GET | `/sessions/:sessionId/tool-result/:callId` | 工具结果内容 |

> `server.js` 启用了路由热重载（每次 API 请求清除 `require` 缓存），修改 `src/*.js` 后无需重启服务即可生效。

## 技术栈

- **后端**：Node.js + Express + CORS
- **前端**：原生 HTML + Tailwind CSS（CDN）+ Vanilla JavaScript（无框架）
- **数据**：纯文件系统读取，无数据库

## 开发说明

- 前端为单文件 `public/index.html`，所有样式（Tailwind 原子类）、脚本内嵌其中
- 后端路由热重载方便开发调试
- Subagent 工具调用匹配优先使用 `meta.json` 中的 `toolUseId` 精确匹配，找不到时回退到按调用顺序匹配
- 阶段与子智能体的包含关系通过 `workflowProgress[].phaseIndex` 字段建立
