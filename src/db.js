const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

function createDatabase(filename = path.join(__dirname, '..', 'data', 'wallet.sqlite')) {
  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }

  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      balance_paise INTEGER NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_account_id INTEGER NOT NULL REFERENCES accounts(id),
      to_account_id INTEGER NOT NULL REFERENCES accounts(id),
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      idempotency_key TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (from_account_id <> to_account_id)
    );
  `);

  const accountColumns = db.pragma('table_info(accounts)');
  if (!accountColumns.some((column) => column.name === 'updated_at')) {
    db.exec('ALTER TABLE accounts ADD COLUMN updated_at TEXT NOT NULL DEFAULT ""');
    db.exec('UPDATE accounts SET updated_at = created_at WHERE updated_at = ""');
  }

  const transferColumns = db.pragma('table_info(transfers)');
  if (!transferColumns.some((column) => column.name === 'idempotency_key')) {
    db.exec('ALTER TABLE transfers ADD COLUMN idempotency_key TEXT');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_transfers_idempotency_key
    ON transfers(idempotency_key)
    WHERE idempotency_key IS NOT NULL
  `);

  return db;
}

module.exports = { createDatabase };
