const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');

// Legacy account created before employee IDs existed: no employeeId field.
// First sign-in (ID left blank) must auto-issue one and return it, so the
// UI can show it; the next sign-in can use it (or, as admin, blank again).
const salt = 'legacytestsalt0123456789abcdef';
const dataFile = os.tmpdir() + '/parkos-legacy-test-' + Date.now() + '.json';
fs.writeFileSync(dataFile, JSON.stringify({
  users: [{
    id: 'legacy-admin', name: 'Old Admin', email: 'old@test.in', role: 'admin',
    siteId: null, plates: [], salt,
    hash: crypto.pbkdf2Sync('password123', salt, 210000, 32, 'sha256').toString('hex'),
    createdAt: 0,
  }],
  sessions: [],
  sites: [{ id: 'saket', name: 'Saket, Delhi', tariff: { graceMin: 15, hourly: 40, dailyCap: 400, lostTicket: 200 } }],
  bays: [], parking: [], reservations: [], valet: [], payments: [], audit: [],
}));
process.env.DATA_FILE = dataFile;
const { server } = require('../server.js');
let base;
before(async () => { await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port; });
after(() => server.close());

async function login(body) {
  const r = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}

test('legacy admin without employee ID: blank sign-in auto-issues and shows ID', async () => {
  const first = await login({ email: 'old@test.in', password: 'password123', portal: 'staff' });
  assert.equal(first.status, 200);
  assert.equal(first.data.employeeIdIssued, true);
  assert.match(first.data.user.employeeId, /^PK-[A-Z0-9]{6}$/);
  const issued = first.data.user.employeeId;
  // issued ID works next time; blank still works for the admin; wrong fails
  assert.equal((await login({ email: 'old@test.in', password: 'password123', portal: 'staff', employeeId: issued })).status, 200);
  assert.equal((await login({ email: 'old@test.in', password: 'password123', portal: 'staff' })).status, 200);
  assert.equal((await login({ email: 'old@test.in', password: 'password123', portal: 'staff', employeeId: 'PK-WRONG1' })).status, 401);
  // sidebar state carries the ID so it stays visible after sign-in
  const r = await fetch(base + '/api/state', { headers: { Authorization: 'Bearer ' + first.data.token } });
  const st = await r.json();
  assert.equal(st.user.employeeId, issued);
});
