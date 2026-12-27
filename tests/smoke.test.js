const { test, before, after } = require('node:test');
const assert = require('node:assert');
process.env.DATA_FILE = require('os').tmpdir() + '/parkos-test-' + Date.now() + '.json';
const { server, bill, PLATE, expireReservations } = require('../server.js');
let base, token, adminId;
before(async () => { await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port; });
after(() => server.close());
async function call(p, body, auth) {
  const tok = typeof auth === 'string' ? auth : token;
  const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
}
test('plate validation', () => { assert.ok(PLATE.test('DL8CAF1234')); assert.ok(!PLATE.test('HELLO')); });
test('billing grace and per-day cap', () => {
  const site = { tariff: { graceMin: 15, hourly: 40, dailyCap: 400 } };
  assert.equal(bill(site, 0, 10 * 60000).amount, 0);          // grace
  assert.equal(bill(site, 0, 75 * 60000).amount, 40);         // 1 billable hour
  assert.equal(bill(site, 0, 24 * 3600000).amount, 400);      // one capped day
  assert.equal(bill(site, 0, 25 * 3600000).amount, 440);      // cap + 1 hour, not cap once per stay
  assert.equal(bill(site, 0, 48 * 3600000).amount, 800);      // two capped days
  assert.equal(bill(site, 0, 49 * 3600000).amount, 840);
  assert.equal(bill(site, 0, 72 * 3600000).amount, 1200);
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
  assert.equal(cross.status, 401);
  assert.equal(cross.data.error, 'Invalid email, password or employee ID');
  // no portal chosen
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123' })).status, 400);
  // customer registers, then staff tab rejects them, customer tab accepts
  assert.equal((await call('/api/register', { name: 'Cust', email: 'c@test.in', password: 'password123' })).status, 201);
  const cross2 = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'staff' });
  assert.equal(cross2.status, 401);
  assert.equal(cross2.data.error, cross.data.error); // identical: no oracle
  assert.equal((await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' })).status, 200);
  // one email = one account across portals: staff email cannot re-register as customer
  assert.equal((await call('/api/register', { name: 'Dup', email: 'A@test.in', password: 'password123' })).status, 409);
  assert.equal((await call('/api/register', { name: 'Dup', email: 'c@test.in', password: 'otherpass123' })).status, 409);
});

test('employee ID: admin may leave it blank, other staff need it, customer does not', async () => {
  // admin lockout recovery: blank ID + email/password signs in and the ID
  // is returned so the UI can show it prominently to note down
  const blank = await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff' });
  assert.equal(blank.status, 200);
  assert.equal(blank.data.user.employeeId, adminId);
  const blank2 = await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: '  ' });
  assert.equal(blank2.status, 200);
  // a wrong non-blank ID is still rejected, even for the admin
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: 'PK-WRONG1' })).status, 401);
  // correct ID (case-insensitive) works
  assert.equal((await call('/api/login', { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: adminId.toLowerCase() })).status, 200);
  // admin creates valet -> gets employee ID once in response
  const v = await call('/api/staff', { name: 'Valet', email: 'v@test.in', password: 'password123', role: 'valet', siteId: 'saket' }, true);
  assert.equal(v.status, 201);
  assert.match(v.data.employeeId, /^PK-[A-Z0-9]{6}$/);
  assert.notEqual(v.data.employeeId, adminId);
  assert.equal((await call('/api/login', { email: 'v@test.in', password: 'password123', portal: 'staff' })).status, 401);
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

test('generic login errors: unknown email, wrong password, wrong portal, wrong employee ID all identical', async () => {
  const attempts = [
    { email: 'nobody@test.in', password: 'password123', portal: 'customer' },
    { email: 'c@test.in', password: 'wrongpassword', portal: 'customer' },
    { email: 'c@test.in', password: 'password123', portal: 'staff', employeeId: 'PK-XXXXXX' },
    { email: 'a@test.in', password: 'password123', portal: 'staff', employeeId: 'PK-WRONG1' },
  ];
  const results = [];
  for (const a of attempts) results.push(await call('/api/login', a));
  for (const r of results) {
    assert.equal(r.status, 401);
    assert.deepEqual(r.data, { error: 'Invalid email, password or employee ID' });
  }
});

