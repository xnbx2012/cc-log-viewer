const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = 23825;

// Middleware
app.use(cors());
app.use(express.json());

// Hot-reload helper: reload router on every request during development
app.use('/api', (req, res, next) => {
  // Clear require cache for router and its dependencies
  const routerPath = require.resolve('./src/router');
  const baseDir = path.dirname(routerPath);

  Object.keys(require.cache).forEach(key => {
    if (key.startsWith(baseDir) || key === routerPath) {
      delete require.cache[key];
    }
  });

  const router = require('./src/router');
  return router(req, res, next);
});

// Serve static files from public/
app.use(express.static(path.join(__dirname, 'public')));

// Fallback to index.html for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`Claude Code Log Viewer server running at http://localhost:${PORT}`);
});
