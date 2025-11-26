const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../database/init');
const { authenticateToken } = require('../middleware/auth.middleware');

const JWT_SECRET = process.env.JWT_SECRET || 'default-secret-change-me';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'refresh-secret-change-me';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';
const JWT_REFRESH_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
const ACTION_TOKEN_SECRET = process.env.ACTION_TOKEN_SECRET || 'action-secret-change-me';
const ACTION_TOKEN_EXPIRES_IN = process.env.ACTION_TOKEN_EXPIRES_IN || '5m';
const TWOFA_SECRET = process.env.TWOFA_SECRET || '2fa-secret-change-me';
const TWOFA_EXPIRES_IN = 300; // 5 minutes in seconds

// In-memory store for 2FA codes (in production, use Redis or database)
const twofaCodes = new Map();

/**
 * Generate a 6-digit 2FA code
 */
function generate2FACode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

/**
 * Send 2FA code via email (simulated)
 */
async function send2FAEmail(email, code) {
  // In production, use nodemailer or similar
  console.log(`
  ╔════════════════════════════════════════════════════════════╗
  ║           2FA CODE (Simulated Email)                       ║
  ╠════════════════════════════════════════════════════════════╣
  ║  To: ${email.padEnd(50)}║
  ║  Code: ${code}                                            ║
  ║  Expires in: 5 minutes                                     ║
  ╚════════════════════════════════════════════════════════════╝
  `);
  return true;
}

/**
 * POST /api/auth/register
 * Register a new user
 */
