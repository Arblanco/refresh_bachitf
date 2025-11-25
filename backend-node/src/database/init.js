const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, '../../database/beverages.db');

let db = null;

function getDb() {
  if (!db) {
    const dbDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
  }
  return db;
}

async function initDatabase() {
  const db = getDb();

  // Create users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'user',
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create refresh tokens table
  db.exec(`
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at DATETIME NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Create beverages table
  db.exec(`
    CREATE TABLE IF NOT EXISTS beverages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT NOT NULL,
      type TEXT NOT NULL,
      price REAL NOT NULL,
      stock INTEGER DEFAULT 0,
      description TEXT,
      image_url TEXT,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create action_logs table for tracking system operations
  db.exec(`
    CREATE TABLE IF NOT EXISTS action_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      action_token TEXT,
      status TEXT DEFAULT 'pending',
      command TEXT,
      output TEXT,
      error TEXT,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Create action_tokens table for secure operation authorization
  db.exec(`
    CREATE TABLE IF NOT EXISTS action_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      action_type TEXT NOT NULL,
      resource_id TEXT,
      is_used INTEGER DEFAULT 0,
      expires_at DATETIME NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Insert default admin user if not exists
  const adminExists = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');

  if (!adminExists) {
    const { v4: uuidv4 } = require('uuid');
    const passwordHash = await bcrypt.hash('admin123', 12);

    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, role)
      VALUES (?, ?, ?, ?, ?)
    `).run(uuidv4(), 'admin', 'admin@beverages.local', passwordHash, 'admin');

    console.log('✅ Default admin user created (username: admin, password: admin123)');
  }

  // Insert sample beverages if table is empty
  const beverageCount = db.prepare('SELECT COUNT(*) as count FROM beverages').get();

  if (beverageCount.count === 0) {
    const { v4: uuidv4 } = require('uuid');
    const sampleBeverages = [
      { name: 'Coca-Cola Classic', brand: 'Coca-Cola', type: 'soda', price: 1.50, stock: 100, description: 'Original taste' },
      { name: 'Pepsi', brand: 'PepsiCo', type: 'soda', price: 1.45, stock: 80, description: 'Bold cola flavor' },
      { name: 'Sprite', brand: 'Coca-Cola', type: 'soda', price: 1.40, stock: 60, description: 'Lemon-lime refreshment' },
      { name: 'Fanta Orange', brand: 'Coca-Cola', type: 'soda', price: 1.40, stock: 45, description: 'Orange soda' },
      { name: 'Red Bull', brand: 'Red Bull', type: 'energy', price: 3.50, stock: 30, description: 'Energy drink' },
      { name: 'Monster Energy', brand: 'Monster', type: 'energy', price: 3.25, stock: 25, description: 'Green energy' },
      { name: 'Agua Mineral', brand: 'Evian', type: 'water', price: 2.00, stock: 200, description: 'Natural mineral water' },
      { name: 'Lipton Ice Tea', brand: 'Lipton', type: 'tea', price: 1.75, stock: 50, description: 'Lemon iced tea' }
    ];

    const insertBeverage = db.prepare(`
      INSERT INTO beverages (id, name, brand, type, price, stock, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const beverage of sampleBeverages) {
      insertBeverage.run(
        uuidv4(),
        beverage.name,
        beverage.brand,
        beverage.type,
        beverage.price,
        beverage.stock,
        beverage.description
      );
    }

    console.log('✅ Sample beverages inserted');
  }

  console.log('✅ Database initialized successfully');
  return db;
}

module.exports = { initDatabase, getDb };
