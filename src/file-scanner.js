const fs = require('fs');
const path = require('path');
const os = require('os');

// Auto-detect user home directory (~), with optional env override:
//   CC_PROJECTS_PATH  -> absolute path to the projects directory
//   CLAUDE_CONFIG_DIR -> the .claude config directory (projects resolved as <dir>/projects)
function resolveProjectsPath() {
  if (process.env.CC_PROJECTS_PATH) {
    return process.env.CC_PROJECTS_PATH;
  }
  const claudeDir = process.env.CLAUDE_CONFIG_DIR
    || path.join(os.homedir(), '.claude');
  return path.join(claudeDir, 'projects');
}

const PROJECTS_PATH = resolveProjectsPath();

function scanProjects() {
  if (!fs.existsSync(PROJECTS_PATH)) {
    return [];
  }

  const projects = fs.readdirSync(PROJECTS_PATH, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => {
      const projectPath = path.join(PROJECTS_PATH, entry.name);
      return {
        name: entry.name,
        path: projectPath,
        sessions: scanSessions(projectPath)
      };
    });

  return projects;
}

function scanSessions(projectPath) {
  if (!fs.existsSync(projectPath)) {
    return [];
  }

  const entries = fs.readdirSync(projectPath, { withFileTypes: true });
  const jsonlFiles = entries.filter(e => e.isFile() && e.name.endsWith('.jsonl'));
  const directories = entries.filter(e => e.isDirectory());

  const sessions = [];

  for (const jsonlFile of jsonlFiles) {
    const uuid = jsonlFile.name.replace('.jsonl', '');
    const sessionDir = directories.find(d => d.name === uuid);

    if (sessionDir) {
      const mainLogPath = path.join(projectPath, jsonlFile.name);
      const sessionDirPath = path.join(projectPath, sessionDir.name);
      const stats = fs.statSync(mainLogPath);

      sessions.push({
        uuid,
        path: sessionDirPath,
        mainLogSize: stats.size,
        timestamp: stats.mtime.toISOString(),
        subagentCount: countSubagents(sessionDirPath),
        workflowCount: countWorkflows(sessionDirPath)
      });
    }
  }

  return sessions.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

function countSubagents(sessionDirPath) {
  const subagentsPath = path.join(sessionDirPath, 'subagents');
  if (!fs.existsSync(subagentsPath)) {
    return 0;
  }

  const entries = fs.readdirSync(subagentsPath, { withFileTypes: true });
  return entries.filter(e => e.isFile() && e.name.startsWith('agent-') && e.name.endsWith('.jsonl')).length;
}

function countWorkflows(sessionDirPath) {
  const workflowsPath = path.join(sessionDirPath, 'workflows');
  if (!fs.existsSync(workflowsPath)) {
    return 0;
  }

  const entries = fs.readdirSync(workflowsPath, { withFileTypes: true });
  return entries.filter(e => e.isFile() && e.name.startsWith('wf_') && e.name.endsWith('.json')).length;
}

function getProject(projectName) {
  const projectPath = path.join(PROJECTS_PATH, projectName);
  if (!fs.existsSync(projectPath)) {
    return null;
  }

  return {
    name: projectName,
    path: projectPath,
    sessions: scanSessions(projectPath)
  };
}

function getSession(projectName, sessionId) {
  const projectPath = path.join(PROJECTS_PATH, projectName);
  if (!fs.existsSync(projectPath)) {
    return null;
  }

  const mainLogPath = path.join(projectPath, `${sessionId}.jsonl`);
  const sessionDirPath = path.join(projectPath, sessionId);

  if (!fs.existsSync(mainLogPath) || !fs.existsSync(sessionDirPath)) {
    return null;
  }

  const stats = fs.statSync(mainLogPath);

  return {
    uuid: sessionId,
    projectName,
    projectPath,
    mainLogPath,
    sessionDirPath,
    mainLogSize: stats.size,
    timestamp: stats.mtime.toISOString(),
    subagentCount: countSubagents(sessionDirPath),
    workflowCount: countWorkflows(sessionDirPath)
  };
}

module.exports = {
  PROJECTS_PATH,
  scanProjects,
  getProject,
  getSession
};
