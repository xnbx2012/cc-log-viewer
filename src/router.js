const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const fileScanner = require('./file-scanner');
const logParser = require('./log-parser');

// Helper: find session by UUID across all projects
function findSessionById(sessionId) {
  const projects = fileScanner.scanProjects();
  for (const project of projects) {
    const session = project.sessions.find(s => s.uuid === sessionId);
    if (session) {
      return {
        ...session,
        projectName: project.name,
        mainLogPath: path.join(project.path, `${sessionId}.jsonl`),
        sessionDirPath: session.path
      };
    }
  }
  return null;
}

// GET /api/projects - list all projects
router.get('/projects', (req, res) => {
  const projects = fileScanner.scanProjects();
  res.json(projects);
});

// GET /api/projects/:name/sessions - list sessions for a project
router.get('/projects/:name/sessions', (req, res) => {
  const { name } = req.params;
  const project = fileScanner.getProject(decodeURIComponent(name));

  if (!project) {
    return res.status(404).json({ error: 'Project not found' });
  }

  res.json(project.sessions);
});

// GET /api/sessions/:sessionId - get session info
router.get('/sessions/:sessionId', (req, res) => {
  const sessionInfo = findSessionById(req.params.sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }
  res.json(sessionInfo);
});

// GET /api/sessions/:sessionId/main - get parsed main session events
router.get('/sessions/:sessionId/main', (req, res) => {
  const sessionInfo = findSessionById(req.params.sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const events = logParser.parseMainSession(sessionInfo.mainLogPath);
  res.json(events);
});

// GET /api/sessions/:sessionId/subagents - list subagents
router.get('/sessions/:sessionId/subagents', (req, res) => {
  const sessionInfo = findSessionById(req.params.sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const subagents = logParser.listSubagents(sessionInfo.sessionDirPath);
  // Attach meta (agentType, description) + first-event timestamp to each subagent
  const subagentsWithMeta = subagents.map(sa => {
    const meta = logParser.getSubagentMeta(sa.path);
    const startTime = logParser.peekFirstTimestamp(sa.path);
    return { ...sa, meta, startTime };
  });
  res.json(subagentsWithMeta);
});

// GET /api/sessions/:sessionId/workflows - list workflows
router.get('/sessions/:sessionId/workflows', (req, res) => {
  const sessionInfo = findSessionById(req.params.sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const workflows = logParser.listWorkflows(sessionInfo.sessionDirPath);
  // Attach parsed workflow metadata (phases count, agents count, tokens, duration, etc.)
  const workflowsWithMeta = workflows.map(wf => {
    try {
      const wfData = logParser.parseWorkflowMeta(wf.path);
      const agentCount = (wfData.workflowProgress || []).filter(x => x.type === 'workflow_agent').length;
      const phaseCount = (wfData.phases || []).length;
      return {
        ...wf,
        workflowName: wfData.workflowName,
        summary: wfData.summary,
        status: wfData.status,
        phaseCount,
        agentCount,
        totalTokens: wfData.totalTokens,
        totalToolCalls: wfData.totalToolCalls,
        durationMs: wfData.durationMs,
        // Start time for the list item. startTime is a unix-ms number; fall back to the
        // ISO timestamp field, then to the mtime of the workflow file.
        startTime: wfData.startTime != null
          ? wfData.startTime
          : (wfData.timestamp != null ? wfData.timestamp : null)
      };
    } catch (e) {
      return { ...wf, phaseCount: 0, agentCount: 0 };
    }
  });
  res.json(workflowsWithMeta);
});

// GET /api/sessions/:sessionId/subagent/:agentId - get subagent log
router.get('/sessions/:sessionId/subagent/:agentId', (req, res) => {
  const { sessionId, agentId } = req.params;
  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const subagentPath = path.join(sessionInfo.sessionDirPath, 'subagents', `agent-${agentId}.jsonl`);
  if (!fs.existsSync(subagentPath)) {
    return res.status(404).json({ error: 'Subagent not found' });
  }

  const events = logParser.parseSubagent(subagentPath);
  const meta = logParser.getSubagentMeta(subagentPath);
  res.json({ events, meta, agentId });
});

// GET /api/sessions/:sessionId/workflow/:wfId - get workflow meta
router.get('/sessions/:sessionId/workflow/:wfId', (req, res) => {
  const { sessionId, wfId } = req.params;
  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const workflowPath = path.join(sessionInfo.sessionDirPath, 'workflows', `wf_${wfId}.json`);
  if (!fs.existsSync(workflowPath)) {
    return res.status(404).json({ error: 'Workflow not found' });
  }

  const workflow = logParser.parseWorkflowMeta(workflowPath);
  res.json(workflow);
});

// GET /api/sessions/:sessionId/tool-call-subagent - find subagent from tool_call_id
router.get('/sessions/:sessionId/tool-call-subagent', (req, res) => {
  const { sessionId } = req.params;
  const { toolCallId } = req.query;

  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  // Parse main session to find the tool_use call with Agent/Task type
  const events = logParser.parseMainSession(sessionInfo.mainLogPath);

  // Find the tool_use event with matching ID and type Agent/Task
  let agentFound = null;
  for (const event of events) {
    if (event.type === 'assistant' && event.message && event.message.content) {
      for (const block of event.message.content) {
        if (block.type === 'tool_use' && block.id === toolCallId &&
            (block.name === 'Agent' || block.name === 'Task')) {
          agentFound = block;
          break;
        }
      }
      if (agentFound) break;
    }
  }

  if (!agentFound) {
    return res.status(404).json({ error: 'Agent tool call not found' });
  }

  // List all subagents and try to match by order
  const subagents = logParser.listSubagents(sessionInfo.sessionDirPath);

  // First try to match by toolUseId in meta.json (most reliable)
  let matchedSubagent = null;
  for (const sa of subagents) {
    const meta = logParser.getSubagentMeta(sa.path);
    if (meta && meta.toolUseId === toolCallId) {
      matchedSubagent = sa;
      break;
    }
  }

  // Collect all Agent/Task calls in order (fallback matching)
  if (!matchedSubagent) {
    const agentCalls = [];
    for (const event of events) {
      if (event.type === 'assistant' && event.message && event.message.content) {
        for (const block of event.message.content) {
          if (block.type === 'tool_use' && (block.name === 'Agent' || block.name === 'Task')) {
            agentCalls.push(block.id);
          }
        }
      }
    }
    const agentIndex = agentCalls.indexOf(toolCallId);
    if (agentIndex >= 0 && agentIndex < subagents.length) {
      matchedSubagent = subagents[agentIndex];
    }
  }

  // Fallback: first subagent
  if (!matchedSubagent && subagents.length > 0) {
    matchedSubagent = subagents[0];
  }

  if (matchedSubagent) {
    const subagentPath = path.join(sessionInfo.sessionDirPath, 'subagents', matchedSubagent.name);
    if (fs.existsSync(subagentPath)) {
      const saEvents = logParser.parseSubagent(subagentPath);
      const meta = logParser.getSubagentMeta(subagentPath);
      return res.json({ events: saEvents, meta, agentId: matchedSubagent.id });
    }
  }

  res.status(404).json({ error: 'Subagent not found' });
});

// GET /api/sessions/:sessionId/workflow/:wfId/subagent/:agentId - get workflow subagent log
router.get('/sessions/:sessionId/workflow/:wfId/subagent/:agentId', (req, res) => {
  const { sessionId, wfId, agentId } = req.params;
  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const subagentPath = logParser.getWorkflowSubagentPath(sessionInfo.sessionDirPath, wfId, agentId);
  if (!subagentPath) {
    return res.status(404).json({ error: 'Workflow subagent not found' });
  }

  const events = logParser.parseSubagent(subagentPath);
  const meta = logParser.getSubagentMeta(subagentPath);
  res.json({ events, meta, agentId });
});

// GET /api/sessions/:sessionId/workflow-detail - get workflow by tool call ID
// This endpoint extracts the workflow ID from the main session's tool_use call
router.get('/sessions/:sessionId/workflow-detail', (req, res) => {
  const { sessionId } = req.params;
  const { toolCallId } = req.query;

  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  // Parse main session to find the tool_use call
  const events = logParser.parseMainSession(sessionInfo.mainLogPath);

  // Find the tool_use event with matching ID
  let wfId = null;
  let scriptPath = null;

  for (const event of events) {
    if (event.type === 'assistant' && event.message && event.message.content) {
      for (const block of event.message.content) {
        if (block.type === 'tool_use' && block.id === toolCallId) {
          // Found the matching tool call
          if (block.input && block.input.scriptPath) {
            scriptPath = block.input.scriptPath;
          }
          break;
        }
      }
      if (scriptPath) break;
    }
  }

  if (!scriptPath) {
    return res.status(404).json({ error: 'Tool call not found' });
  }

  // The scriptPath often contains a .js file path
  // The workflow JSON files are in the workflows/ dir with pattern wf_*.json
  // We need to find the most recent workflow file in the session
  const workflows = logParser.listWorkflows(sessionInfo.sessionDirPath);
  if (workflows.length === 0) {
    return res.status(404).json({ error: 'No workflows found' });
  }

  // Try to match by scriptPath - either the exact path or related
  let workflow = workflows.find(w => scriptPath.includes(w.name.replace('.json', '')));

  // If no match, just return the first workflow
  if (!workflow) {
    workflow = workflows[0];
  }

  const wfIdFinal = workflow.id;

  const workflowPath = path.join(sessionInfo.sessionDirPath, 'workflows', `wf_${wfIdFinal}.json`);
  if (!fs.existsSync(workflowPath)) {
    return res.status(404).json({ error: 'Workflow not found' });
  }

  const wfData = logParser.parseWorkflowMeta(workflowPath);
  res.json({ workflow: wfData, wfId: wfIdFinal });
});

// GET /api/sessions/:sessionId/tool-call-workflow - find workflow from tool_call_id
router.get('/sessions/:sessionId/tool-call-workflow', (req, res) => {
  const { sessionId } = req.params;
  const { toolCallId } = req.query;

  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  // The workflows order in the directory corresponds roughly to chronological order
  // Each Workflow tool_use call in the session corresponds to a workflow file
  // Find all workflow tool_use calls in order
  const events = logParser.parseMainSession(sessionInfo.mainLogPath);
  const workflowCalls = [];
  for (const event of events) {
    if (event.type === 'assistant' && event.message && event.message.content) {
      for (const block of event.message.content) {
        if (block.type === 'tool_use' && block.name === 'Workflow') {
          workflowCalls.push({
            id: block.id,
            timestamp: event.timestamp,
            scriptPath: block.input?.scriptPath
          });
        }
      }
    }
  }

  // Get all workflow files
  const workflows = logParser.listWorkflows(sessionInfo.sessionDirPath);

  // Match by ID order
  const workflowIndex = workflowCalls.findIndex(c => c.id === toolCallId);
  if (workflowIndex >= 0 && workflowIndex < workflows.length) {
    const workflow = workflows[workflowIndex];
    const workflowPath = path.join(sessionInfo.sessionDirPath, 'workflows', workflow.name);
    if (fs.existsSync(workflowPath)) {
      const wfData = logParser.parseWorkflowMeta(workflowPath);
      return res.json({ workflow: wfData, wfId: workflow.id });
    }
  }

  res.status(404).json({ error: 'Workflow not found' });
});

// GET /api/sessions/:sessionId/workflow/:wfId/subagents - list subagents for a workflow
router.get('/sessions/:sessionId/workflow/:wfId/subagents', (req, res) => {
  const { sessionId, wfId } = req.params;
  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const wfSubagentsPath = path.join(sessionInfo.sessionDirPath, 'subagents', 'workflows', `wf_${wfId}`);
  if (!fs.existsSync(wfSubagentsPath)) {
    return res.json([]);
  }

  const entries = fs.readdirSync(wfSubagentsPath, { withFileTypes: true });
  const subagents = entries
    .filter(e => e.isFile() && e.name.startsWith('agent-') && e.name.endsWith('.jsonl'))
    .map(e => ({
      id: e.name.replace('agent-', '').replace('.jsonl', ''),
      name: e.name,
      path: path.join(wfSubagentsPath, e.name)
    }));

  res.json(subagents);
});

// GET /api/sessions/:sessionId/tool-result/:callId - get tool result content
router.get('/sessions/:sessionId/tool-result/:callId', (req, res) => {
  const { sessionId, callId } = req.params;
  const sessionInfo = findSessionById(sessionId);
  if (!sessionInfo) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const toolResultPath = logParser.getToolResultPath(sessionInfo.sessionDirPath, callId);
  if (!toolResultPath) {
    return res.status(404).json({ error: 'Tool result not found' });
  }

  const content = logParser.parseToolResult(toolResultPath);
  res.json({ content });
});

module.exports = router;
