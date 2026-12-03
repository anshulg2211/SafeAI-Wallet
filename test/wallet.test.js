const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createDatabase } = require('../src/db');

let db;
let app;

beforeEach(() => {
  db = createDatabase(':memory:');
  app = createApp(db);
});

afterEach(() => {
  db.close();
});

test('SUCCESS (201) Case 1: creates an account with a zero balance and timestamps', async () => {
  const account = await request(app).post('/accounts').expect(201);

  expect(account.body.balancePaise).toBe(0);
  expect(account.body.createdAt).toEqual(expect.any(String));
  expect(account.body.updatedAt).toBe(account.body.createdAt);
});

test('SUCCESS (200) Case 2: deposit adds paise to the account balance', async () => {
  const account = await request(app).post('/accounts').expect(201);

  const deposit = await request(app)
    .post(`/accounts/${account.body.id}/deposits`)
    .send({ amountPaise: 500 })
    .expect(200);

  expect(deposit.body.balancePaise).toBe(500);
  expect(deposit.body.updatedAt).toEqual(expect.any(String));
});

test.each([
  { caseNo: 3, description: 'rejects a zero deposit', amountPaise: 0 },
  { caseNo: 4, description: 'rejects a negative deposit', amountPaise: -5 },
  { caseNo: 5, description: 'rejects a fractional deposit', amountPaise: 1.25 },
  { caseNo: 6, description: 'rejects an unsafe integer deposit', amountPaise: Number.MAX_SAFE_INTEGER + 1 },
])('ERROR (400) Case $caseNo: $description', async ({ amountPaise }) => {
  const account = await request(app).post('/accounts').expect(201);

  await request(app)
    .post(`/accounts/${account.body.id}/deposits`)
    .send({ amountPaise })
    .expect(400);
});

test('ERROR (404) Case 7: reading an unknown account returns not found', async () => {
  await request(app).get('/accounts/999').expect(404);
});

test('SUCCESS (201) Case 8: transfer moves paise between accounts', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 1000 }).expect(200);

  await request(app).post('/transfers').send({
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 375,
  }).expect(201);

  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(625);
  expect(destinationBalance.body.balancePaise).toBe(375);
});

test('ERROR (400) Case 9: rejects a transfer to the same account', async () => {
  const account = await request(app).post('/accounts').expect(201);

  const response = await request(app).post('/transfers').send({
    fromAccountId: account.body.id,
    toAccountId: account.body.id,
    amountPaise: 1,
  }).expect(400);

  expect(response.body.error).toBe('Source and destination accounts must differ');
});

test('ERROR (404) Case 10: missing destination does not debit the source', async () => {
  const source = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 100 }).expect(200);

  await request(app).post('/transfers').send({
    fromAccountId: source.body.id,
    toAccountId: 999,
    amountPaise: 50,
  }).expect(404);

  const balance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  expect(balance.body.balancePaise).toBe(100);
});

test('ERROR (409) Case 11: insufficient funds leaves both balances unchanged', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);

  const response = await request(app).post('/transfers').send({
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 1,
  }).expect(409);
  expect(response.body.error).toBe('Insufficient funds');

  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(0);
  expect(destinationBalance.body.balancePaise).toBe(0);
});

test('SUCCESS (200) Case 12: repeating an idempotent transfer does not move money twice', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 500 }).expect(200);
  const transfer = {
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 100,
  };

  const first = await request(app).post('/transfers').set('Idempotency-Key', 'transfer-case-12').send(transfer).expect(201);
  const retry = await request(app).post('/transfers').set('Idempotency-Key', 'transfer-case-12').send(transfer).expect(200);

  expect(retry.body.transferId).toBe(first.body.transferId);
  expect(retry.body.replayed).toBe(true);
  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(400);
  expect(destinationBalance.body.balancePaise).toBe(100);
});

test('ERROR (409) Case 13: reusing an idempotency key with different details is refused', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 500 }).expect(200);
  const transfer = {
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 100,
  };
  await request(app).post('/transfers').set('Idempotency-Key', 'transfer-case-13').send(transfer).expect(201);

  const response = await request(app).post('/transfers')
    .set('Idempotency-Key', 'transfer-case-13')
    .send({ ...transfer, amountPaise: 200 })
    .expect(409);

  expect(response.body.error).toBe('Idempotency key was already used for a different transfer');
  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(400);
});