router.post('/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({
        error: {
          message: 'Username, email and password are required',
          code: 'MISSING_FIELDS'
        }
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        error: {
          message: 'Password must be at least 8 characters',
          code: 'PASSWORD_TOO_SHORT'
        }
      });
    }

    const db = getDb();

    // Check if user already exists
    const existingUser = db.prepare(
      'SELECT id FROM users WHERE username = ? OR email = ?'
    ).get(username, email);

    if (existingUser) {
      return res.status(409).json({
        error: {
          message: 'Username or email already exists',
          code: 'USER_EXISTS'
        }
      });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 12);
    const userId = uuidv4();

    // Insert user
    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role)
      VALUES (?, ?, ?, ?, 'user')
    `).run(userId, username, email, passwordHash);

    // Generate tokens
    const accessToken = generateAccessToken(userId, username, 'user');
    const refreshToken = await generateRefreshToken(userId);

    res.status(201).json({
      message: 'User registered successfully',
      user: {
        id: userId,
        username,
        email,
        role: 'user'
      },
      tokens: {
        accessToken,
        refreshToken,
        expiresIn: JWT_EXPIRES_IN
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      error: {
        message: 'Failed to register user',
        code: 'REGISTRATION_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/login
 * Login with username/email and password - triggers 2FA
 */
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        error: {
          message: 'Username and password are required',
          code: 'MISSING_CREDENTIALS'
        }
      });
    }

    const db = getDb();

    // Find user by username or email
    const user = db.prepare(
      'SELECT * FROM users WHERE username = ? OR email = ?'
    ).get(username, username);

    if (!user) {
      return res.status(401).json({
        error: {
          message: 'Invalid credentials',
          code: 'INVALID_CREDENTIALS'
        }
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        error: {
          message: 'Account is disabled',
          code: 'ACCOUNT_DISABLED'
        }
      });
    }

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.password_hash);

    if (!isValidPassword) {
      return res.status(401).json({
        error: {
          message: 'Invalid credentials',
          code: 'INVALID_CREDENTIALS'
        }
      });
    }

    // Generate 2FA code and temporary token
    const code = generate2FACode();
    const tempToken = jwt.sign(
      { userId: user.id, type: 'login_2fa' },
      TWOFA_SECRET,
      { expiresIn: `${TWOFA_EXPIRES_IN}s` }
    );

    // Store 2FA code
    twofaCodes.set(tempToken, {
      code,
      userId: user.id,
      email: user.email,
      expiresAt: Date.now() + (TWOFA_EXPIRES_IN * 1000),
      attempts: 0
    });

    // Send code via email
    await send2FAEmail(user.email, code);

    res.json({
      requires2FA: true,
      tempToken,
      email: user.email,
      userId: user.id,
      message: '2FA code sent to your email'
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      error: {
        message: 'Login failed',
        code: 'LOGIN_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/verify-2fa
 * Verify 2FA code and complete login
 */
router.post('/verify-2fa', async (req, res) => {
  try {
    const { tempToken, code } = req.body;

    if (!tempToken || !code) {
      return res.status(400).json({
        error: {
          message: 'Temporary token and code are required',
          code: 'MISSING_FIELDS'
        }
      });
    }

    // Verify temp token
    let decoded;
    try {
      decoded = jwt.verify(tempToken, TWOFA_SECRET);
    } catch (err) {
      return res.status(401).json({
        error: {
          message: '2FA session expired. Please login again.',
          code: 'TWOFA_EXPIRED'
        }
      });
    }

    // Check stored code
    const stored = twofaCodes.get(tempToken);
    if (!stored) {
      return res.status(401).json({
        error: {
          message: '2FA session not found. Please login again.',
          code: 'TWOFA_NOT_FOUND'
        }
      });
    }

    if (Date.now() > stored.expiresAt) {
      twofaCodes.delete(tempToken);
      return res.status(401).json({
        error: {
          message: '2FA code expired. Please login again.',
          code: 'TWOFA_EXPIRED'
        }
      });
    }

    // Check attempts
    if (stored.attempts >= 3) {
      twofaCodes.delete(tempToken);
      return res.status(429).json({
        error: {
          message: 'Too many failed attempts. Please login again.',
          code: 'TOO_MANY_ATTEMPTS'
        }
      });
    }

    // Verify code
    if (stored.code !== code) {
      stored.attempts++;
      return res.status(401).json({
        error: {
          message: 'Invalid 2FA code',
          code: 'INVALID_CODE'
        }
      });
    }

    // Code valid, delete from store
    twofaCodes.delete(tempToken);

    // Get user
    const db = getDb();
    const user = db.prepare(
      'SELECT id, username, email, role FROM users WHERE id = ?'
    ).get(stored.userId);

    if (!user) {
      return res.status(404).json({
        error: {
          message: 'User not found',
          code: 'USER_NOT_FOUND'
        }
      });
    }

    // Generate tokens
    const accessToken = generateAccessToken(user.id, user.username, user.role);
    const refreshToken = await generateRefreshToken(user.id);

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role
      },
      tokens: {
        accessToken,
        refreshToken,
        expiresIn: JWT_EXPIRES_IN
      }
    });
  } catch (error) {
    console.error('2FA verification error:', error);
    res.status(500).json({
      error: {
        message: '2FA verification failed',
        code: 'TWOFA_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/resend-2fa
 * Resend 2FA code
 */
router.post('/resend-2fa', async (req, res) => {
  try {
    const { tempToken } = req.body;

    if (!tempToken) {
      return res.status(400).json({
        error: {
          message: 'Temporary token required',
          code: 'MISSING_TOKEN'
        }
      });
    }

    // Verify temp token
    let decoded;
    try {
      decoded = jwt.verify(tempToken, TWOFA_SECRET);
    } catch (err) {
      return res.status(401).json({
        error: {
          message: '2FA session expired. Please login again.',
          code: 'TWOFA_EXPIRED'
        }
      });
    }

    // Check stored session
    const stored = twofaCodes.get(tempToken);
    if (!stored) {
      return res.status(401).json({
        error: {
          message: '2FA session not found. Please login again.',
          code: 'TWOFA_NOT_FOUND'
        }
      });
    }

    // Generate new code
    const newCode = generate2FACode();
    stored.code = newCode;
    stored.expiresAt = Date.now() + (TWOFA_EXPIRES_IN * 1000);
    stored.attempts = 0;

    // Send new code
    await send2FAEmail(stored.email, newCode);

    res.json({
      message: '2FA code resent successfully',
      email: stored.email
    });
  } catch (error) {
    console.error('Resend 2FA error:', error);
    res.status(500).json({
      error: {
        message: 'Failed to resend 2FA code',
        code: 'RESEND_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/request-action-2fa
 * Request 2FA code for a sensitive action
 */
router.post('/request-action-2fa', authenticateToken, async (req, res) => {
  try {
    const { actionType, resourceId } = req.body;
    const db = getDb();

    // Get user email
    const user = db.prepare('SELECT email FROM users WHERE id = ?').get(req.user.id);
    if (!user) {
      return res.status(404).json({
        error: {
          message: 'User not found',
          code: 'USER_NOT_FOUND'
        }
      });
    }

    // Generate 2FA code
    const code = generate2FACode();
    const tempToken = jwt.sign(
      { userId: req.user.id, actionType, resourceId, type: 'action_2fa' },
      TWOFA_SECRET,
      { expiresIn: `${TWOFA_EXPIRES_IN}s` }
    );

    // Store code
    twofaCodes.set(tempToken, {
      code,
      userId: req.user.id,
      email: user.email,
      actionType,
      resourceId,
      expiresAt: Date.now() + (TWOFA_EXPIRES_IN * 1000),
      attempts: 0
    });

    // Send code
    await send2FAEmail(user.email, code);

    res.json({
      tempToken,
      email: user.email,
      message: '2FA code sent for action verification'
    });
  } catch (error) {
    console.error('Request action 2FA error:', error);
    res.status(500).json({
      error: {
        message: 'Failed to request 2FA code',
        code: 'REQUEST_2FA_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/verify-action-2fa
 * Verify 2FA code for an action and return action token
 */
router.post('/verify-action-2fa', authenticateToken, async (req, res) => {
  try {
    const { actionType, code, resourceId } = req.body;

    if (!code) {
      return res.status(400).json({
        error: {
          message: 'Code is required',
          code: 'MISSING_CODE'
        }
      });
    }

    // Find matching 2FA entry
    let found = null;
    let foundToken = null;
    for (const [token, data] of twofaCodes) {
      if (data.userId === req.user.id &&
          data.actionType === actionType &&
          data.type === 'action_2fa') {
        found = data;
        foundToken = token;
        break;
      }
    }

    if (!found) {
      return res.status(401).json({
        error: {
          message: '2FA session not found. Please request a new code.',
          code: 'TWOFA_NOT_FOUND'
        }
      });
    }

    if (Date.now() > found.expiresAt) {
      twofaCodes.delete(foundToken);
      return res.status(401).json({
        error: {
          message: '2FA code expired. Please request a new code.',
          code: 'TWOFA_EXPIRED'
        }
      });
    }

    if (found.attempts >= 3) {
      twofaCodes.delete(foundToken);
      return res.status(429).json({
        error: {
          message: 'Too many failed attempts. Please request a new code.',
          code: 'TOO_MANY_ATTEMPTS'
        }
      });
    }

    if (found.code !== code) {
      found.attempts++;
      return res.status(401).json({
        error: {
          message: 'Invalid 2FA code',
          code: 'INVALID_CODE'
        }
      });
    }

    // Code valid, delete from store
    twofaCodes.delete(foundToken);

    // Generate action token
    const tokenId = uuidv4();
    const actionToken = jwt.sign(
      {
        tokenId,
        userId: req.user.id,
        actionType,
        resourceId: resourceId || null,
        verified2FA: true
      },
      ACTION_TOKEN_SECRET,
      { expiresIn: ACTION_TOKEN_EXPIRES_IN }
    );

    res.json({
      actionToken,
      message: '2FA verified, action token generated',
      expiresIn: ACTION_TOKEN_EXPIRES_IN
    });
  } catch (error) {
    console.error('Verify action 2FA error:', error);
    res.status(500).json({
      error: {
        message: '2FA verification failed',
        code: 'VERIFY_2FA_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/refresh
 * Refresh access token using refresh token
 */
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        error: {
          message: 'Refresh token required',
          code: 'REFRESH_TOKEN_REQUIRED'
        }
      });
    }

    // Verify refresh token
    let decoded;
    try {
      decoded = jwt.verify(refreshToken, JWT_REFRESH_SECRET);
    } catch (err) {
      return res.status(401).json({
        error: {
          message: 'Invalid or expired refresh token',
          code: 'INVALID_REFRESH_TOKEN'
        }
      });
    }

    const db = getDb();

    // Check if refresh token exists and is valid
    const storedToken = db.prepare(`
      SELECT rt.*, u.username, u.role, u.is_active
      FROM refresh_tokens rt
      JOIN users u ON rt.user_id = u.id
      WHERE rt.user_id = ? AND rt.expires_at > datetime('now')
      ORDER BY rt.created_at DESC
      LIMIT 1
    `).get(decoded.userId);

    if (!storedToken) {
      return res.status(401).json({
        error: {
          message: 'Refresh token not found or expired',
          code: 'REFRESH_TOKEN_INVALID'
        }
      });
    }

    if (!storedToken.is_active) {
      return res.status(403).json({
        error: {
          message: 'Account is disabled',
          code: 'ACCOUNT_DISABLED'
        }
      });
    }

    // Generate new access token
    const accessToken = generateAccessToken(
      storedToken.user_id,
      storedToken.username,
      storedToken.role
    );

    res.json({
      tokens: {
        accessToken,
        expiresIn: JWT_EXPIRES_IN
      }
    });
  } catch (error) {
    console.error('Token refresh error:', error);
    res.status(500).json({
      error: {
        message: 'Failed to refresh token',
        code: 'REFRESH_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/logout
 * Invalidate refresh tokens
 */
router.post('/logout', authenticateToken, (req, res) => {
  try {
    const db = getDb();

    // Delete all refresh tokens for user
    db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(req.user.id);

    // Clear any pending 2FA codes
    for (const [token, data] of twofaCodes) {
      if (data.userId === req.user.id) {
        twofaCodes.delete(token);
      }
    }

    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      error: {
        message: 'Logout failed',
        code: 'LOGOUT_FAILED'
      }
    });
  }
});

/**
 * POST /api/auth/action-token
 * Generate an action token for secure system operations
 */
router.post('/action-token', authenticateToken, async (req, res) => {
  try {
    const { actionType, resourceId } = req.body;

    const validActionTypes = [
      'sync_inventory',
      'backup_database',
      'export_report',
      'update_prices',
      'system_check',
      'start_refresh',
      'restore_snapshot',
      'emergency_stop'
    ];

    if (!actionType || !validActionTypes.includes(actionType)) {
      return res.status(400).json({
        error: {
          message: `Invalid action type. Valid types: ${validActionTypes.join(', ')}`,
          code: 'INVALID_ACTION_TYPE'
        }
      });
    }

    const db = getDb();
    const tokenId = uuidv4();

    // Calculate expiration
    const expiresInMs = parseTimeToMs(ACTION_TOKEN_EXPIRES_IN);
    const expiresAt = new Date(Date.now() + expiresInMs);

    // Create action token JWT
    const actionToken = jwt.sign(
      {
        tokenId,
        userId: req.user.id,
        actionType,
        resourceId: resourceId || null
      },
      ACTION_TOKEN_SECRET,
      { expiresIn: ACTION_TOKEN_EXPIRES_IN }
    );

    // Hash and store token
    const tokenHash = await bcrypt.hash(actionToken, 10);

    db.prepare(`
      INSERT INTO action_tokens (id, user_id, token_hash, action_type, resource_id, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(tokenId, req.user.id, tokenHash, actionType, resourceId || null, expiresAt.toISOString());

    res.json({
      actionToken,
      actionType,
      expiresAt: expiresAt.toISOString(),
      expiresIn: ACTION_TOKEN_EXPIRES_IN
    });
  } catch (error) {
    console.error('Action token generation error:', error);
    res.status(500).json({
      error: {
        message: 'Failed to generate action token',
        code: 'ACTION_TOKEN_GENERATION_FAILED'
      }
    });
  }
});

