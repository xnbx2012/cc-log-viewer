# Claude Code 会话历史查看器 — 开发方案

## 一、日志文件结构解析

### 1.1 目录层级结构

**每个会话对应两个平级元素**：
- `{session-uuid}.jsonl` — 主会话日志文件
- `{session-uuid}/` — 主会话关联数据目录

```
{project-dir}/
├── {session-uuid}.jsonl              # 主会话日志（与目录平级）
└── {session-uuid}/
    ├── subagents/
    │   ├── agent-{id}.jsonl          # 主会话的子智能体日志
    │   ├── agent-{id}.meta.json       # 子智能体元数据（极简，仅agentType）
    │   └── workflows/
    │       └── wf_{id}/
    │           ├── agent-{id}.jsonl  # Workflow内部的子智能体日志
    │           └── journal.jsonl      # Workflow日志（仅started事件）
    ├── workflows/
    │   └── wf_{id}.json              # Workflow执行元数据（脚本/结果/进度）
    └── tool-results/
        └── call_{hash}.txt            # 大型工具输出（如.txt文件）
```

### 1.2 主会话日志事件类型（`{session}.jsonl`）

每行一个 JSON 对象，事件类型通过 `type` 字段区分：

| `type` | 说明 | 关键字段 |
|--------|------|----------|
| `user` | 用户消息（含初始提示词和工具结果） | `message.content`, `timestamp`, `userType` |
| `assistant` | 助手响应（包含 thinking/text/tool_use/tool_result） | `message.content[]`, `message.usage` |
| `attachment` | 附件（Skill列表/hook结果/系统信息） | `attachment.type`, `attachment.content` |
| `last-prompt` | 用户最新输入 | — |
| `agent-setting` | Agent设置变更 | `agentSetting` |
| `mode` | 模式变更 | `mode` |
| `permission-mode` | 权限模式变更 | `permissionMode` |
| `file-history-snapshot` | 文件历史快照 | — |
| `queue-operation` | 队列操作 | — |
| `system` | 系统消息 | — |

**`assistant.message.content[]` 的内容块类型**：

- `type: "thinking"` — 内部思考过程（可折叠）
- `type: "text"` — 纯文本回复
- `type: "tool_use"` — 工具调用请求（**可下钻**）
- `type: "tool_result"` — 工具返回结果（嵌入在 assistant 消息中）

**工具调用（`tool_use`）结构**：
```json
{
  "id": "call_xxx",
  "type": "tool_use",
  "name": "Workflow",
  "input": { "script": "...", "scriptPath": "..." }
}
```

### 1.3 子智能体日志事件类型（`agent-{id}.jsonl`）

| `type` | 说明 |
|--------|------|
| `user` | 发送给子智能体的消息 |
| `assistant` | 子智能体响应（thinking/text/tool_use/tool_result） |
| `attachment` | 附件（Skill列表等） |

### 1.4 Workflow 元数据文件（`workflows/wf_{id}.json`）

包含：
- `script`: 完整的 Workflow 脚本代码
- `phases[]`: 各阶段标题和详情
- `workflowProgress[]`: 各阶段执行状态
- `status`: `running`/`completed`/`failed`
- `result`: Workflow 最终结果
- `totalTokens`, `totalToolCalls`, `durationMs`

### 1.5 日志间引用关系

1. **主会话 → Workflow**: `assistant.content[].tool_use{name:"Workflow"}` → 对应 `workflows/wf_{id}.json`
2. **主会话 → 子智能体**: `assistant.content[].tool_use{name:"Agent"}` → 对应 `subagents/agent-{id}.jsonl`
3. **Workflow → 子智能体**: `workflowProgress[].agentId` → 对应 `subagents/workflows/wf_{id}/agent-{id}.jsonl`
4. **工具结果引用**: `tool_result.content` 中的文件路径 → `tool-results/call_{hash}.txt`

---

## 二、整体架构设计

### 2.1 技术栈

- **后端**: Node.js + Express
- **前端**: HTML + Tailwind CSS + Vanilla JavaScript（单文件，便于部署）
- **数据**: 纯文件系统读取，无需数据库

### 2.2 项目结构

