const express = require('express');

function createApp(db) {
  const app = express();
  app.use(express.json());

  const accountById = db.prepare('SELECT id, balance_paise, created_at, updated_at FROM accounts WHERE id = ?');
  const isPositivePaise = (value) => Number.isSafeInteger(value) && value > 0;

  app.post('/accounts', (_req, res) => {
    const result = db.prepare('INSERT INTO accounts DEFAULT VALUES').run();
    const account = accountById.get(Number(result.lastInsertRowid));
    res.status(201).json({
      id: account.id,
      balancePaise: account.balance_paise,
      createdAt: account.created_at,
      updatedAt: account.updated_at,
    });
  });

  app.get('/accounts/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Invalid account id' });
    }
    const account = accountById.get(id);
    if (!account) return res.status(404).json({ error: 'Account not found' });
    return res.json({
      id: account.id,
      balancePaise: account.balance_paise,
      createdAt: account.created_at,
      updatedAt: account.updated_at,
    });
  });

  app.post('/accounts/:id/deposits', (req, res) => {
    const id = Number(req.params.id);
    const amount = req.body?.amountPaise;
    if (!Number.isSafeInteger(id) || id < 1 || !isPositivePaise(amount)) {
      return res.status(400).json({ error: 'Provide a valid account id and positive integer amountPaise' });
    }
    const result = db.prepare(
      "UPDATE accounts SET balance_paise = balance_paise + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
    ).run(amount, id);
    if (result.changes === 0) return res.status(404).json({ error: 'Account not found' });
    const account = accountById.get(id);
    return res.json({ id, balancePaise: account.balance_paise, updatedAt: account.updated_at });
  });

  const performTransfer = db.transaction((fromId, toId, amount) => {
    if (!accountById.get(toId)) {
      return { error: 'Destination account not found', status: 404 };
    }
    const debit = db.prepare(
      "UPDATE accounts SET balance_paise = balance_paise - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND balance_paise >= ?"
    ).run(amount, fromId, amount);
    if (debit.changes === 0) {
      const source = accountById.get(fromId);
      return { error: source ? 'Insufficient funds' : 'Source account not found', status: source ? 409 : 404 };
    }

    const credit = db.prepare(
      "UPDATE accounts SET balance_paise = balance_paise + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
    ).run(amount, toId);
    if (credit.changes === 0) return { error: 'Destination account not found', status: 404 };

    const transfer = db.prepare(
      'INSERT INTO transfers (from_account_id, to_account_id, amount_paise) VALUES (?, ?, ?)'
    ).run(fromId, toId, amount);
    return { id: Number(transfer.lastInsertRowid) };
  });

  app.post('/transfers', (req, res) => {
    const { fromAccountId, toAccountId, amountPaise } = req.body || {};
    if (!Number.isSafeInteger(fromAccountId) || fromAccountId < 1 ||
        !Number.isSafeInteger(toAccountId) || toAccountId < 1 ||
        !isPositivePaise(amountPaise)) {
      return res.status(400).json({ error: 'Provide valid account ids and positive integer amountPaise' });
    }
    if (fromAccountId === toAccountId) {
      return res.status(400).json({ error: 'Source and destination accounts must differ' });
    }

    const result = performTransfer.immediate(fromAccountId, toAccountId, amountPaise);
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(201).json({ transferId: result.id, fromAccountId, toAccountId, amountPaise });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
