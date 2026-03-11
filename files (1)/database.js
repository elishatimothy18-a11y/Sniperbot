import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { logger } from './logger.js';

mkdirSync('./data', { recursive: true });

const db = new Database('./data/sniper.db');

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ─────────────────────────────────────────────────────
// CREATE TABLES
// ─────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    telegram_id     INTEGER PRIMARY KEY,
    username        TEXT,
    first_name      TEXT,
    wallet_address  TEXT,
    encrypted_key   TEXT,
    joined_at       INTEGER DEFAULT (strftime('%s','now')),
    is_banned       INTEGER DEFAULT 0,
    sniper_active   INTEGER DEFAULT 0,
    buy_amount_sol  REAL DEFAULT 0.1,
    slippage_bps    INTEGER DEFAULT 1000,
    priority_fee    INTEGER DEFAULT 100000,
    auto_sell_x     REAL DEFAULT 0,
    stop_loss_pct   REAL DEFAULT 0,
    safety_check    INTEGER DEFAULT 1,
    total_trades    INTEGER DEFAULT 0,
    total_profit_sol REAL DEFAULT 0,
    total_fees_paid  REAL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS positions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id     INTEGER,
    token_mint      TEXT,
    token_symbol    TEXT,
    bought_sol      REAL,
    tokens_received REAL,
    entry_price_usd REAL,
    entry_time      INTEGER DEFAULT (strftime('%s','now')),
    status          TEXT DEFAULT 'open',
    FOREIGN KEY(telegram_id) REFERENCES users(telegram_id)
  );

  CREATE TABLE IF NOT EXISTS trades (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id     INTEGER,
    token_mint      TEXT,
    token_symbol    TEXT,
    action          TEXT,
    sol_amount      REAL,
    token_amount    REAL,
    price_usd       REAL,
    profit_sol      REAL DEFAULT 0,
    fee_paid_sol    REAL DEFAULT 0,
    txid            TEXT,
    dex             TEXT,
    timestamp       INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(telegram_id) REFERENCES users(telegram_id)
  );

  CREATE TABLE IF NOT EXISTS fee_log (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id     INTEGER,
    amount_sol      REAL,
    fee_txid        TEXT,
    timestamp       INTEGER DEFAULT (strftime('%s','now'))
  );
`);

// ─────────────────────────────────────────────────────
// USER OPERATIONS
// ─────────────────────────────────────────────────────
export function getUser(telegramId) {
  return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
}

export function createUser(telegramId, username, firstName) {
  const existing = getUser(telegramId);
  if (existing) return existing;
  db.prepare(`
    INSERT INTO users (telegram_id, username, first_name)
    VALUES (?, ?, ?)
  `).run(telegramId, username || '', firstName || '');
  return getUser(telegramId);
}

export function updateUser(telegramId, fields) {
  const sets = Object.keys(fields).map(k => `${k} = ?`).join(', ');
  const values = [...Object.values(fields), telegramId];
  db.prepare(`UPDATE users SET ${sets} WHERE telegram_id = ?`).run(...values);
}

export function setWallet(telegramId, walletAddress, encryptedKey) {
  db.prepare(`
    UPDATE users SET wallet_address = ?, encrypted_key = ? WHERE telegram_id = ?
  `).run(walletAddress, encryptedKey, telegramId);
}

export function getAllActiveUsers() {
  return db.prepare('SELECT * FROM users WHERE sniper_active = 1 AND is_banned = 0 AND wallet_address IS NOT NULL').all();
}

export function getTotalUsers() {
  return db.prepare('SELECT COUNT(*) as count FROM users').get().count;
}

// ─────────────────────────────────────────────────────
// POSITION OPERATIONS
// ─────────────────────────────────────────────────────
export function openPosition(telegramId, tokenMint, tokenSymbol, boughtSol, tokensReceived, entryPriceUsd) {
  db.prepare(`
    INSERT INTO positions (telegram_id, token_mint, token_symbol, bought_sol, tokens_received, entry_price_usd)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(telegramId, tokenMint, tokenSymbol || '???', boughtSol, tokensReceived, entryPriceUsd || 0);
}

export function getOpenPositions(telegramId) {
  return db.prepare("SELECT * FROM positions WHERE telegram_id = ? AND status = 'open'").all(telegramId);
}

export function getPosition(telegramId, tokenMint) {
  return db.prepare("SELECT * FROM positions WHERE telegram_id = ? AND token_mint = ? AND status = 'open'").get(telegramId, tokenMint);
}

export function closePosition(telegramId, tokenMint) {
  db.prepare("UPDATE positions SET status = 'closed' WHERE telegram_id = ? AND token_mint = ?").run(telegramId, tokenMint);
}

// ─────────────────────────────────────────────────────
// TRADE LOG
// ─────────────────────────────────────────────────────
export function logTrade(telegramId, tokenMint, tokenSymbol, action, solAmount, tokenAmount, priceUsd, profitSol, feePaidSol, txid, dex) {
  db.prepare(`
    INSERT INTO trades (telegram_id, token_mint, token_symbol, action, sol_amount, token_amount, price_usd, profit_sol, fee_paid_sol, txid, dex)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(telegramId, tokenMint, tokenSymbol || '???', action, solAmount, tokenAmount, priceUsd || 0, profitSol || 0, feePaidSol || 0, txid, dex);

  // Update user stats
  db.prepare(`
    UPDATE users SET
      total_trades = total_trades + 1,
      total_profit_sol = total_profit_sol + ?,
      total_fees_paid = total_fees_paid + ?
    WHERE telegram_id = ?
  `).run(profitSol || 0, feePaidSol || 0, telegramId);
}

export function getRecentTrades(telegramId, limit = 10) {
  return db.prepare('SELECT * FROM trades WHERE telegram_id = ? ORDER BY timestamp DESC LIMIT ?').all(telegramId, limit);
}

// ─────────────────────────────────────────────────────
// ADMIN STATS
// ─────────────────────────────────────────────────────
export function getAdminStats() {
  const totalUsers = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const activeUsers = db.prepare('SELECT COUNT(*) as c FROM users WHERE sniper_active = 1').get().c;
  const totalTrades = db.prepare('SELECT COUNT(*) as c FROM trades').get().c;
  const totalFees = db.prepare('SELECT COALESCE(SUM(fee_paid_sol), 0) as s FROM trades').get().s;
  const totalVolume = db.prepare('SELECT COALESCE(SUM(sol_amount), 0) as s FROM trades WHERE action = "buy"').get().s;
  return { totalUsers, activeUsers, totalTrades, totalFees, totalVolume };
}

export { db };