```
cc-log-viewer/
├── server.js              # Express 服务端
├── package.json
├── public/
│   └── index.html         # 前端页面（内嵌CSS/JS）
├── src/
│   ├── log-parser.js      # 日志解析核心模块
│   ├── file-scanner.js    # 项目目录扫描模块
│   └── router.js          # API 路由
└── data/                  # 本地测试数据（可选）
```

### 2.3 API 设计

| 端点 | 方法 | 说明 |
|------|------|------|
| `GET /api/projects` | GET | 列出 `~/.claude/projects` 下所有项目 |
| `GET /api/projects/:name/sessions` | GET | 列出项目中所有会话（UUID目录） |
| `GET /api/sessions/:sessionId` | GET | 获取会话元信息 |
| `GET /api/sessions/:sessionId/main` | GET | 获取主会话日志（解析后的事件列表） |
| `GET /api/sessions/:sessionId/subagents` | GET | 获取子智能体列表 |
| `GET /api/sessions/:sessionId/workflows` | GET | 获取Workflow列表 |
| `GET /api/sessions/:sessionId/subagent/:agentId` | GET | 获取指定子智能体日志 |
| `GET /api/sessions/:sessionId/workflow/:wfId` | GET | 获取指定Workflow元数据 |
| `GET /api/sessions/:sessionId/workflow/:wfId/subagent/:agentId` | GET | 获取Workflow内子智能体日志 |
| `GET /api/sessions/:sessionId/tool-result/:callId` | GET | 获取工具结果内容 |

### 2.4 数据模型

```typescript
// 会话概览
interface Session {
  uuid: string;
  path: string;
  mainLogSize: number;
  subagentCount: number;
  workflowCount: number;
  timestamp: string;
}

// 主会话事件（统一格式）
interface SessionEvent {
  uuid: string;
  parentUuid: string | null;
  type: EventType;
  timestamp: string;
  role?: 'user' | 'assistant';
  content: ContentBlock[];
  usage?: TokenUsage;
  attributionSkill?: string;
  attributionPlugin?: string;
}

// 内容块
type ContentBlock =
  | { type: 'thinking'; thinking: string }
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, any> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

// Workflow元数据
interface Workflow {
  runId: string;
  status: 'running' | 'completed' | 'failed';
  workflowName: string;
  summary: string;
  phases: Phase[];
  workflowProgress: WorkflowProgress[];
  totalTokens: number;
  totalToolCalls: number;
  durationMs: number;
}

// Workflow进度项
interface WorkflowProgress {
  type: 'workflow_phase' | 'workflow_agent';
  index: number;
  title: string;
  state?: 'done' | 'running' | 'error' | 'queued';
  agentId?: string;
  model?: string;
  toolCalls?: number;
  tokens?: number;
}
```

---

## 三、前端交互设计

### 3.1 布局结构

```
+------------------------------------------------------------------+
|  [Project v]  [Session v]              [Filter v]  [Search...]   |
+----------------------------------+--------------------------------+
|                                  |                                |
|     Left: Chat Bubble View       |   Right: Detail Panel          |
|     (Lazy loaded, virtual scroll)|   (Max 3 levels drill-down)    |
|                                  |                                |
|  +-------------------------+     |   [Back] [Main] > [WF]         |
|  | User message bubble     |     |                                |
|  +-------------------------+     |   ...                          |
|  ...                              |                                |
+----------------------------------+--------------------------------+
```

**懒加载策略**：
- 页面加载时仅加载项目列表和会话列表（轻量元数据）
- 选择会话后才加载主会话 JSONL
- Workflow/子智能体详情仅在点击对应卡片时才加载
- 大文件采用流式解析和虚拟滚动，避免一次性渲染大量 DOM

### 3.2 事件类型视觉区分