test('SUCCESS (201) Case 14: concurrent transfers neither create nor lose money', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 1000 }).expect(200);

  const attempts = await Promise.all(Array.from({ length: 20 }, () => request(app).post('/transfers').send({
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 100,
  })));

  expect(attempts.filter((response) => response.status === 201)).toHaveLength(10);
  expect(attempts.filter((response) => response.status === 409)).toHaveLength(10);
  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(0);
  expect(destinationBalance.body.balancePaise).toBe(1000);
  expect(sourceBalance.body.balancePaise + destinationBalance.body.balancePaise).toBe(1000);
});

test('SUCCESS (200) Case 15: balances persist after reopening the SQLite database', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-persistence-'));
  const filename = path.join(directory, 'wallet.sqlite');
  let persistentDb;

  try {
    persistentDb = createDatabase(filename);
    const firstApp = createApp(persistentDb);
    const account = await request(firstApp).post('/accounts').expect(201);
    await request(firstApp).post(`/accounts/${account.body.id}/deposits`).send({ amountPaise: 850 }).expect(200);
    persistentDb.close();

    persistentDb = createDatabase(filename);
    const restartedApp = createApp(persistentDb);
    const balance = await request(restartedApp).get(`/accounts/${account.body.id}`).expect(200);
    expect(balance.body.balancePaise).toBe(850);
  } finally {
    if (persistentDb && persistentDb.open) persistentDb.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('ERROR (409) Case 16: deposit cannot push balance above the safe integer limit', async () => {
  const account = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${account.body.id}/deposits`)
    .send({ amountPaise: Number.MAX_SAFE_INTEGER })
    .expect(200);

  const response = await request(app).post(`/accounts/${account.body.id}/deposits`)
    .send({ amountPaise: 1 })
    .expect(409);

  expect(response.body.error).toBe('Balance limit exceeded');
  const balance = await request(app).get(`/accounts/${account.body.id}`).expect(200);
  expect(balance.body.balancePaise).toBe(Number.MAX_SAFE_INTEGER);
});

test('ERROR (409) Case 17: destination overflow leaves both transfer balances unchanged', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 100 }).expect(200);
  await request(app).post(`/accounts/${destination.body.id}/deposits`)
    .send({ amountPaise: Number.MAX_SAFE_INTEGER })
    .expect(200);

  const response = await request(app).post('/transfers').send({
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 1,
  }).expect(409);

  expect(response.body.error).toBe('Balance limit exceeded');
  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(100);
  expect(destinationBalance.body.balancePaise).toBe(Number.MAX_SAFE_INTEGER);
});

test('ERROR (500) Case 18: ledger write failure rolls back both balance updates', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 100 }).expect(200);
  db.exec(`
    CREATE TRIGGER fail_transfer_ledger_insert
    BEFORE INSERT ON transfers
    BEGIN
      SELECT RAISE(ABORT, 'forced ledger failure');
    END;
  `);

  await request(app).post('/transfers').send({
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 40,
  }).expect(500);

  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(100);
  expect(destinationBalance.body.balancePaise).toBe(0);
  expect(db.prepare('SELECT COUNT(*) AS count FROM transfers').get().count).toBe(0);
});

test('SUCCESS (201) Case 19: simultaneous requests with one idempotency key transfer only once', async () => {
  const source = await request(app).post('/accounts').expect(201);
  const destination = await request(app).post('/accounts').expect(201);
  await request(app).post(`/accounts/${source.body.id}/deposits`).send({ amountPaise: 1000 }).expect(200);
  const transfer = {
    fromAccountId: source.body.id,
    toAccountId: destination.body.id,
    amountPaise: 250,
  };

  const attempts = await Promise.all(Array.from({ length: 20 }, () => request(app)
    .post('/transfers')
    .set('Idempotency-Key', 'one-concurrent-logical-transfer')
    .send(transfer)));

  expect(attempts.filter((response) => response.status === 201)).toHaveLength(1);
  expect(attempts.filter((response) => response.status === 200)).toHaveLength(19);
  expect(new Set(attempts.map((response) => response.body.transferId)).size).toBe(1);
  expect(attempts.filter((response) => response.body.replayed === true)).toHaveLength(19);
  expect(db.prepare('SELECT COUNT(*) AS count FROM transfers').get().count).toBe(1);

  const sourceBalance = await request(app).get(`/accounts/${source.body.id}`).expect(200);
  const destinationBalance = await request(app).get(`/accounts/${destination.body.id}`).expect(200);
  expect(sourceBalance.body.balancePaise).toBe(750);
  expect(destinationBalance.body.balancePaise).toBe(250);
});
