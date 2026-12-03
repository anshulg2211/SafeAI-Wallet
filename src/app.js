const express = require('express');
const MAX_BALANCE_PAISE = Number.MAX_SAFE_INTEGER;

class TransferAbort extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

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
      "UPDATE accounts SET balance_paise = balance_paise + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND balance_paise <= ?"
    ).run(amount, id, MAX_BALANCE_PAISE - amount);
    if (result.changes === 0) {
      if (!accountById.get(id)) return res.status(404).json({ error: 'Account not found' });
      return res.status(409).json({ error: 'Balance limit exceeded' });
    }
    const account = accountById.get(id);
    return res.json({ id, balancePaise: account.balance_paise, updatedAt: account.updated_at });
  });

  const performTransfer = db.transaction((fromId, toId, amount, idempotencyKey) => {
    if (idempotencyKey) {
      const existing = db.prepare(
        'SELECT id, from_account_id, to_account_id, amount_paise FROM transfers WHERE idempotency_key = ?'
      ).get(idempotencyKey);
      if (existing) {
        const sameRequest = existing.from_account_id === fromId &&
          existing.to_account_id === toId && existing.amount_paise === amount;
        if (!sameRequest) {
          return { error: 'Idempotency key was already used for a different transfer', status: 409 };
        }
        return { id: Number(existing.id), duplicate: true };
      }
    }

    const destination = accountById.get(toId);
    if (!destination) {
      return { error: 'Destination account not found', status: 404 };
    }
    if (destination.balance_paise > MAX_BALANCE_PAISE - amount) {
      return { error: 'Balance limit exceeded', status: 409 };
    }
    const debit = db.prepare(
      "UPDATE accounts SET balance_paise = balance_paise - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND balance_paise >= ?"
    ).run(amount, fromId, amount);
    if (debit.changes === 0) {
      const source = accountById.get(fromId);
      return { error: source ? 'Insufficient funds' : 'Source account not found', status: source ? 409 : 404 };
    }

    const credit = db.prepare(
      "UPDATE accounts SET balance_paise = balance_paise + ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND balance_paise <= ?"
    ).run(amount, toId, MAX_BALANCE_PAISE - amount);
    if (credit.changes === 0) {
      // Throwing aborts the transaction and rolls back the source debit.
      throw new TransferAbort('Balance limit exceeded', 409);
    }

    const transfer = db.prepare(
      'INSERT INTO transfers (from_account_id, to_account_id, amount_paise, idempotency_key) VALUES (?, ?, ?, ?)'
    ).run(fromId, toId, amount, idempotencyKey || null);
    return { id: Number(transfer.lastInsertRowid) };
  });

  app.post('/transfers', (req, res) => {
    const { fromAccountId, toAccountId, amountPaise } = req.body || {};
    const idempotencyKey = req.get('Idempotency-Key');
    if (!Number.isSafeInteger(fromAccountId) || fromAccountId < 1 ||
        !Number.isSafeInteger(toAccountId) || toAccountId < 1 ||
        !isPositivePaise(amountPaise)) {
      return res.status(400).json({ error: 'Provide valid account ids and positive integer amountPaise' });
    }
    if (fromAccountId === toAccountId) {
      return res.status(400).json({ error: 'Source and destination accounts must differ' });
    }
    if (idempotencyKey !== undefined && (idempotencyKey.length === 0 || idempotencyKey.length > 255)) {
      return res.status(400).json({ error: 'Idempotency-Key must contain 1 to 255 characters' });
    }

    let result;
    try {
      result = performTransfer.immediate(fromAccountId, toAccountId, amountPaise, idempotencyKey);
    } catch (error) {
      if (error instanceof TransferAbort) {
        return res.status(error.status).json({ error: error.message });
      }
      throw error;
    }
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(result.duplicate ? 200 : 201).json({
      transferId: result.id,
      fromAccountId,
      toAccountId,
      amountPaise,
      ...(result.duplicate ? { replayed: true } : {}),
    });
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
