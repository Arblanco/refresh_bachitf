const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../database/init');
const { requireAdmin } = require('../middleware/auth.middleware');

/**
 * GET /api/beverages
 * Get all beverages with optional filtering
 */
router.get('/', (req, res) => {
  try {
    const { type, brand, search, active, page = 1, limit = 20 } = req.query;
    const db = getDb();

    let query = 'SELECT * FROM beverages WHERE 1=1';
    const params = [];

    if (type) {
      query += ' AND type = ?';
      params.push(type);
    }

    if (brand) {
      query += ' AND brand = ?';
      params.push(brand);
    }

    if (search) {
      query += ' AND (name LIKE ? OR description LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    if (active !== undefined) {
      query += ' AND is_active = ?';
      params.push(active === 'true' ? 1 : 0);
    }

    // Count total
    const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as total');
    const totalResult = db.prepare(countQuery).get(...params);

    // Add pagination
    const offset = (parseInt(page) - 1) * parseInt(limit);
    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), offset);

    const beverages = db.prepare(query).all(...params);

    res.json({
      beverages,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: totalResult.total,
        pages: Math.ceil(totalResult.total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Error fetching beverages:', error);
    res.status(500).json({
      error: {
        message: 'Failed to fetch beverages',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * GET /api/beverages/types
 * Get all beverage types
 */
router.get('/types', (req, res) => {
  try {
    const db = getDb();
    const types = db.prepare('SELECT DISTINCT type FROM beverages ORDER BY type').all();
    res.json({ types: types.map(t => t.type) });
  } catch (error) {
    res.status(500).json({
      error: {
        message: 'Failed to fetch types',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * GET /api/beverages/brands
 * Get all brands
 */
router.get('/brands', (req, res) => {
  try {
    const db = getDb();
    const brands = db.prepare('SELECT DISTINCT brand FROM beverages ORDER BY brand').all();
    res.json({ brands: brands.map(b => b.brand) });
  } catch (error) {
    res.status(500).json({
      error: {
        message: 'Failed to fetch brands',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * GET /api/beverages/stats
 * Get inventory statistics
 */
router.get('/stats', (req, res) => {
  try {
    const db = getDb();

    const stats = db.prepare(`
      SELECT
        COUNT(*) as totalProducts,
        SUM(stock) as totalStock,
        SUM(stock * price) as inventoryValue,
        COUNT(CASE WHEN stock < 10 THEN 1 END) as lowStockCount,
        AVG(price) as averagePrice
      FROM beverages
      WHERE is_active = 1
    `).get();

    const byType = db.prepare(`
      SELECT type, COUNT(*) as count, SUM(stock) as totalStock
      FROM beverages
      WHERE is_active = 1
      GROUP BY type
    `).all();

    res.json({
      stats: {
        ...stats,
        averagePrice: parseFloat(stats.averagePrice?.toFixed(2) || 0),
        inventoryValue: parseFloat(stats.inventoryValue?.toFixed(2) || 0)
      },
      byType
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({
      error: {
        message: 'Failed to fetch statistics',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * GET /api/beverages/:id
 * Get a single beverage by ID
 */
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const beverage = db.prepare('SELECT * FROM beverages WHERE id = ?').get(req.params.id);

    if (!beverage) {
      return res.status(404).json({
        error: {
          message: 'Beverage not found',
          code: 'NOT_FOUND'
        }
      });
    }

    res.json({ beverage });
  } catch (error) {
    res.status(500).json({
      error: {
        message: 'Failed to fetch beverage',
        code: 'FETCH_FAILED'
      }
    });
  }
});

/**
 * POST /api/beverages
 * Create a new beverage (admin only)
 */
router.post('/', requireAdmin, (req, res) => {
  try {
    const { name, brand, type, price, stock, description, image_url } = req.body;

    if (!name || !brand || !type || price === undefined) {
      return res.status(400).json({
        error: {
          message: 'Name, brand, type, and price are required',
          code: 'MISSING_FIELDS'
        }
      });
    }

    const db = getDb();
    const id = uuidv4();

    db.prepare(`
      INSERT INTO beverages (id, name, brand, type, price, stock, description, image_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, name, brand, type, price, stock || 0, description || null, image_url || null);

    const beverage = db.prepare('SELECT * FROM beverages WHERE id = ?').get(id);

    // Notify via WebSocket
    const wsManager = req.app.get('wsManager');
    if (wsManager) {
      wsManager.broadcast({
        type: 'beverage_created',
        data: beverage
      });
    }

    res.status(201).json({
      message: 'Beverage created successfully',
      beverage
    });
  } catch (error) {
    console.error('Error creating beverage:', error);
    res.status(500).json({
      error: {
        message: 'Failed to create beverage',
        code: 'CREATE_FAILED'
      }
    });
  }
});

/**
 * PUT /api/beverages/:id
 * Update a beverage (admin only)
 */
router.put('/:id', requireAdmin, (req, res) => {
  try {
    const { name, brand, type, price, stock, description, image_url, is_active } = req.body;
    const db = getDb();

    const existing = db.prepare('SELECT * FROM beverages WHERE id = ?').get(req.params.id);

    if (!existing) {
      return res.status(404).json({
        error: {
          message: 'Beverage not found',
          code: 'NOT_FOUND'
        }
      });
    }

    db.prepare(`
      UPDATE beverages
      SET name = ?,
          brand = ?,
          type = ?,
          price = ?,
          stock = ?,
          description = ?,
          image_url = ?,
          is_active = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      name ?? existing.name,
      brand ?? existing.brand,
      type ?? existing.type,
      price ?? existing.price,
      stock ?? existing.stock,
      description ?? existing.description,
      image_url ?? existing.image_url,
      is_active ?? existing.is_active,
      req.params.id
    );

    const beverage = db.prepare('SELECT * FROM beverages WHERE id = ?').get(req.params.id);

    // Notify via WebSocket
    const wsManager = req.app.get('wsManager');
    if (wsManager) {
      wsManager.broadcast({
        type: 'beverage_updated',
        data: beverage
      });
    }

    res.json({
      message: 'Beverage updated successfully',
      beverage
    });
  } catch (error) {
    console.error('Error updating beverage:', error);
    res.status(500).json({
      error: {
        message: 'Failed to update beverage',
        code: 'UPDATE_FAILED'
      }
    });
  }
});

/**
 * PATCH /api/beverages/:id/stock
 * Update stock quantity
 */
router.patch('/:id/stock', (req, res) => {
  try {
    const { quantity, operation } = req.body;
    const db = getDb();

    const existing = db.prepare('SELECT * FROM beverages WHERE id = ?').get(req.params.id);

    if (!existing) {
      return res.status(404).json({
        error: {
          message: 'Beverage not found',
          code: 'NOT_FOUND'
        }
      });
    }

    let newStock;
    if (operation === 'add') {
      newStock = existing.stock + quantity;
    } else if (operation === 'subtract') {
      newStock = Math.max(0, existing.stock - quantity);
    } else if (operation === 'set') {
      newStock = quantity;
    } else {
      return res.status(400).json({
        error: {
          message: 'Invalid operation. Use: add, subtract, or set',
          code: 'INVALID_OPERATION'
        }
      });
    }

    db.prepare(`
      UPDATE beverages
      SET stock = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(newStock, req.params.id);

    const beverage = db.prepare('SELECT * FROM beverages WHERE id = ?').get(req.params.id);

    // Notify via WebSocket
    const wsManager = req.app.get('wsManager');
    if (wsManager) {
      wsManager.broadcast({
        type: 'stock_updated',
        data: {
          beverageId: req.params.id,
          previousStock: existing.stock,
          newStock,
          operation
        }
      });
    }

    res.json({
      message: 'Stock updated successfully',
      beverage
    });
  } catch (error) {
    console.error('Error updating stock:', error);
    res.status(500).json({
      error: {
        message: 'Failed to update stock',
        code: 'UPDATE_FAILED'
      }
    });
  }
});

/**
 * DELETE /api/beverages/:id
 * Delete a beverage (admin only)
 */
router.delete('/:id', requireAdmin, (req, res) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM beverages WHERE id = ?').get(req.params.id);

    if (!existing) {
      return res.status(404).json({
        error: {
          message: 'Beverage not found',
          code: 'NOT_FOUND'
        }
      });
    }

    db.prepare('DELETE FROM beverages WHERE id = ?').run(req.params.id);

    // Notify via WebSocket
    const wsManager = req.app.get('wsManager');
    if (wsManager) {
      wsManager.broadcast({
        type: 'beverage_deleted',
        data: { id: req.params.id, name: existing.name }
      });
    }

    res.json({
      message: 'Beverage deleted successfully',
      deleted: { id: req.params.id, name: existing.name }
    });
  } catch (error) {
    console.error('Error deleting beverage:', error);
    res.status(500).json({
      error: {
        message: 'Failed to delete beverage',
        code: 'DELETE_FAILED'
      }
    });
  }
});

module.exports = router;
