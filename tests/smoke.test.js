const { test, before, after } = require('node:test');
const assert = require('node:assert');
process.env.DATA_FILE = require('os').tmpdir() + '/parkos-test-' + Date.now() + '.json';
const { server, bill, PLATE } = require('../server.js');
let base, token, adminId;
before(async () => { await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port; });
after(() => server.close());
async function call(p, body, auth) {
  const tok = typeof auth === 'string' ? auth : token;
  const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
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

test('customer history: plate/email linking, stats, isolation', async () => {
  // customer with a saved plate (registered in portal test as c@test.in, no plate)
  const custLogin = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' });
  const cust = custLogin.data.token;
  // staff checks in a car with the customer's email -> linked by email
  const e1 = await call('/api/entry', { plate: 'MH12AB1234', siteId: 'saket', customerEmail: 'c@test.in' }, true);
  assert.equal(e1.status, 201); assert.equal(e1.data.linkedBy, 'email');
  await call('/api/exit', { id: e1.data.id, method: 'upi' }, true);
  // staff checks in an unknown plate, no email -> unlinked until claimed
  const e2 = await call('/api/entry', { plate: 'KA05MN4321', siteId: 'saket' }, true);
  assert.equal(e2.data.customerId, null);
  await call('/api/exit', { id: e2.data.id }, true);
  // unrelated visit must never appear
  const e3 = await call('/api/entry', { plate: 'UP16CD9999', siteId: 'saket' }, true);
  await call('/api/exit', { id: e3.data.id }, true);

  let st = await call('/api/state', null, cust);
  assert.equal(st.data.history.stats.totalVisits, 1);
  assert.equal(st.data.history.sessions[0].linkedBy, 'email');
  assert.equal(st.data.history.stats.paymentsCount, 1);
  assert.ok(!st.data.history.sessions.some(s => s.plate === 'KA05MN4321'));

  // customer links their plate -> past session + payment appear, labelled plate
  assert.equal((await call('/api/vehicles', { plate: 'ka05mn4321' }, cust)).status, 200);
  assert.equal((await call('/api/vehicles', { plate: 'BAD' }, cust)).status, 400);
  st = await call('/api/state', null, cust);
  assert.equal(st.data.history.stats.totalVisits, 2);
  assert.equal(st.data.history.stats.completedVisits, 2);
  assert.equal(st.data.history.stats.paymentsCount, 2);
  assert.equal(st.data.history.stats.totalSpent, 0); // grace period bills
  assert.ok(st.data.history.plates.includes('KA05MN4321'));
  assert.equal(st.data.history.sessions.find(s => s.plate === 'KA05MN4321').linkedBy, 'plate');
  assert.ok(!st.data.history.sessions.some(s => s.plate === 'UP16CD9999'));
  assert.ok(st.data.history.stats.lastVisitAt > 0);

  // future entry with the known plate auto-links; reservation shows in history
  const e4 = await call('/api/entry', { plate: 'KA05MN4321', siteId: 'saket' }, true);
  assert.equal(e4.data.linkedBy, 'plate');
  await call('/api/exit', { id: e4.data.id }, true);
  assert.equal((await call('/api/reserve', { plate: 'KA05MN4321', siteId: 'saket' }, cust)).status, 201);
  st = await call('/api/state', null, cust);
  assert.equal(st.data.history.stats.totalVisits, 3);
  assert.equal(st.data.history.stats.reservationsCount, 1);
  assert.equal(st.data.history.reservations[0].plate, 'KA05MN4321');

  // staff cannot use the customer vehicle endpoint; staff state has no history
  assert.equal((await call('/api/vehicles', { plate: 'DL8CAF1234' }, true)).status, 403);
  const adminState = await call('/api/state', null, true);
  assert.equal(adminState.data.history, null);
});
