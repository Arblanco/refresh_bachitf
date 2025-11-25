require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const authRoutes = require('./routes/auth.routes');
const beverageRoutes = require('./routes/beverage.routes');
const actionRoutes = require('./routes/action.routes');
const { authenticateToken } = require('./middleware/auth.middleware');
const { initDatabase } = require('./database/init');
const WebSocketManager = require('./services/websocket.service');

const app = express();
const server = http.createServer(app);

// Initialize WebSocket server
const wss = new WebSocket.Server({ server, path: '/ws' });
const wsManager = new WebSocketManager(wss);

// Make wsManager available to routes
app.set('wsManager', wsManager);

// Middleware
app.use(cors({
  origin: ['http://localhost:5500', 'http://127.0.0.1:5500', 'http://localhost:3000'],
  credentials: true
}));
app.use(express.json());
app.use(express.static(path.join(__dirname, '../../frontend')));

// Request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/beverages', authenticateToken, beverageRoutes);
app.use('/api/actions', authenticateToken, actionRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Serve frontend
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../../frontend/index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    error: {
      message: err.message || 'Internal server error',
      code: err.code || 'INTERNAL_ERROR'
    }
  });
});

// Initialize database and start server
const PORT = process.env.PORT || 3000;

initDatabase()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`
╔════════════════════════════════════════════════════════════╗
║         🥤 Beverage Dashboard Backend Server 🥤            ║
╠════════════════════════════════════════════════════════════╣
║  Server running on: http://localhost:${PORT}                  ║
║  WebSocket endpoint: ws://localhost:${PORT}/ws                ║
║  Environment: ${process.env.NODE_ENV || 'development'}                            ║
╚════════════════════════════════════════════════════════════╝
      `);
    });
  })
  .catch(err => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });

module.exports = { app, server };
