# SafeAI Wallet API

A small Express wallet service backed by SQLite. All balances and transaction amounts are integer paise.

## Run

Install dependencies with `npm install`, then start the API with `npm start`. It listens on port 3000 and stores data in `data/wallet.sqlite`. Set `PORT` or `DATABASE_PATH` to override those defaults. Run the automated tests with `npm test`.

## API

- `POST /accounts` — create an account.
- `GET /accounts/:id` — read the account balance and its `createdAt` / `updatedAt` timestamps.
- `POST /accounts/:id/deposits` — deposit `{ "amountPaise": 500 }`.
- `POST /transfers` — transfer `{ "fromAccountId": 1, "toAccountId": 2, "amountPaise": 125 }`. Optionally send an `Idempotency-Key` header to make retries safe.

Amounts must be positive safe integers. Account balances cannot exceed `Number.MAX_SAFE_INTEGER` paise; a deposit or transfer that would exceed the limit returns `409` with `Balance limit exceeded`. A transfer between the same account is rejected, and insufficient funds return `409`.

## Example

```sh
curl -X POST http://localhost:3000/accounts
curl -X POST http://localhost:3000/accounts/1/deposits \
  -H 'Content-Type: application/json' -d '{"amountPaise":1000}'
curl -X POST http://localhost:3000/transfers \
  -H 'Content-Type: application/json' \
  -d '{"fromAccountId":1,"toAccountId":2,"amountPaise":250}'
curl http://localhost:3000/accounts/1
```

## Implementation notes

Transfers use an immediate SQLite transaction, a conditional debit, and a ledger row in the same commit. A failed debit or credit rolls back the transaction, so the source cannot be overdrawn and a partial transfer cannot be stored. SQLite constraints and triggers enforce the safe integer balance limit, including for existing databases. Account `updatedAt` changes on deposits and on both sides of a successful transfer. An optional `Idempotency-Key` is stored with the transfer: retrying the same key and request returns the original transfer without moving money again, while reusing a key for different transfer details returns `409`. Existing SQLite databases are migrated automatically. The SQLite file persists balances across restarts.

The Jest suite covers account creation, deposits and validation, successful and refused transfers, duplicate idempotency keys, concurrent transfers, and persistence after reopening the database.

## What I would change next

I would define an idempotency-key retention policy before using the API for long-running production workloads.