test('site-scope authz: staff pinned to own site on entry/exit/staff/valet', async () => {
  // manager + valet at saket (v@test.in valet already exists from earlier test)
  const mgr = await call('/api/staff', { name: 'Mgr', email: 'm@test.in', password: 'password123', role: 'manager', siteId: 'saket' }, true);
  assert.equal(mgr.status, 201);
  const mgrLogin = await call('/api/login', { email: 'm@test.in', password: 'password123', portal: 'staff', employeeId: mgr.data.employeeId });
  assert.equal(mgrLogin.status, 200);
  const mgrTok = mgrLogin.data.token;
  // valet at andheri, created by admin
  const v2 = await call('/api/staff', { name: 'Valet2', email: 'v2@test.in', password: 'password123', role: 'valet', siteId: 'andheri' }, true);
  assert.equal(v2.status, 201);

  // entry at another site is refused for manager; own site works
  assert.equal((await call('/api/entry', { plate: 'DL1CAB1111', siteId: 'andheri' }, mgrTok)).status, 403);
  assert.equal((await call('/api/entry', { plate: 'DL1CAB1111', siteId: 'nowhere' }, mgrTok)).status, 400);
  // admin parks a car at andheri; saket manager cannot exit it, admin can
  const e = await call('/api/entry', { plate: 'MH02CD2222', siteId: 'andheri' }, true);
  assert.equal(e.status, 201);
  assert.equal((await call('/api/exit', { id: e.data.id }, mgrTok)).status, 403);
  assert.equal((await call('/api/exit', { id: e.data.id }, true)).status, 200);
  // staff creation: other site refused, creating a manager refused, own-site valet ok
  assert.equal((await call('/api/staff', { name: 'X', email: 'x1@test.in', password: 'password123', role: 'valet', siteId: 'andheri' }, mgrTok)).status, 403);
  assert.equal((await call('/api/staff', { name: 'X', email: 'x2@test.in', password: 'password123', role: 'manager', siteId: 'saket' }, mgrTok)).status, 403);
  assert.equal((await call('/api/staff', { name: 'X', email: 'x3@test.in', password: 'password123', role: 'valet', siteId: 'saket' }, mgrTok)).status, 201);
  // manager staff list: own site only, no other employee IDs, no customers/other sites
  const st = await call('/api/state', null, mgrTok);
  assert.ok(st.data.staff.length >= 2);
  assert.ok(st.data.staff.every(u => u.siteId === 'saket'));
  assert.ok(!st.data.staff.some(u => u.email === 'v2@test.in' || u.email === 'c@test.in' || u.email === 'a@test.in'));
  for (const u of st.data.staff)
    if (u.email !== 'm@test.in') assert.equal(u.employeeId, null, 'employee ID leaked for ' + u.email);
  assert.equal(st.data.staff.find(u => u.email === 'm@test.in').employeeId, mgr.data.employeeId);
  // admin still sees everyone with employee IDs
  const adminSt = await call('/api/state', null, true);
  assert.ok(adminSt.data.staff.some(u => u.email === 'v2@test.in' && u.employeeId === v2.data.employeeId));

  // valet advance: customer cannot, other-site staff cannot, own-site staff can
  const custLogin = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' });
  const cust = custLogin.data.token;
  const req1 = await call('/api/valet', { action: 'request', plate: 'DL8CAF1234', siteId: 'saket' }, cust);
  assert.equal(req1.status, 201);
  assert.equal((await call('/api/valet', { id: req1.data.id }, cust)).status, 403);
  const v2Login = await call('/api/login', { email: 'v2@test.in', password: 'password123', portal: 'staff', employeeId: v2.data.employeeId });
  assert.equal((await call('/api/valet', { id: req1.data.id }, v2Login.data.token)).status, 403);
  const adv = await call('/api/valet', { id: req1.data.id }, mgrTok);
  assert.equal(adv.status, 200); assert.equal(adv.data.status, 'accepted');
  // duplicate open valet request for same plate+site refused; invalid plate refused
  assert.equal((await call('/api/valet', { action: 'request', plate: 'DL8CAF1234', siteId: 'saket' }, cust)).status, 409);
  assert.equal((await call('/api/valet', { action: 'request', plate: 'NOPE', siteId: 'saket' }, cust)).status, 400);
});

