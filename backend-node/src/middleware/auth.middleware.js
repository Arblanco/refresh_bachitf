const jwt = require('jsonwebtoken');
const { getDb } = require('../database/init');

const JWT_SECRET = process.env.JWT_SECRET || 'default-secret-change-me';
const ACTION_TOKEN_SECRET = process.env.ACTION_TOKEN_SECRET || 'action-secret-change-me';

/**
 * Middleware to authenticate JWT access tokens
 */
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    return res.status(401).json({
      error: {
        message: 'Access token required',
        code: 'TOKEN_REQUIRED'
      }
    });
  }

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({
          error: {
            message: 'Token expired',
            code: 'TOKEN_EXPIRED'
          }
        });
      }
      return res.status(403).json({
        error: {
          message: 'Invalid token',
          code: 'TOKEN_INVALID'
        }
      });
    }

    // Verify user still exists and is active
    const db = getDb();
    const user = db.prepare('SELECT id, username, role, is_active FROM users WHERE id = ?').get(decoded.userId);

    if (!user) {
      return res.status(403).json({
        error: {
          message: 'User not found',
          code: 'USER_NOT_FOUND'
        }
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        error: {
          message: 'User account is disabled',
          code: 'USER_DISABLED'
        }
      });
    }

    req.user = {
      id: user.id,
      username: user.username,
      role: user.role
    };

    next();
  });
}

/**
 * Middleware to check if user has admin role
 */
function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({
      error: {
        message: 'Admin access required',
        code: 'ADMIN_REQUIRED'
      }
    });
  }
  next();
}

/**
 * Middleware to validate action tokens for system operations
 * Action tokens are single-use tokens that authorize specific actions
 */
function validateActionToken(req, res, next) {
  const actionToken = req.headers['x-action-token'];

  if (!actionToken) {
    return res.status(401).json({
      error: {
        message: 'Action token required for this operation',
        code: 'ACTION_TOKEN_REQUIRED'
      }
    });
  }

  try {
    // Verify the JWT action token
    const decoded = jwt.verify(actionToken, ACTION_TOKEN_SECRET);

    // Check if token exists in database and hasn't been used
    const db = getDb();
    const bcrypt = require('bcryptjs');

    const storedToken = db.prepare(`
      SELECT * FROM action_tokens
      WHERE id = ? AND user_id = ? AND is_used = 0 AND expires_at > datetime('now')
    `).get(decoded.tokenId, req.user.id);

    if (!storedToken) {
      return res.status(403).json({
        error: {
          message: 'Action token invalid, expired, or already used',
          code: 'ACTION_TOKEN_INVALID'
        }
      });
    }

    // Verify action type matches
    if (storedToken.action_type !== decoded.actionType) {
      return res.status(403).json({
        error: {
          message: 'Action token not authorized for this operation',
          code: 'ACTION_TYPE_MISMATCH'
        }
      });
    }

    // Mark token as used
    db.prepare('UPDATE action_tokens SET is_used = 1 WHERE id = ?').run(storedToken.id);

    req.actionToken = {
      id: storedToken.id,
      actionType: storedToken.action_type,
      resourceId: storedToken.resource_id
    };

    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        error: {
          message: 'Action token expired',
          code: 'ACTION_TOKEN_EXPIRED'
        }
      });
    }
    return res.status(403).json({
      error: {
        message: 'Invalid action token',
        code: 'ACTION_TOKEN_INVALID'
      }
    });
  }
}

module.exports = {
  authenticateToken,
  requireAdmin,
  validateActionToken
};
