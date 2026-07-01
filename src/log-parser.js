const fs = require('fs');
const path = require('path');

function parseJSONL(filePath) {
  if (!fs.existsSync(filePath)) {
    return [];
  }

  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(line => line.trim());

  const events = [];
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      events.push(event);
    } catch (e) {
      // Skip malformed lines
    }
  }

  return events;
}

function parseMainSession(jsonlPath) {
  return parseJSONL(jsonlPath);
}

function parseSubagent(jsonlPath) {
  return parseJSONL(jsonlPath);
}

function parseWorkflowMeta(jsonPath) {
  if (!fs.existsSync(jsonPath)) {
    return null;
  }

  try {
    const content = fs.readFileSync(jsonPath, 'utf-8');
    return JSON.parse(content);
  } catch (e) {
    return null;
  }
}

function parseToolResult(txtPath) {
  if (!fs.existsSync(txtPath)) {
    return null;
  }

  return fs.readFileSync(txtPath, 'utf-8');
}

// Read subagent meta.json (agentType, description) given the .jsonl path or directory
function getSubagentMeta(jsonlPath) {
  const metaPath = jsonlPath.replace(/\.jsonl$/, '.meta.json');
  if (!fs.existsSync(metaPath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  } catch (e) {
    return null;
  }
}

// Cheaply read the first available `timestamp` from a JSONL log without parsing
// the whole file. Used by list endpoints to show a "start time" per item.
// Reads sequentially in chunks and stops as soon as a parsed line carries a timestamp.
function peekFirstTimestamp(filePath) {
  if (!fs.existsSync(filePath)) return null;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch (e) {
    return null;
  }
  try {
    const buf = Buffer.alloc(65536);
    let leftover = '';
    let totalRead = 0;
    const MAX = 10 * 1024 * 1024; // safety cap: don't scan more than 10MB looking for a timestamp
    while (totalRead < MAX) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      totalRead += n;
      leftover += buf.toString('utf-8', 0, n);
      const parts = leftover.split('\n');
      leftover = parts.pop(); // keep possible partial trailing line for next iteration
      for (const line of parts) {
        if (!line.trim()) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.timestamp) return ev.timestamp;
        } catch (e) {
          // skip malformed line
        }
      }
    }
    // flush the final partial line
    if (leftover && leftover.trim()) {
      try {
        const ev = JSON.parse(leftover);
        if (ev.timestamp) return ev.timestamp;
      } catch (e) {
        // ignore
      }
    }
    return null;
  } catch (e) {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function listSubagents(sessionDirPath) {
  const subagentsPath = path.join(sessionDirPath, 'subagents');
  if (!fs.existsSync(subagentsPath)) {
    return [];
  }

  const entries = fs.readdirSync(subagentsPath, { withFileTypes: true });
  return entries
    .filter(e => e.isFile() && e.name.startsWith('agent-') && e.name.endsWith('.jsonl'))
    .map(e => {
      const idMatch = e.name.replace('.jsonl', '').replace(/^agent-/, '');
      return {
        id: idMatch,
        name: e.name,
        path: path.join(subagentsPath, e.name)
      };
    });
}

function listWorkflows(sessionDirPath) {
  const workflowsPath = path.join(sessionDirPath, 'workflows');
  if (!fs.existsSync(workflowsPath)) {
    return [];
  }

  const entries = fs.readdirSync(workflowsPath, { withFileTypes: true });
  return entries
    .filter(e => e.isFile() && e.name.startsWith('wf_') && e.name.endsWith('.json'))
    .map(e => {
      const idMatch = e.name.replace('.json', '').replace(/^wf_/, '');
      return {
        id: idMatch,
        name: e.name,
        path: path.join(workflowsPath, e.name)
      };
    });
}

function getWorkflowSubagentPath(sessionDirPath, wfId, agentId) {
  const subagentPath = path.join(sessionDirPath, 'subagents', 'workflows', `wf_${wfId}`, `agent-${agentId}.jsonl`);
  return fs.existsSync(subagentPath) ? subagentPath : null;
}

function getToolResultPath(sessionDirPath, callId) {
  const toolResultPath = path.join(sessionDirPath, 'tool-results', `call_${callId}.txt`);
  return fs.existsSync(toolResultPath) ? toolResultPath : null;
}

module.exports = {
  parseMainSession,
  parseSubagent,
  parseWorkflowMeta,
  parseToolResult,
  listSubagents,
  listWorkflows,
  getWorkflowSubagentPath,
  getToolResultPath,
  getSubagentMeta,
  peekFirstTimestamp
};
