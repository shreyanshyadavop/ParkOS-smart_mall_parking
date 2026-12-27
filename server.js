'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Abuse / safety limits (see SECURITY.md — keep the two in sync).
const MAX_BODY_BYTES = 16 * 1024;          // JSON request body cap -> 413
const LOGIN_MAX_FAILURES = 10;             // failed sign-ins per IP+email ...
const LOGIN_WINDOW_MS = 10 * 60 * 1000;    // ... inside this window -> 429
const QUICKPAY_MAX_PER_MIN = 30;           // public plate lookups per IP
const MAX_ACTIVE_RESERVATIONS = 3;         // held reservations per account
const RESERVATION_TTL_MS = 2 * 60 * 60 * 1000; // a hold expires after 2h
const SESSION_TTL_MS = 7 * 864e5;
const STAFF_ROLES = ['admin', 'manager', 'valet'];
const BAY_TYPES = ['standard', 'compact', 'ev', 'premium', 'accessible'];
const LOGIN_ERROR = 'Invalid email, password or employee ID';

function seedBays(siteId) {
  const bays = [];
  const types = ['standard','standard','standard','compact','ev','premium','accessible'];
  for (let floor = 1; floor <= 2; floor++)
    for (let i = 1; i <= 30; i++)
      bays.push({ id: `${siteId}-F${floor}-${String(i).padStart(2,'0')}`, siteId, floor, label: `F${floor}-${String(i).padStart(2,'0')}`, type: types[i % types.length], status: 'free' });
  return bays;
}
function freshDb() {
  const sites = [
    { id:'saket', name:'Saket, Delhi', tariff:{ graceMin:15, hourly:40, dailyCap:400, lostTicket:200 } },
    { id:'andheri', name:'Andheri, Mumbai', tariff:{ graceMin:15, hourly:50, dailyCap:500, lostTicket:250 } },
  ];
  return { users:[], sessions:[], sites, bays:[...seedBays('saket'),...seedBays('andheri')], parking:[], reservations:[], valet:[], payments:[], audit:[] };
}
let db = freshDb();
let storageMode = 'json';
// JSON fallback loads synchronously (local dev + tests). With DATABASE_URL,
// initStorage() replaces this with the Postgres row before listening.
if (!process.env.DATABASE_URL) {
  try { db = JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); }
  catch { db = freshDb(); }
}
let pgPool = null;
let saveQueue = Promise.resolve();
// Storage: if DATABASE_URL is set (e.g. Supabase Postgres), the whole state
// lives in one JSONB row (parkos_state) so it survives Render restarts and
// redeploys. Without it, state is a local JSON file (DATA_FILE) — fine for
// local dev, ephemeral on Render's free tier. The in-memory shape is the
// same either way; only load/save differ.
function save(){
  if (!pgPool) {
    const tmp = DATA_FILE+'.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db,null,2)); fs.renameSync(tmp, DATA_FILE);
    return Promise.resolve();
  }
  const snapshot = JSON.stringify(db);
  // Serialize writes so a slow upsert can never overwrite a newer state.
  saveQueue = saveQueue.then(() => pgPool.query(
    'INSERT INTO parkos_state (id, data) VALUES (1, $1::jsonb) ' +
    'ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [snapshot]))
    .catch(err => console.error('ParkOS: Postgres save failed:', err.message));
  return saveQueue;
}
async function initStorage(){
  const url = process.env.DATABASE_URL;
  if (!url) return storageMode; // JSON fallback already loaded above
  const { Pool } = require('pg');
  pgPool = new Pool({ connectionString: url,
    ssl: /supabase|sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined,
    max: 3 });
  await pgPool.query('CREATE TABLE IF NOT EXISTS parkos_state (id int PRIMARY KEY, data jsonb NOT NULL)');
  const { rows } = await pgPool.query('SELECT data FROM parkos_state WHERE id = 1');
  if (rows.length && rows[0].data && Array.isArray(rows[0].data.users)) db = rows[0].data;
  else { db = freshDb(); await save(); }
  storageMode = 'postgres';
  return storageMode;
}
function hashPw(pw, salt){ return crypto.pbkdf2Sync(pw, salt, 210000, 32, 'sha256').toString('hex'); }
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
function genEmployeeId(){
  // e.g. PK-7K2QX9 — no 0/O/1/I so it survives being read aloud at the gate.
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do { id = 'PK-' + Array.from(crypto.randomBytes(6), b => chars[b % chars.length]).join(''); }
  while (db.users.some(u => u.employeeId === id));
  return id;
}
function normPlate(p){ return (p||'').toString().toUpperCase().replace(/[\s-]/g,''); }
const isStaff = u => STAFF_ROLES.includes(u.role);
const validSite = id => db.sites.some(s => s.id === id);
// Site scope: admin works across sites; every other staff account is pinned
// to its own site. Customers may reserve / request valet at any real site
// (choosing a mall is the product), but never act as staff anywhere.
function canAccessSite(user, siteId){
  return user.role === 'admin' || user.siteId === siteId;
}
function scopedSite(user, requested, { customerAnySite = false } = {}){
  const siteId = requested || user.siteId || 'saket';
  if (!validSite(siteId)) return { status:400, error:'Unknown site' };
  if (user.role === 'customer')
    return customerAnySite || user.siteId === siteId
      ? { siteId } : { status:403, error:'Not allowed for this site' };
  return canAccessSite(user, siteId)
    ? { siteId } : { status:403, error:'Not allowed for this site' };
}
function validAccountFields(b){
  return typeof b.name === 'string' && b.name.trim().length >= 1 && b.name.length <= 80
    && typeof b.email === 'string' && b.email.length <= 254 && /^\S+@\S+\.\S+$/.test(b.email.trim())
    && typeof b.password === 'string' && b.password.length >= 8 && b.password.length <= 128;
}
function makeUser(name,email,password,role,siteId,plate){
  const salt = crypto.randomBytes(16).toString('hex');
  return { id:crypto.randomUUID(), name:name.trim(), email:email.trim().toLowerCase(), role, siteId:siteId||null,
    employeeId: STAFF_ROLES.includes(role) ? genEmployeeId() : null,
    plates: plate ? [normPlate(plate)] : [],
    salt, hash:hashPw(password,salt), createdAt:Date.now() };
}
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
function auth(req){
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const h = tokenHash(m[1]);
  const s = db.sessions.find(x => x.tokenHash === h && x.expires > Date.now());
  return s ? db.users.find(u => u.id === s.userId) || null : null;
}
function send(res, code, obj){
  res.writeHead(code, { 'Content-Type':'application/json', 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' });
  res.end(JSON.stringify(obj));
}
function httpError(status, message){ const e = new Error(message); e.status = status; return e; }
function body(req){
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let tooBig = false;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { tooBig = true; chunks.length = 0; return; } // drain, don't buffer
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return reject(httpError(413, 'Request body too large'));
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(httpError(400, 'Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}
const PLATE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$|^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/;
function bill(site, entryAt, exitAt){
  const mins = Math.max(0, Math.round((exitAt-entryAt)/60000));
  if (mins <= site.tariff.graceMin) return { mins, amount:0 };
  // Daily cap applies per 24h block of billable time, not once per stay:
  // 25h = one capped day + 1 hour, 49h = two capped days + 1 hour.
  const billable = mins - site.tariff.graceMin;
  const fullDays = Math.floor(billable / 1440);
  const restMins = billable % 1440;
  const rest = Math.min(Math.ceil(restMins / 60) * site.tariff.hourly, site.tariff.dailyCap);
  return { mins, amount: fullDays * site.tariff.dailyCap + rest };
}
// Held reservations expire after RESERVATION_TTL_MS (legacy rows without
// expiresAt count from when they were made); the bay goes back to free
// unless another live hold covers it. Returns how many expired.
function expireReservations(now = Date.now(), database = db){
  let changed = 0;
  for (const r of database.reservations) {
    if (r.status !== 'held') continue;
    const expiresAt = r.expiresAt || (r.at || 0) + RESERVATION_TTL_MS;
    if (expiresAt > now) continue;
    r.status = 'expired'; changed++;
    const bay = database.bays.find(x => x.id === r.bayId);
    if (bay && bay.status === 'reserved'
        && !database.reservations.some(x => x.bayId === bay.id && x.status === 'held'))
      bay.status = 'free';
  }
  return changed;
}
function freeBayIfUnheld(bayId){
  const bay = db.bays.find(x => x.id === bayId);
  if (bay && bay.status === 'reserved'
      && !db.reservations.some(x => x.bayId === bay.id && x.status === 'held'))
    bay.status = 'free';
}
// Simple in-memory rate limiting. Per-process only (single-process server);
// a restart clears it. Keyed by client IP + email for sign-in so one
// attacker cannot lock a victim out from everywhere, only from their IP.
const loginFailures = new Map();
const quickpayHits = new Map();
function clientIp(req){
  const xff = (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim();
  return xff || req.socket.remoteAddress || 'unknown';
}
function pruneHits(map, key, windowMs, now){
  const hits = (map.get(key) || []).filter(t => now - t < windowMs);
  if (hits.length) map.set(key, hits); else map.delete(key);
  return hits;
}
function loginRateLimited(req, email){
  return pruneHits(loginFailures, clientIp(req) + '|' + email, LOGIN_WINDOW_MS, Date.now()).length >= LOGIN_MAX_FAILURES;
}
function recordLoginFailure(req, email){
  const key = clientIp(req) + '|' + email, now = Date.now();
  const hits = pruneHits(loginFailures, key, LOGIN_WINDOW_MS, now);
  hits.push(now); loginFailures.set(key, hits);
  if (loginFailures.size > 10000) for (const k of loginFailures.keys()) pruneHits(loginFailures, k, LOGIN_WINDOW_MS, now);
}
// Plates we can honestly associate with a customer: plates they saved on
// their account, plus plates from their own reservations / valet requests /
// already-linked sessions. A plate match is an association, not proof of
// ownership — the UI says so wherever plate-linked records are shown.
function knownPlates(user){
  const plates = new Set(user.plates || []);
  for (const r of [...db.reservations, ...db.valet, ...db.parking])
    if (r.customerId === user.id && r.plate) plates.add(normPlate(r.plate));
  return plates;
}
function linkedBy(rec, user, plates){
  if (rec.customerId === user.id) return rec.linkedBy || 'account';
  if (rec.plate && plates.has(normPlate(rec.plate))) return 'plate';
  return null;
}
function customerHistory(user){
  const plates = knownPlates(user);
  const sessions = db.parking
    .map(p => ({ ...p, linkedBy: linkedBy(p, user, plates) }))
    .filter(p => p.linkedBy)
    .sort((a,b) => b.entryAt - a.entryAt);
  const payments = db.payments
    .map(p => ({ ...p, linkedBy: linkedBy(p, user, plates) }))
    .filter(p => p.linkedBy)
    .sort((a,b) => b.at - a.at);
  const reservations = db.reservations
    .filter(r => r.customerId === user.id)
    .sort((a,b) => (b.at||0) - (a.at||0));
  const closed = sessions.filter(s => s.status === 'closed');
  return {
    plates: [...plates],
    sessions, payments, reservations,
    stats: {
      totalVisits: sessions.length,
      completedVisits: closed.length,
      activeVisits: sessions.length - closed.length,
      totalSpent: payments.reduce((a,p) => a + (p.amount||0), 0),
      paymentsCount: payments.length,
      reservationsCount: reservations.length,
      lastVisitAt: sessions.length ? sessions[0].entryAt : null,
    },
  };
}
function publicState(user){
  const siteIds = user.role==='admin' ? db.sites.map(s=>s.id) : [user.siteId].filter(Boolean);
  const seeAll = isStaff(user);
  const history = seeAll ? null : customerHistory(user);
  // Staff list: admin sees everyone; a manager sees only staff at their own
  // site, and nobody else's employee ID (it is a sign-in factor).
  let staff = [];
  if (user.role === 'admin')
    staff = db.users.map(u => ({ id:u.id, name:u.name, email:u.email, role:u.role, siteId:u.siteId, employeeId:u.employeeId||null }));
  else if (user.role === 'manager')
    staff = db.users
      .filter(u => isStaff(u) && u.siteId === user.siteId)
      .map(u => ({ id:u.id, name:u.name, email:u.email, role:u.role, siteId:u.siteId,
                   employeeId: u.id === user.id ? (u.employeeId||null) : null }));
  return {
    user:{ id:user.id,name:user.name,email:user.email,role:user.role,siteId:user.siteId,employeeId:user.employeeId||null,plates:user.plates||[] },
    sites: db.sites,
    bays: db.bays.filter(b=>siteIds.length===0||siteIds.includes(b.siteId)||user.role==='customer'),
    parking: seeAll ? db.parking.filter(p=>siteIds.includes(p.siteId)) : history.sessions,
    reservations: seeAll ? db.reservations.filter(r=>siteIds.includes(r.siteId)) : history.reservations,
    valet: db.valet.filter(v=>seeAll ? siteIds.includes(v.siteId) : v.customerId===user.id),
    payments: seeAll ? db.payments.filter(p=>siteIds.includes(p.siteId)) : history.payments,
    history,
    staff,
  };
}

const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url, 'http://x');
  try{
    if (url.pathname.startsWith('/api/') && expireReservations()) await save();
    if (url.pathname==='/api/health') return send(res,200,{ok:true,setupNeeded:db.users.length===0,storage:storageMode});
    if (req.method==='POST' && url.pathname==='/api/setup'){
      if (db.users.length) return send(res,409,{error:'Setup already done'});
      const b=await body(req);
      if(!validAccountFields(b)) return send(res,400,{error:'Name, valid email and 8+ char password required'});
      const u=makeUser(b.name,b.email,b.password,'admin',null); db.users.push(u); await save();
      return send(res,201,{ok:true,employeeId:u.employeeId});
    }
    if (req.method==='POST' && url.pathname==='/api/register'){
      const b=await body(req);
      if(!validAccountFields(b)) return send(res,400,{error:'Name, valid email and 8+ char password required'});
      if(b.siteId && !validSite(b.siteId)) return send(res,400,{error:'Unknown site'});
      if(db.users.some(u=>u.email===b.email.trim().toLowerCase())) return send(res,409,{error:'This email already has a ParkOS account (staff or customer). Sign in instead.'});
      if(b.plate && !PLATE.test(normPlate(b.plate))) return send(res,400,{error:'Invalid Indian plate format'});
      db.users.push(makeUser(b.name,b.email,b.password,'customer',b.siteId||'saket',b.plate)); await save();
      return send(res,201,{ok:true});
    }
    if (req.method==='POST' && url.pathname==='/api/login'){
      const b=await body(req);
      // Portal partition: the sign-in screen asks Staff or Customer first,
      // and the account's role must match that choice. One email = one
      // account across both portals (enforced at register/staff creation),
      // so identical credentials can never cross into the other portal.
      // Every credential failure returns the same generic error, so the
      // response never reveals whether the email exists, which portal the
      // account belongs to, or whether the employee ID was the problem.
      if(!['staff','customer'].includes(b.portal)) return send(res,400,{error:'Choose Staff or Customer to sign in'});
      const email=(b.email||'').toString().trim().toLowerCase();
      if (loginRateLimited(req, email))
        return send(res,429,{error:'Too many sign-in attempts. Wait a few minutes and try again.'});
      const fail = () => { recordLoginFailure(req, email); return send(res,401,{error:LOGIN_ERROR}); };
      const u=db.users.find(x=>x.email===email);
      // Run the same PBKDF2 work for unknown emails (timing side channel).
      const candidate = hashPw((b.password||'').toString(), u ? u.salt : DUMMY_SALT);
      const ok = u && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(u.hash));
      if(!ok) return fail();
      if((b.portal==='staff') !== isStaff(u)) return fail();
      // Staff sign-in needs a third factor: the employee ID issued when
      // the account was created. Customers sign in with email+password.
      // Exception: the admin (the account that owns the system) may leave
      // the ID blank and sign in with email+password alone — otherwise an
      // admin who never noted the ID shown once at setup is locked out
      // forever, with nobody above them to recover it. The ID is returned
      // in the response and shown prominently so they can note it. A
      // wrong non-blank ID still fails, and manager/valet accounts still
      // require their ID.
      let employeeIdIssued = false;
      if (isStaff(u)) {
        const givenId = (b.employeeId||'').toString().trim().toUpperCase();
        if (!u.employeeId) { u.employeeId = genEmployeeId(); employeeIdIssued = true; }
        else if (givenId !== u.employeeId && !(u.role === 'admin' && !givenId))
          return fail();
      }
      loginFailures.delete(clientIp(req) + '|' + email);
      const token=crypto.randomBytes(32).toString('hex');
      db.sessions = db.sessions.filter(s => s.expires > Date.now());
      db.sessions.push({tokenHash:tokenHash(token),userId:u.id,expires:Date.now()+SESSION_TTL_MS}); await save();
      return send(res,200,{token,employeeIdIssued,user:{name:u.name,role:u.role,employeeId:u.employeeId||null}});
    }
    if (url.pathname==='/api/quickpay' && req.method==='GET'){
      const hits = pruneHits(quickpayHits, clientIp(req), 60000, Date.now());
      if (hits.length >= QUICKPAY_MAX_PER_MIN) return send(res,429,{error:'Too many lookups. Wait a minute and try again.'});
      hits.push(Date.now()); quickpayHits.set(clientIp(req), hits);
      const plate=normPlate(url.searchParams.get('plate'));
      const p=db.parking.find(x=>x.plate===plate&&x.status==='active');
      if(!p) return send(res,404,{error:'No active parking for this plate'});
      const site=db.sites.find(s=>s.id===p.siteId);
      return send(res,200,{plate:plate.slice(0,2)+'••'+plate.slice(-4),bay:p.bayLabel,site:site.name,...bill(site,p.entryAt,Date.now())});
    }
    // everything below needs auth
    const user=auth(req);
    if(url.pathname.startsWith('/api/')){
      if(!user) return send(res,401,{error:'Login required'});
      if(url.pathname==='/api/state' && req.method==='GET') return send(res,200,publicState(user));
      const b=await body(req);
      if(url.pathname==='/api/logout' && req.method==='POST'){
        // Revoke this session server-side; the token stops working even if
        // a copy of it survives in the browser.
        const h = tokenHash(/^Bearer (.+)$/.exec(req.headers.authorization)[1]);
        db.sessions = db.sessions.filter(s => s.tokenHash !== h); await save();
        return send(res,200,{ok:true});
      }
      if(url.pathname==='/api/staff' && req.method==='POST'){
        if(!['admin','manager'].includes(user.role)) return send(res,403,{error:'Not allowed'});
        if(!['manager','valet','customer'].includes(b.role)) return send(res,400,{error:'Invalid role'});
        if(b.role==='manager' && user.role!=='admin')
          return send(res,403,{error:'Only an admin can create manager accounts'});
        if(!validAccountFields(b)) return send(res,400,{error:'Name, valid email and 8+ char password required'});
        const scope = scopedSite(user, b.siteId);
        if(scope.error) return send(res,scope.status,{error:scope.error});
        if(db.users.some(u=>u.email===b.email.trim().toLowerCase())) return send(res,409,{error:'This email already has a ParkOS account (staff or customer)'});
        const nu=makeUser(b.name,b.email,b.password,b.role,scope.siteId);
        db.users.push(nu); await save();
        return send(res,201,{ok:true,employeeId:nu.employeeId});
      }
      if(url.pathname==='/api/entry' && req.method==='POST'){
        if(!isStaff(user)) return send(res,403,{error:'Staff only'});
        const scope = scopedSite(user, b.siteId);
        if(scope.error) return send(res,scope.status,{error:scope.error});
        const siteId = scope.siteId;
        const plate=normPlate(b.plate);
        if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
        if(b.type && !BAY_TYPES.includes(b.type)) return send(res,400,{error:'Unknown bay type'});
        if(db.parking.some(p=>p.plate===plate&&p.status==='active')) return send(res,409,{error:'Vehicle already inside'});
        const bay=db.bays.find(x=>x.siteId===siteId&&x.status==='free'&&(!b.type||x.type===b.type))||db.bays.find(x=>x.siteId===siteId&&x.status==='free');
        if(!bay) return send(res,409,{error:'Parking full'});
        bay.status='occupied';
        // Link to a customer account when staff supplies the customer's
        // email, or when the plate is already known on a customer account
        // (saved plate / their reservation / valet request). The basis is
        // recorded so history can label how each record was matched.
        let customerId=null, linked=null;
        if (b.customerId && db.users.some(u=>u.id===b.customerId&&u.role==='customer')) {
          customerId=b.customerId; linked='account';
        }
        if (!customerId && b.customerEmail) {
          const cust=db.users.find(u=>u.role==='customer'&&u.email===b.customerEmail.toString().trim().toLowerCase());
          if (cust) { customerId=cust.id; linked='email'; }
        }
        if (!customerId) {
          const cust=db.users.find(u=>u.role==='customer'&&knownPlates(u).has(plate));
          if (cust) { customerId=cust.id; linked='plate'; }
        }
        const rec={id:crypto.randomUUID(),plate,siteId,bayId:bay.id,bayLabel:bay.label,entryAt:Date.now(),status:'active',customerId,linkedBy:linked,ticket:crypto.randomBytes(5).toString('hex').toUpperCase()};
        db.parking.push(rec); await save();
        return send(res,201,rec);
      }
      if(url.pathname==='/api/exit' && req.method==='POST'){
        if(!isStaff(user)) return send(res,403,{error:'Staff only'});
        const p=db.parking.find(x=>x.id===b.id&&x.status==='active');
        if(!p) return send(res,404,{error:'Active session not found'});
        if(!canAccessSite(user,p.siteId)) return send(res,403,{error:'Not allowed for this site'});
        const site=db.sites.find(s=>s.id===p.siteId);
        const q=bill(site,p.entryAt,Date.now());
        p.status='closed'; p.exitAt=Date.now(); p.amount=q.amount;
        const bay=db.bays.find(x=>x.id===p.bayId); if(bay) bay.status='free';
        db.payments.push({id:crypto.randomUUID(),siteId:p.siteId,customerId:p.customerId,linkedBy:p.linkedBy||null,plate:p.plate,amount:q.amount,method:['cash','upi','card'].includes(b.method)?b.method:'cash',at:Date.now()});
        await save(); return send(res,200,{...p,...q});
      }
      if(url.pathname==='/api/vehicles' && req.method==='POST'){
        if(user.role!=='customer') return send(res,403,{error:'Customer accounts only'});
        const plate=normPlate(b.plate);
        if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
        user.plates=user.plates||[];
        if(!user.plates.includes(plate)) user.plates.push(plate);
        await save(); return send(res,200,{ok:true,plates:user.plates});
      }
      if(url.pathname==='/api/reserve' && req.method==='POST'){
        const scope = scopedSite(user, b.siteId, { customerAnySite:true });
        if(scope.error) return send(res,scope.status,{error:scope.error});
        const siteId = scope.siteId;
        const plate=normPlate(b.plate);
        if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
        const mine = db.reservations.filter(r=>r.customerId===user.id&&r.status==='held');
        if(mine.length >= MAX_ACTIVE_RESERVATIONS)
          return send(res,409,{error:`You already hold ${MAX_ACTIVE_RESERVATIONS} reservations. Cancel one before reserving another bay.`});
        if(db.reservations.some(r=>r.plate===plate&&r.siteId===siteId&&r.status==='held'))
          return send(res,409,{error:'This plate already holds a reservation at this site'});
        const bay=db.bays.find(x=>x.siteId===siteId&&x.status==='free');
        if(!bay) return send(res,409,{error:'No bay available'});
        bay.status='reserved';
        const now=Date.now();
        const rec={id:crypto.randomUUID(),plate,siteId,bayId:bay.id,bayLabel:bay.label,arrival:b.arrival||null,status:'held',customerId:user.id,at:now,expiresAt:now+RESERVATION_TTL_MS,code:crypto.randomBytes(5).toString('hex').toUpperCase()};
        db.reservations.push(rec); await save(); return send(res,201,rec);
      }
      if(url.pathname==='/api/reserve/cancel' && req.method==='POST'){
        const r=db.reservations.find(x=>x.id===b.id);
        if(!r) return send(res,404,{error:'Reservation not found'});
        const owner = r.customerId===user.id;
        if(!owner && !(isStaff(user) && canAccessSite(user,r.siteId)))
          return send(res,403,{error:'Not allowed'});
        if(r.status!=='held') return send(res,409,{error:'Only a held reservation can be cancelled'});
        r.status='cancelled'; freeBayIfUnheld(r.bayId); await save();
        return send(res,200,r);
      }
      if(url.pathname==='/api/valet' && req.method==='POST'){
        if(b.action==='request'){
          const scope = scopedSite(user, b.siteId, { customerAnySite:true });
          if(scope.error) return send(res,scope.status,{error:scope.error});
          const plate=normPlate(b.plate);
          if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
          if(db.valet.some(v=>v.plate===plate&&v.siteId===scope.siteId&&v.status!=='delivered'))
            return send(res,409,{error:'A valet request for this plate is already open at this site'});
          const rec={id:crypto.randomUUID(),plate,siteId:scope.siteId,status:'requested',customerId:user.id,at:Date.now()};
          db.valet.push(rec); await save(); return send(res,201,rec);
        }
        // Advancing the valet queue is staff work, at the staff member's site.
        if(!isStaff(user)) return send(res,403,{error:'Staff only'});
        const v=db.valet.find(x=>x.id===b.id); if(!v) return send(res,404,{error:'Not found'});
        if(!canAccessSite(user,v.siteId)) return send(res,403,{error:'Not allowed for this site'});
        const next={requested:'accepted',accepted:'parked',parked:'retrieval',retrieval:'delivered'};
        if(!next[v.status]) return send(res,409,{error:'Already delivered'});
        v.status=next[v.status]; await save(); return send(res,200,v);
      }
      return send(res,404,{error:'Unknown API'});
    }
    // static
    const file = url.pathname==='/' ? 'index.html' : url.pathname.slice(1);
    const fp = path.join(PUBLIC_DIR, path.normalize(file));
    if(!fp.startsWith(PUBLIC_DIR) || !fs.existsSync(fp)){ res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200,{'Content-Type': fp.endsWith('.html')?'text/html':'text/plain',
      'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'});
    res.end(fs.readFileSync(fp));
  }catch(e){ send(res,e.status||500,{error:e.status?e.message:'Server error'}); }
});
if(require.main===module){
  initStorage()
    .then(mode => server.listen(PORT,()=>console.log('ParkOS listening on '+PORT+' (storage: '+mode+')')))
    .catch(err => { console.error('ParkOS: storage init failed:', err.message); process.exit(1); });
}
module.exports={server,bill,PLATE,expireReservations,MAX_ACTIVE_RESERVATIONS,RESERVATION_TTL_MS,initStorage};
