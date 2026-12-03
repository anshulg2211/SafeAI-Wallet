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
