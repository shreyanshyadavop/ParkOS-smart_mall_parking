const { test, before, after } = require('node:test');
const assert = require('node:assert');
process.env.DATA_FILE = require('os').tmpdir() + '/parkos-test-' + Date.now() + '.json';
const { server, bill, PLATE } = require('../server.js');
let base, token, adminId;
before(async () => { await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port; });
after(() => server.close());
async function call(p, body, auth) {
  const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
}
test('plate validation', () => { assert.ok(PLATE.test('DL8CAF1234')); assert.ok(!PLATE.test('HELLO')); });
test('billing grace and cap', () => {
  const site = { tariff: { graceMin: 15, hourly: 40, dailyCap: 400 } };
  assert.equal(bill(site, 0, 10 * 60000).amount, 0);
  assert.equal(bill(site, 0, 24 * 3600000).amount, 400);
});
test('setup, login, entry, exit flow', async () => {
  const setup = await call('/api/setup', { name: 'Admin', email: 'a@test.in', password: 'password123' });
  assert.equal(setup.status, 201);
  assert.match(setup.data.employeeId, /^PK-[A-Z0-9]{6}$/);
  adminId = setup.data.employeeId;
  const login = await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: adminId });
  assert.equal(login.status, 200); token = login.data.token;
  const entry = await call('/api/entry', { plate: 'DL8CAF1234', siteId: 'saket' }, true);
  assert.equal(entry.status, 201);
  const dup = await call('/api/entry', { plate: 'DL8CAF1234', siteId: 'saket' }, true);
  assert.equal(dup.status, 409);
  const exit = await call('/api/exit', { id: entry.data.id }, true);
  assert.equal(exit.status, 200); assert.equal(exit.data.amount, 0);
});

test('portal partition: staff and customer cannot cross-login', async () => {
  // admin (staff) credentials on the Customer tab are rejected
  const cross = await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'customer' });
  assert.equal(cross.status, 403);
  assert.match(cross.data.error, /Staff tab/);
  // no portal chosen
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123' })).status, 400);
  // customer registers, then staff tab rejects them, customer tab accepts
  assert.equal((await call('/api/register', { name: 'Cust', email: 'c@test.in', password: 'password123' })).status, 201);
  const cross2 = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'staff' });
  assert.equal(cross2.status, 403);
  assert.match(cross2.data.error, /Customer tab/);
  assert.equal((await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' })).status, 200);
  // one email = one account across portals: staff email cannot re-register as customer
  assert.equal((await call('/api/register', { name: 'Dup', email: 'A@test.in', password: 'password123' })).status, 409);
  assert.equal((await call('/api/register', { name: 'Dup', email: 'c@test.in', password: 'otherpass123' })).status, 409);
});

test('employee ID: staff needs it, customer does not', async () => {
  // missing / wrong employee ID rejected even with right password
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff' })).status, 403);
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: 'PK-WRONG1' })).status, 403);
  // correct ID (case-insensitive) works
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: adminId.toLowerCase() })).status, 200);
  // admin creates valet -> gets employee ID once in response
  const v = await call('/api/staff', { name: 'Valet', email: 'v@test.in', password: 'password123', role: 'valet', siteId: 'saket' }, true);
  assert.equal(v.status, 201);
  assert.match(v.data.employeeId, /^PK-[A-Z0-9]{6}$/);
  assert.notEqual(v.data.employeeId, adminId);
  assert.equal((await call('/api/login', { email: 'v@test.in', password: 'password123', portal: 'staff' })).status, 403);
  assert.equal((await call('/api/login', { email: 'v@test.in', password: 'password123', portal: 'staff', employeeId: v.data.employeeId })).status, 200);
  // customer: email+password only, no ID issued
  const c = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' });
  assert.equal(c.status, 200);
  assert.equal(c.data.user.employeeId, null);
});
