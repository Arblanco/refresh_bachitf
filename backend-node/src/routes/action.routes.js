const express = require('express');
const router = express.Router();
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../database/init');
const { validateActionToken, requireAdmin } = require('../middleware/auth.middleware');

const PYTHON_API_URL = process.env.PYTHON_API_URL || 'http://localhost:8000';

/**
 * GET /api/actions
 * Get action logs
 */
router.get('/', (req, res) => {
  try {
    const { status, limit = 20 } = req.query;
    const db = getDb();

    let query = 'SELECT * FROM action_logs WHERE user_id = ?';
    const params = [req.user.id];

    // Admins can see all logs
    if (req.user.role === 'admin') {
      query = 'SELECT * FROM action_logs WHERE 1=1';
      params.length = 0;
    }

    if (status) {
      query += params.length ? ' AND status = ?' : ' AND status = ?';
      params.push(status);
    }

    query += ' ORDER BY started_at DESC LIMIT ?';
    params.push(parseInt(limit));

    const logs = db.prepare(query).all(...params);

    res.json({ logs });
  } catch (error) {
    console.error('Error fetching action logs:', error);
    res.status(500).json({
      error: {
        message: 'Failed to fetch action logs',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * GET /api/actions/:id
 * Get a specific action log
 */
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    let log = db.prepare('SELECT * FROM action_logs WHERE id = ?').get(req.params.id);

    if (!log) {
      return res.status(404).json({
        error: {
          message: 'Action log not found',
          code: 'NOT_FOUND'
        }
      });
    }

    // Non-admins can only see their own logs
    if (req.user.role !== 'admin' && log.user_id !== req.user.id) {
      return res.status(403).json({
        error: {
          message: 'Access denied',
          code: 'ACCESS_DENIED'
        }
      });
    }

    res.json({ log });
  } catch (error) {
    res.status(500).json({
      error: {
        message: 'Failed to fetch action log',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * POST /api/actions/execute
 * Execute a system action (requires action token)
 */
router.post('/execute', validateActionToken, async (req, res) => {
  const db = getDb();
  const actionId = uuidv4();
  const wsManager = req.app.get('wsManager');

  try {
    const { actionType, resourceId } = req.actionToken;
    const { parameters } = req.body;

    // Create action log
    db.prepare(`
      INSERT INTO action_logs (id, user_id, action_type, action_token, status, command)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `).run(actionId, req.user.id, actionType, req.actionToken.id, JSON.stringify(parameters || {}));

    // Notify start via WebSocket
    if (wsManager) {
      wsManager.sendToUser(req.user.id, {
        type: 'action_started',
        data: {
          actionId,
          actionType,
          status: 'pending'
        }
      });
    }

    // Update status to running
    db.prepare('UPDATE action_logs SET status = ? WHERE id = ?').run('running', actionId);

    // Notify running status
    if (wsManager) {
      wsManager.sendToUser(req.user.id, {
        type: 'action_progress',
        data: {
          actionId,
          status: 'running',
          message: 'Executing action...'
        }
      });
    }

    // Call Python API
    const pythonResponse = await axios.post(`${PYTHON_API_URL}/execute`, {
      action_type: actionType,
      resource_id: resourceId,
      parameters: parameters || {},
      action_id: actionId,
      user_id: req.user.id
    }, {
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': process.env.INTERNAL_API_TOKEN || 'internal-token'
      },
      timeout: 30000
    });

    // Update action log with success
    db.prepare(`
      UPDATE action_logs
      SET status = 'completed', output = ?, completed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(JSON.stringify(pythonResponse.data), actionId);

    // Notify completion via WebSocket
    if (wsManager) {
      wsManager.sendToUser(req.user.id, {
        type: 'action_completed',
        data: {
          actionId,
          actionType,
          status: 'completed',
          result: pythonResponse.data
        }
      });
    }

    res.json({
      message: 'Action executed successfully',
      actionId,
      result: pythonResponse.data
    });
  } catch (error) {
    console.error('Action execution error:', error);

    // Update action log with error
    const errorMessage = error.response?.data?.detail || error.message;
    db.prepare(`
      UPDATE action_logs
      SET status = 'failed', error = ?, completed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(errorMessage, actionId);

    // Notify failure via WebSocket
    if (wsManager) {
      wsManager.sendToUser(req.user.id, {
        type: 'action_failed',
        data: {
          actionId,
          status: 'failed',
          error: errorMessage
        }
      });
    }

    res.status(500).json({
      error: {
        message: 'Action execution failed',
        code: 'EXECUTION_FAILED',
        details: errorMessage
      },
      actionId
    });
  }
});

/**
 * POST /api/actions/execute-async
 * Execute a system action asynchronously (for long-running operations)
 */
router.post('/execute-async', validateActionToken, async (req, res) => {
  const db = getDb();
  const actionId = uuidv4();
  const wsManager = req.app.get('wsManager');

  try {
    const { actionType, resourceId } = req.actionToken;
    const { parameters } = req.body;

    // Create action log
    db.prepare(`
      INSERT INTO action_logs (id, user_id, action_type, action_token, status, command)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `).run(actionId, req.user.id, actionType, req.actionToken.id, JSON.stringify(parameters || {}));

    // Return immediately with action ID
    res.json({
      message: 'Action queued for execution',
      actionId,
      status: 'pending'
    });

    // Execute asynchronously
    executeActionAsync(actionId, actionType, resourceId, parameters, req.user.id, wsManager, db);
  } catch (error) {
    console.error('Action queue error:', error);
    res.status(500).json({
      error: {
        message: 'Failed to queue action',
        code: 'QUEUE_FAILED'
      }
    });
  }
});

/**
 * POST /api/actions/sync-inventory
 * Quick action: Sync inventory (requires action token)
 */
router.post('/sync-inventory', validateActionToken, async (req, res) => {
  if (req.actionToken.actionType !== 'sync_inventory') {
    return res.status(403).json({
      error: {
        message: 'Invalid action token for this operation',
        code: 'INVALID_ACTION_TYPE'
      }
    });
  }

  const db = getDb();
  const actionId = uuidv4();
  const wsManager = req.app.get('wsManager');

  try {
    // Log the action
    db.prepare(`
      INSERT INTO action_logs (id, user_id, action_type, action_token, status)
      VALUES (?, ?, 'sync_inventory', ?, 'running')
    `).run(actionId, req.user.id, req.actionToken.id);

    // Call Python API for inventory sync
    const response = await axios.post(`${PYTHON_API_URL}/sync-inventory`, {
      action_id: actionId
    }, {
      headers: { 'X-Internal-Token': process.env.INTERNAL_API_TOKEN || 'internal-token' }
    });

    db.prepare(`
      UPDATE action_logs
      SET status = 'completed', output = ?, completed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(JSON.stringify(response.data), actionId);

    if (wsManager) {
      wsManager.broadcast({
        type: 'inventory_synced',
        data: response.data
      });
    }

    res.json({
      message: 'Inventory sync completed',
      actionId,
      result: response.data
    });
  } catch (error) {
    db.prepare(`
      UPDATE action_logs SET status = 'failed', error = ? WHERE id = ?
    `).run(error.message, actionId);

    res.status(500).json({
      error: {
        message: 'Inventory sync failed',
        code: 'SYNC_FAILED'
      }
    });
  }
});

/**
 * POST /api/actions/backup
 * Create database backup (admin only, requires action token)
 */
router.post('/backup', requireAdmin, validateActionToken, async (req, res) => {
  if (req.actionToken.actionType !== 'backup_database') {
    return res.status(403).json({
      error: {
        message: 'Invalid action token for backup operation',
        code: 'INVALID_ACTION_TYPE'
      }
    });
  }

  const db = getDb();
  const actionId = uuidv4();

  try {
    db.prepare(`
      INSERT INTO action_logs (id, user_id, action_type, status)
      VALUES (?, ?, 'backup_database', 'running')
    `).run(actionId, req.user.id);

    const response = await axios.post(`${PYTHON_API_URL}/backup`, {
      action_id: actionId
    }, {
      headers: { 'X-Internal-Token': process.env.INTERNAL_API_TOKEN || 'internal-token' }
    });

    db.prepare(`
      UPDATE action_logs
      SET status = 'completed', output = ?, completed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(JSON.stringify(response.data), actionId);

    res.json({
      message: 'Backup created successfully',
      actionId,
      result: response.data
    });
  } catch (error) {
    db.prepare(`
      UPDATE action_logs SET status = 'failed', error = ? WHERE id = ?
    `).run(error.message, actionId);

    res.status(500).json({
      error: {
        message: 'Backup failed',
        code: 'BACKUP_FAILED'
      }
    });
  }
});

// Helper function for async execution
async function executeActionAsync(actionId, actionType, resourceId, parameters, userId, wsManager, db) {
  try {
    // Update to running
    db.prepare('UPDATE action_logs SET status = ? WHERE id = ?').run('running', actionId);

    if (wsManager) {
      wsManager.sendToUser(userId, {
        type: 'action_progress',
        data: { actionId, status: 'running', progress: 0 }
      });
    }

    // Call Python API
    const response = await axios.post(`${PYTHON_API_URL}/execute-async`, {
      action_type: actionType,
      resource_id: resourceId,
      parameters,
      action_id: actionId,
      user_id: userId
    }, {
      headers: { 'X-Internal-Token': process.env.INTERNAL_API_TOKEN || 'internal-token' },
      timeout: 300000 // 5 minutes for long operations
    });

    db.prepare(`
      UPDATE action_logs
      SET status = 'completed', output = ?, completed_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(JSON.stringify(response.data), actionId);

    if (wsManager) {
      wsManager.sendToUser(userId, {
        type: 'action_completed',
        data: { actionId, status: 'completed', result: response.data }
      });
    }
  } catch (error) {
    db.prepare(`
      UPDATE action_logs SET status = 'failed', error = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(error.message, actionId);

    if (wsManager) {
      wsManager.sendToUser(userId, {
        type: 'action_failed',
        data: { actionId, status: 'failed', error: error.message }
      });
    }
  }
}

module.exports = router;