| 事件/内容类型 | 视觉样式 |
|-------------|---------|
| `user` 消息 | 绿色背景气泡 (#DCF8C6)，右对齐 |
| `assistant` 文本回复 | 蓝色背景气泡 (#E3F2FD)，左对齐 |
| `thinking` 思考过程 | 灰色小字，折叠显示 |
| `tool_use` 工具调用 | 卡片样式，左侧带工具图标 |
| `tool_result` 工具结果 | 浅灰色背景，缩进显示 |
| `Workflow` 调用 | 橙色卡片，可点击下钻 |
| `Agent` 调用 | 紫色卡片，可点击下钻 |
| `attachment` (Skill列表) | 绿色小 chip |
| `system` 消息 | 灰色小字，居中 |

### 3.3 三级下钻逻辑

```
Level 1: 主会话 (main.jsonl)
    |
    +-- 点击 tool_use.Workflow --> Level 2: Workflow 详情
    |       |
    |       +-- 显示 Workflow 元信息 (状态/时长/Token/模型)
    |       +-- 显示【阶段树】: phases[] 为父节点
    |       |       |
    |       |       +-- 每个阶段下嵌套该阶段的子智能体
    |       |           (通过 workflowProgress[].phaseIndex 归类)
    |       |           阶段 → 子智能体 是包含关系，非并列
    |       |
    |       +-- 点击阶段下的子智能体 --> Level 3: 子智能体日志
    |       |       |
    |       |       +-- 显示子智能体的 thinking/text/tool_use
    |       |
    |       +-- 显示 totalTokens/durationMs 等统计
    |
    +-- 点击 tool_use.Agent --> 直接加载子智能体日志 (作为新面板)
```

**阶段与子智能体的包含关系**：
- 一个 Workflow 包含多个阶段（phases）
- 一个阶段包含多个子智能体（通过 `workflowProgress[].phaseIndex` 关联）
- `workflow_agent` 类型的进度项有 `phaseIndex` 和 `phaseTitle` 字段，标识其所属阶段
- 渲染时子智能体按 `phaseIndex` 嵌套到对应阶段节点下，形成阶段→子智能体的层级树

### 3.4 可折叠/展开设计

以下内容默认折叠，用户点击才展开：

1. **`thinking`** — 灰色小字，点击展开完整思考内容
2. **长文本** — 超过 500 字符的内容截断，显示"展开全文"
3. **工具调用详情** — 工具输入参数折叠，显示摘要
4. **Skill 列表** — 作为 chip 横向排列，点击展开列表
5. **文件历史快照** — 折叠，仅显示文件数量 chip
6. **Workflow 脚本** — 折叠，点击"显示脚本"展开

---

## 四、核心模块设计

### 4.1 log-parser.js — 日志解析

**职责**：
- 读取 JSONL 文件，按行解析为事件对象数组
- 解析 `assistant.content[]` 中的各种 content block 类型
- 关联工具调用 ID 与 tool_result
- 生成统一的事件格式

**关键函数**：
```javascript
parseMainSession(jsonlPath) -> SessionEvent[]
parseSubagent(jsonlPath) -> SessionEvent[]
parseWorkflowMeta(jsonPath) -> Workflow
parseToolResult(txtPath) -> string
```

### 4.2 file-scanner.js — 文件扫描

**职责**：
- 扫描 `C:\Users\{user}\.claude\projects` 获取项目列表
- 扫描项目目录获取会话列表（同时找 .jsonl 文件和对应目录）
- 识别会话目录结构（subagents/workflows/tool-results）
- 提取会话元信息（时间、大小、子元素数量）

### 4.3 API 路由

所有 API 返回统一的 JSON 格式：
```json
{
  "success": true,
  "data": { ... },
  "meta": { "timestamp": "...", "sessionId": "..." }
}
```

错误时：
```json
{
  "success": false,
  "error": { "code": "SESSION_NOT_FOUND", "message": "..." }
}
```

---

## 五、详细显示逻辑

### 5.1 主会话事件渲染

每条事件渲染为一个"消息块"（Message Bubble），包含：

**用户消息 (`type: "user"`)**：
- 右对齐绿色气泡
- 显示 `message.content`（可能是文本或数组）
- 时间戳 chip
- `userType` chip (`external`/`system`)

**助手消息 (`type: "assistant"`)**：
- 左对齐蓝色气泡
- 遍历 `content[]`:
  - `thinking` -> 折叠显示，点击展开
  - `text` -> 正常显示
  - `tool_use` -> 根据 `name` 渲染不同类型的卡片
  - `tool_result` -> 缩进显示（截断/折叠）

**Token 使用信息**：显示在消息底部的小 chip
```
[glm-5.2] [Input: 21,895] [Output: 648] [Cache: 5,824] [Tools: 5]
```

### 5.2 工具卡片渲染

**通用工具卡片**（Bash/Read/Glob/Write 等）：
```
+-------------------------------------+
| Bash                        1.2s   |
+-------------------------------------+
| pwd && ls -la                       |  <- 参数预览
+-------------------------------------+
| Output (2 lines):                   |
| D:\...\test                         |
| ----------------------------------- |
| [Expand full output]                |  <- 折叠长输出
+-------------------------------------+
```

**Workflow 工具卡片**：
```
+-------------------------------------+
| Workflow              [Drill-down]  |
+-------------------------------------+
| gq-eval-core                        |  <- workflow名称
| 广宁县江屯镇耕地质量等级评价...      |  <- 描述/摘要
+-------------------------------------+
| Phases: 14 | Status: failed         |
| Tokens: 354,263 | Tools: 157        |
| Duration: 3h 9m 38s                 |
+-------------------------------------+
| [Click for details]                 |
+-------------------------------------+
```

**Agent 工具卡片**：
```
+-------------------------------------+
| Agent                   [Drill-down]|
+-------------------------------------+
| gis-tool                            |  <- agent类型
| linktool-plugin:task-plan           |  <- attribution
+-------------------------------------+
| Description: GIS任务规划全流程...    |
+-------------------------------------+
| [Click for details]                 |
+-------------------------------------+
```

### 5.3 Workflow 详情面板

显示右侧分屏：
- **头部**: Workflow 名称、状态、时长、Token统计
- **阶段列表**: 每个 phase 的状态（done/running/error/queued）
  - done: 绿色勾
  - error: 红色叉
  - running: 蓝色旋转
  - queued: 灰色
- **子智能体列表**: 每个 agent 的状态和关键指标
- **脚本预览**: 折叠的代码块
- **日志链接**: 关联的 journal.jsonl 和子智能体日志路径

### 5.4 子智能体详情面板

- **头部**: Agent类型、attribution、时间范围
- **消息流**: 与主会话相同的渲染方式
- **工具调用统计**: 按工具类型分类计数

### 5.5 元信息 Chips

会话中的元信息以小型 chip 展示：

```
[2026-06-28 13:40:03] [external] [cli] [v2.1.193] [fix-runtime-bug]
[cwd: D:\...\test] [session: 69bd55c6-...] [isSidechain: true]
```

---

## 六、附加功能

### 6.1 时间线导航

- 左侧边栏显示会话时间线（按时间戳分组）
- 快速跳转到特定时间点

### 6.2 过滤功能

- 按事件类型过滤（user/assistant/attachment/system）
- 按工具类型过滤（Bash/Read/Workflow/Agent 等）
- 按日期范围过滤
- 搜索关键词（支持 thinking/text 内容搜索）

### 6.3 统计面板

- Token 消耗统计
- 工具调用频率排行
- 各阶段耗时统计（对于 Workflow）
- 子智能体分布

---

## 七、实现优先级

### P0（核心功能）
1. 项目/会话列表扫描
2. 主会话 JSONL 解析
3. 主会话气泡视图渲染
4. 工具卡片渲染（通用工具 + Workflow + Agent）
5. Workflow 详情面板（Level 2 下钻）
6. Workflow 子智能体日志（Level 3 下钻）

### P1（重要功能）
7. Thinking 内容折叠/展开
8. 工具结果截断/展开
9. 消息过滤
10. 搜索功能

### P2（增强功能）
11. 时间线导航
12. Token/工具调用统计
13. 会话比较（可选）
14. 主题切换（亮/暗）

---

## 八、技术注意事项

1. **大文件处理**: 主会话 JSONL 可能很大（>200K行），需要流式读取或分页加载
2. **工具结果**: 超过 10KB 的输出存储在 `tool-results/*.txt`，需单独加载
3. **父子关系**: 通过 `parentUuid` 字段构建消息树，用于缩进显示
4. **中文支持**: 确保所有输出支持 UTF-8，处理中文文件名
5. **Windows 路径**: 处理 `C:\Users\...` 格式的 Windows 路径
6. **长内容渲染**: 对超长内容（JSON/代码块）使用代码高亮或等宽字体
7. **懒加载**: 仅在选择会话后才加载数据，避免首页卡顿