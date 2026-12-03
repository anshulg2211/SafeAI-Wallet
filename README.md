# SafeAI Wallet API

A small Express wallet service backed by SQLite. All balances and transaction amounts are integer paise.

## Run

Install dependencies with `npm install`, then start the API with `npm start`. It listens on port 3000 and stores data in `data/wallet.sqlite`. Set `PORT` or `DATABASE_PATH` to override those defaults. Run the automated tests with `npm test`.

## API

- `POST /accounts` — create an account.
- `GET /accounts/:id` — read the account balance and its `createdAt` / `updatedAt` timestamps.
- `POST /accounts/:id/deposits` — deposit `{ "amountPaise": 500 }`.
- `POST /transfers` — transfer `{ "fromAccountId": 1, "toAccountId": 2, "amountPaise": 125 }`.

Amounts must be positive safe integers. A transfer between the same account is rejected; insufficient funds return `409`.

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

Transfers use an immediate SQLite transaction, a conditional debit, and a ledger row in the same commit. A failed debit or credit rolls back the transaction, so the source cannot be overdrawn and a partial transfer cannot be stored. Account `updatedAt` changes on deposits and on both sides of a successful transfer. Existing SQLite databases are migrated automatically. The SQLite file persists balances across restarts.

The tests cover one successful transfer and one refused insufficient-funds transfer, including the balances after each request.

## What I would change next

I would add idempotency keys and a concurrent transfer test if the API needed to handle client retries or higher write contention.
