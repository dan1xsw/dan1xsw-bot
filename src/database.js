const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, '..', 'data.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_name TEXT NOT NULL,
    account_data TEXT NOT NULL,
    used INTEGER DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT UNIQUE,
    product_name TEXT,
    discord_user_id TEXT,
    account_id INTEGER,
    warranty_expires TEXT,
    replaced INTEGER DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS vouches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    username TEXT,
    rating INTEGER,
    comment TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )
`);

function getAvailableAccount(productName) {
  return db.prepare('SELECT * FROM inventory WHERE product_name = ? AND used = 0 LIMIT 1').get(productName);
}

function markAccountUsed(id) {
  db.prepare('UPDATE inventory SET used = 1 WHERE id = ?').run(id);
}

function markAccountAvailable(id) {
  db.prepare('UPDATE inventory SET used = 0 WHERE id = ?').run(id);
}

function createOrder(orderId, productName, discordId, accountId, warrantyDays) {
  const expires = new Date();
  expires.setDate(expires.getDate() + warrantyDays);
  db.prepare('INSERT INTO orders (order_id, product_name, discord_user_id, account_id, warranty_expires) VALUES (?,?,?,?,?)').run(orderId, productName, discordId, accountId, expires.toISOString());
}

function getOrderByOrderId(orderId) {
  return db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
}

function getOrderByDiscordId(discordId) {
  return db.prepare('SELECT * FROM orders WHERE discord_user_id = ? ORDER BY id DESC LIMIT 1').get(discordId);
}

function addVouch(userId, username, rating, comment) {
  db.prepare('INSERT INTO vouches (user_id, username, rating, comment) VALUES (?,?,?,?)').run(userId, username, rating, comment);
  return db.prepare('SELECT * FROM vouches ORDER BY id DESC LIMIT 1').get();
}

function getProductStockCounts() {
  return db.prepare(`SELECT product_name, COUNT(*) as total, SUM(CASE WHEN used = 0 THEN 1 ELSE 0 END) as available FROM inventory GROUP BY product_name`).all();
}

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

module.exports = { db, getAvailableAccount, markAccountUsed, markAccountAvailable, createOrder, getOrderByOrderId, getOrderByDiscordId, addVouch, getProductStockCounts, getSetting, setSetting };
