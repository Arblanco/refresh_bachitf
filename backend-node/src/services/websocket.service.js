const jwt = require('jsonwebtoken');
const { getDb } = require('../database/init');

const JWT_SECRET = process.env.JWT_SECRET || 'default-secret-change-me';

class WebSocketManager {
  constructor(wss) {
    this.wss = wss;
    this.clients = new Map(); // Map of userId -> Set of WebSocket connections
    this.setupConnectionHandler();
    this.setupHeartbeat();
  }

  setupConnectionHandler() {
    this.wss.on('connection', (ws, req) => {
      console.log('[WebSocket] New connection attempt');

      // Parse token from query string
      const url = new URL(req.url, 'ws://localhost');
      const token = url.searchParams.get('token');

      if (!token) {
        ws.close(4001, 'Authentication required');
        return;
      }

      // Verify token
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const userId = decoded.userId;

        // Verify user exists and is active
        const db = getDb();
        const user = db.prepare('SELECT id, username, role FROM users WHERE id = ? AND is_active = 1').get(userId);

        if (!user) {
          ws.close(4003, 'User not found or inactive');
          return;
        }

        // Store connection
        ws.userId = userId;
        ws.username = user.username;
        ws.role = user.role;
        ws.isAlive = true;

        if (!this.clients.has(userId)) {
          this.clients.set(userId, new Set());
        }
        this.clients.get(userId).add(ws);

        console.log(`[WebSocket] User ${user.username} connected`);

        // Send welcome message
        ws.send(JSON.stringify({
          type: 'connected',
          data: {
            message: 'Connected to Beverage Dashboard',
            userId,
            username: user.username
          }
        }));

        // Handle incoming messages
        ws.on('message', (data) => {
          this.handleMessage(ws, data);
        });

        // Handle pong for heartbeat
        ws.on('pong', () => {
          ws.isAlive = true;
        });

        // Handle close
        ws.on('close', () => {
          this.removeClient(ws);
          console.log(`[WebSocket] User ${user.username} disconnected`);
        });

        // Handle errors
        ws.on('error', (error) => {
          console.error(`[WebSocket] Error for user ${user.username}:`, error);
          this.removeClient(ws);
        });

      } catch (err) {
        console.error('[WebSocket] Authentication failed:', err.message);
        ws.close(4003, 'Invalid token');
      }
    });
  }

  setupHeartbeat() {
    // Ping clients every 30 seconds
    setInterval(() => {
      this.wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
          this.removeClient(ws);
          return ws.terminate();
        }

        ws.isAlive = false;
        ws.ping();
      });
    }, 30000);
  }

  handleMessage(ws, data) {
    try {
      const message = JSON.parse(data);
      console.log(`[WebSocket] Message from ${ws.username}:`, message.type);

      switch (message.type) {
        case 'ping':
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
          break;

        case 'subscribe':
          // Handle channel subscriptions
          ws.subscriptions = ws.subscriptions || new Set();
          if (message.channel) {
            ws.subscriptions.add(message.channel);
            ws.send(JSON.stringify({
              type: 'subscribed',
              channel: message.channel
            }));
          }
          break;

        case 'unsubscribe':
          if (ws.subscriptions && message.channel) {
            ws.subscriptions.delete(message.channel);
            ws.send(JSON.stringify({
              type: 'unsubscribed',
              channel: message.channel
            }));
          }
          break;

        case 'get_status':
          // Return current connection status
          ws.send(JSON.stringify({
            type: 'status',
            data: {
              connected: true,
              userId: ws.userId,
              subscriptions: Array.from(ws.subscriptions || [])
            }
          }));
          break;

        default:
          console.log(`[WebSocket] Unknown message type: ${message.type}`);
      }
    } catch (err) {
      console.error('[WebSocket] Error parsing message:', err);
    }
  }

  removeClient(ws) {
    if (ws.userId && this.clients.has(ws.userId)) {
      this.clients.get(ws.userId).delete(ws);
      if (this.clients.get(ws.userId).size === 0) {
        this.clients.delete(ws.userId);
      }
    }
  }

  /**
   * Send message to a specific user
   */
  sendToUser(userId, message) {
    const userClients = this.clients.get(userId);
    if (userClients) {
      const payload = JSON.stringify(message);
      userClients.forEach((ws) => {
        if (ws.readyState === 1) { // WebSocket.OPEN
          ws.send(payload);
        }
      });
    }
  }

  /**
   * Broadcast message to all connected clients
   */
  broadcast(message, excludeUserId = null) {
    const payload = JSON.stringify(message);
    this.wss.clients.forEach((ws) => {
      if (ws.readyState === 1 && ws.userId !== excludeUserId) {
        ws.send(payload);
      }
    });
  }

  /**
   * Broadcast to clients subscribed to a specific channel
   */
  broadcastToChannel(channel, message) {
    const payload = JSON.stringify(message);
    this.wss.clients.forEach((ws) => {
      if (ws.readyState === 1 && ws.subscriptions && ws.subscriptions.has(channel)) {
        ws.send(payload);
      }
    });
  }

  /**
   * Broadcast to admin users only
   */
  broadcastToAdmins(message) {
    const payload = JSON.stringify(message);
    this.wss.clients.forEach((ws) => {
      if (ws.readyState === 1 && ws.role === 'admin') {
        ws.send(payload);
      }
    });
  }

  /**
   * Send progress update for an action
   */
  sendActionProgress(userId, actionId, progress, message) {
    this.sendToUser(userId, {
      type: 'action_progress',
      data: {
        actionId,
        progress,
        message,
        timestamp: Date.now()
      }
    });
  }

  /**
   * Get count of connected clients
   */
  getConnectedCount() {
    let count = 0;
    this.clients.forEach((clients) => {
      count += clients.size;
    });
    return count;
  }

  /**
   * Get list of connected users
   */
  getConnectedUsers() {
    const users = [];
    this.wss.clients.forEach((ws) => {
      if (ws.userId) {
        users.push({
          userId: ws.userId,
          username: ws.username,
          role: ws.role
        });
      }
    });
    return users;
  }
}

module.exports = WebSocketManager;