/**
 * GET /api/auth/me
 * Get current user info
 */
router.get('/me', authenticateToken, (req, res) => {
  const db = getDb();
  const user = db.prepare(
    'SELECT id, username, email, role, created_at FROM users WHERE id = ?'
  ).get(req.user.id);

  if (!user) {
    return res.status(404).json({
      error: {
        message: 'User not found',
        code: 'USER_NOT_FOUND'
      }
    });
  }

  res.json({ user });
});

// Helper functions
function generateAccessToken(userId, username, role) {
  return jwt.sign(
    { userId, username, role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

async function generateRefreshToken(userId) {
  const db = getDb();
  const tokenId = uuidv4();

  const expiresInMs = parseTimeToMs(JWT_REFRESH_EXPIRES_IN);
  const expiresAt = new Date(Date.now() + expiresInMs);

  const refreshToken = jwt.sign(
    { userId, tokenId },
    JWT_REFRESH_SECRET,
    { expiresIn: JWT_REFRESH_EXPIRES_IN }
  );

  const tokenHash = await bcrypt.hash(refreshToken, 10);

  db.prepare(`
    INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenId, userId, tokenHash, expiresAt.toISOString());

  return refreshToken;
}

function parseTimeToMs(timeStr) {
  const match = timeStr.match(/^(\d+)([smhd])$/);
  if (!match) return 3600000; // Default 1 hour

  const value = parseInt(match[1]);
  const unit = match[2];

  const multipliers = {
    's': 1000,
    'm': 60 * 1000,
    'h': 60 * 60 * 1000,
    'd': 24 * 60 * 60 * 1000
  };

  return value * multipliers[unit];
}

module.exports = router;