test('reservation cap 3, cancel frees bay and slot, expiry frees bay', async () => {
  const reg = await call('/api/register', { name: 'Res', email: 'r@test.in', password: 'password123' });
  assert.equal(reg.status, 201);
  const cust = (await call('/api/login', { email: 'r@test.in', password: 'password123', portal: 'customer' })).data.token;
  const plates = ['DL1AA1001', 'DL1AA1002', 'DL1AA1003'];
  const made = [];
  for (const plate of plates) {
    const r = await call('/api/reserve', { plate, siteId: 'saket' }, cust);
    assert.equal(r.status, 201);
    assert.ok(r.data.expiresAt > Date.now() && r.data.expiresAt <= Date.now() + 2 * 3600000 + 5000);
    made.push(r.data);
  }
  // 4th held reservation hits the cap
  const fourth = await call('/api/reserve', { plate: 'DL1AA1004', siteId: 'saket' }, cust);
  assert.equal(fourth.status, 409);
  assert.match(fourth.data.error, /3 reservations/);
  // someone else cannot cancel my reservation
  const other = (await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' })).data.token;
  assert.equal((await call('/api/reserve/cancel', { id: made[0].id }, other)).status, 403);
  // owner cancels -> bay freed, cap slot back
  const cancelled = await call('/api/reserve/cancel', { id: made[0].id }, cust);
  assert.equal(cancelled.status, 200); assert.equal(cancelled.data.status, 'cancelled');
  const st = await call('/api/state', null, cust);
  assert.equal(st.data.bays.find(b => b.id === made[0].bayId).status, 'free');
  assert.equal((await call('/api/reserve', { plate: 'DL1AA1004', siteId: 'saket' }, cust)).status, 201);
  // cancelling twice is a conflict
  assert.equal((await call('/api/reserve/cancel', { id: made[0].id }, cust)).status, 409);
  // expiry logic (unit): held past TTL expires and frees the bay; live hold untouched
  const fake = {
    bays: [{ id: 'b1', status: 'reserved' }, { id: 'b2', status: 'reserved' }],
    reservations: [
      { id: 'r1', bayId: 'b1', status: 'held', at: 0, expiresAt: 1000 },
      { id: 'r2', bayId: 'b2', status: 'held', at: 0, expiresAt: 9999999999999 },
      { id: 'r3', bayId: 'b1', status: 'cancelled', at: 0 },
    ],
  };
  assert.equal(expireReservations(2000, fake), 1);
  assert.equal(fake.reservations[0].status, 'expired');
  assert.equal(fake.bays[0].status, 'free');
  assert.equal(fake.reservations[1].status, 'held');
  assert.equal(fake.bays[1].status, 'reserved');
});

test('logout revokes the session server-side', async () => {
  const login = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' });
  const tok = login.data.token;
  assert.equal((await call('/api/state', null, tok)).status, 200);
  assert.equal((await call('/api/logout', {}, tok)).status, 200);
  assert.equal((await call('/api/state', null, tok)).status, 401);
  // other sessions for the same account keep working
  const again = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' });
  assert.equal((await call('/api/state', null, again.data.token)).status, 200);
});

test('body size cap and invalid JSON', async () => {
  const big = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@test.in', password: 'x'.repeat(20000), portal: 'staff' }) });
  assert.equal(big.status, 413);
  const bad = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
  assert.equal(bad.status, 400);
});

test('login rate limit: repeated failures get 429', async () => {
  let last;
  for (let i = 0; i < 11; i++)
    last = await call('/api/login', { email: 'rl@test.in', password: 'wrongpassword', portal: 'customer' });
  assert.equal(last.status, 429);
  // a different account from the same IP is not locked out by that
  const okLogin = await call('/api/login', { email: 'c@test.in', password: 'password123', portal: 'customer' });
  assert.equal(okLogin.status, 200);
});
