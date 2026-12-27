'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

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
let db;
try { db = JSON.parse(fs.readFileSync(DATA_FILE,'utf8')); } catch { db = freshDb(); save(); }
function save(){ const tmp = DATA_FILE+'.tmp'; fs.writeFileSync(tmp, JSON.stringify(db,null,2)); fs.renameSync(tmp, DATA_FILE); }
function hashPw(pw, salt){ return crypto.pbkdf2Sync(pw, salt, 210000, 32, 'sha256').toString('hex'); }
const STAFF_ROLES = ['admin','manager','valet'];
function genEmployeeId(){
  // e.g. PK-7K2QX9 — no 0/O/1/I so it survives being read aloud at the gate.
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do { id = 'PK-' + Array.from(crypto.randomBytes(6), b => chars[b % chars.length]).join(''); }
  while (db.users.some(u => u.employeeId === id));
  return id;
}
function normPlate(p){ return (p||'').toUpperCase().replace(/[\s-]/g,''); }
function makeUser(name,email,password,role,siteId,plate){
  const salt = crypto.randomBytes(16).toString('hex');
  return { id:crypto.randomUUID(), name, email:email.trim().toLowerCase(), role, siteId:siteId||null,
    employeeId: STAFF_ROLES.includes(role) ? genEmployeeId() : null,
    plates: plate ? [normPlate(plate)] : [],
    salt, hash:hashPw(password,salt), createdAt:Date.now() };
}
function auth(req){
  const token = (req.headers.authorization||'').replace('Bearer ','');
  const s = db.sessions.find(x=>x.token===token && x.expires>Date.now());
  return s ? db.users.find(u=>u.id===s.userId) : null;
}
function send(res, code, obj){ res.writeHead(code,{'Content-Type':'application/json'}); res.end(JSON.stringify(obj)); }
function body(req){ return new Promise(r=>{ let d=''; req.on('data',c=>d+=c); req.on('end',()=>{ try{r(JSON.parse(d||'{}'))}catch{r({})} }); }); }
const PLATE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$|^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/;
function bill(site, entryAt, exitAt){
  const mins = Math.max(0, Math.round((exitAt-entryAt)/60000));
  if (mins <= site.tariff.graceMin) return { mins, amount:0 };
  const hours = Math.ceil((mins - site.tariff.graceMin)/60);
  return { mins, amount: Math.min(hours*site.tariff.hourly, site.tariff.dailyCap) };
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
  const seeAll = ['admin','manager','valet'].includes(user.role);
  const history = seeAll ? null : customerHistory(user);
  return {
    user:{ id:user.id,name:user.name,email:user.email,role:user.role,siteId:user.siteId,employeeId:user.employeeId||null,plates:user.plates||[] },
    sites: db.sites,
    bays: db.bays.filter(b=>siteIds.length===0||siteIds.includes(b.siteId)||user.role==='customer'),
    parking: seeAll ? db.parking.filter(p=>siteIds.includes(p.siteId)) : history.sessions,
    reservations: seeAll ? db.reservations.filter(r=>siteIds.includes(r.siteId)) : history.reservations,
    valet: db.valet.filter(v=>seeAll ? siteIds.includes(v.siteId) : v.customerId===user.id),
    payments: seeAll ? db.payments.filter(p=>siteIds.includes(p.siteId)) : history.payments,
    history,
    staff: user.role==='admin'||user.role==='manager' ? db.users.map(u=>({id:u.id,name:u.name,email:u.email,role:u.role,siteId:u.siteId,employeeId:u.employeeId||null})) : [],
  };
}

const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url, 'http://x');
  try{
    if (url.pathname==='/api/health') return send(res,200,{ok:true,setupNeeded:db.users.length===0});
    if (req.method==='POST' && url.pathname==='/api/setup'){
      if (db.users.length) return send(res,409,{error:'Setup already done'});
      const b=await body(req);
      if(!b.name||!b.email||!b.password||b.password.length<8) return send(res,400,{error:'Name, email and 8+ char password required'});
      const u=makeUser(b.name,b.email,b.password,'admin',null); db.users.push(u); save();
      return send(res,201,{ok:true,employeeId:u.employeeId});
    }
    if (req.method==='POST' && url.pathname==='/api/register'){
      const b=await body(req);
      if(!b.name||!b.email||!b.password||b.password.length<8) return send(res,400,{error:'Name, email and 8+ char password required'});
      if(db.users.some(u=>u.email===b.email.trim().toLowerCase())) return send(res,409,{error:'This email already has a ParkOS account (staff or customer). Sign in instead.'});
      if(b.plate && !PLATE.test(normPlate(b.plate))) return send(res,400,{error:'Invalid Indian plate format'});
      db.users.push(makeUser(b.name,b.email,b.password,'customer',b.siteId||'saket',b.plate)); save();
      return send(res,201,{ok:true});
    }
    if (req.method==='POST' && url.pathname==='/api/login'){
      const b=await body(req);
      // Portal partition: the sign-in screen asks Staff or Customer first,
      // and the account's role must match that choice. One email = one
      // account across both portals (enforced at register/staff creation),
      // so identical credentials can never cross into the other portal.
      if(!['staff','customer'].includes(b.portal)) return send(res,400,{error:'Choose Staff or Customer to sign in'});
      const u=db.users.find(x=>x.email===(b.email||'').trim().toLowerCase());
      const ok = u && crypto.timingSafeEqual(Buffer.from(hashPw(b.password||'',u.salt)), Buffer.from(u.hash));
      if(!ok) return send(res,401,{error:'Invalid email or password'});
      const isStaff = ['admin','manager','valet'].includes(u.role);
      if((b.portal==='staff') !== isStaff)
        return send(res,403,{error: isStaff
          ? 'This is a staff account. Switch to the Staff tab to sign in.'
          : 'This is a customer account. Switch to the Customer tab to sign in.'});
      // Staff sign-in needs a third factor: the employee ID issued when
      // the account was created. Customers sign in with email+password.
      let employeeIdIssued = false;
      if (isStaff) {
        if (!u.employeeId) { u.employeeId = genEmployeeId(); employeeIdIssued = true; }
        else if ((b.employeeId||'').trim().toUpperCase() !== u.employeeId)
          return send(res,403,{error:'Employee ID does not match this staff account'});
      }
      const token=crypto.randomBytes(32).toString('hex');
      db.sessions.push({token,userId:u.id,expires:Date.now()+7*864e5}); save();
      return send(res,200,{token,employeeIdIssued,user:{name:u.name,role:u.role,employeeId:u.employeeId||null}});
    }
    if (url.pathname==='/api/quickpay' && req.method==='GET'){
      const plate=(url.searchParams.get('plate')||'').toUpperCase().replace(/[\s-]/g,'');
      const p=db.parking.find(x=>x.plate===plate&&x.status==='active');
      if(!p) return send(res,404,{error:'No active parking for this plate'});
      const site=db.sites.find(s=>s.id===p.siteId);
      return send(res,200,{plate:plate.slice(0,2)+'••'+plate.slice(-4),bay:p.bayLabel,site:site.name,...bill(site,p.entryAt,Date.now())});
    }
    // everything below needs auth
    const user=auth(req);
    if(url.pathname.startsWith('/api/')){
      if(!user) return send(res,401,{error:'Login required'});
      if(url.pathname==='/api/state') return send(res,200,publicState(user));
      const b=await body(req);
      if(url.pathname==='/api/staff' && req.method==='POST'){
        if(!['admin','manager'].includes(user.role)) return send(res,403,{error:'Not allowed'});
        if(!['manager','valet','customer'].includes(b.role)) return send(res,400,{error:'Invalid role'});
        if(db.users.some(u=>u.email===(b.email||'').trim().toLowerCase())) return send(res,409,{error:'This email already has a ParkOS account (staff or customer)'});
        const nu=makeUser(b.name,b.email,b.password,b.role,b.siteId||user.siteId||'saket');
        db.users.push(nu); save();
        return send(res,201,{ok:true,employeeId:nu.employeeId});
      }
      if(url.pathname==='/api/entry' && req.method==='POST'){
        if(!['admin','manager','valet'].includes(user.role)) return send(res,403,{error:'Staff only'});
        const plate=(b.plate||'').toUpperCase().replace(/[\s-]/g,'');
        if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
        const siteId=b.siteId||user.siteId||'saket';
        if(db.parking.some(p=>p.plate===plate&&p.status==='active')) return send(res,409,{error:'Vehicle already inside'});
        const bay=db.bays.find(x=>x.siteId===siteId&&x.status==='free'&&(!b.type||x.type===b.type))||db.bays.find(x=>x.siteId===siteId&&x.status==='free');
        if(!bay) return send(res,409,{error:'Parking full'});
        bay.status='occupied';
        // Link to a customer account when staff supplies the customer's
        // email, or when the plate is already known on a customer account
        // (saved plate / their reservation / valet request). The basis is
        // recorded so history can label how each record was matched.
        let customerId=b.customerId||null, linked=null;
        if (b.customerEmail) {
          const cust=db.users.find(u=>u.role==='customer'&&u.email===b.customerEmail.trim().toLowerCase());
          if (cust) { customerId=cust.id; linked='email'; }
        }
        if (!customerId) {
          const cust=db.users.find(u=>u.role==='customer'&&knownPlates(u).has(plate));
          if (cust) { customerId=cust.id; linked='plate'; }
        } else if (!linked) linked='account';
        const rec={id:crypto.randomUUID(),plate,siteId,bayId:bay.id,bayLabel:bay.label,entryAt:Date.now(),status:'active',customerId,linkedBy:linked,ticket:crypto.randomBytes(3).toString('hex').toUpperCase()};
        db.parking.push(rec); save();
        return send(res,201,rec);
      }
      if(url.pathname==='/api/exit' && req.method==='POST'){
        if(!['admin','manager','valet'].includes(user.role)) return send(res,403,{error:'Staff only'});
        const p=db.parking.find(x=>x.id===b.id&&x.status==='active');
        if(!p) return send(res,404,{error:'Active session not found'});
        const site=db.sites.find(s=>s.id===p.siteId);
        const q=bill(site,p.entryAt,Date.now());
        p.status='closed'; p.exitAt=Date.now(); p.amount=q.amount;
        const bay=db.bays.find(x=>x.id===p.bayId); if(bay) bay.status='free';
        db.payments.push({id:crypto.randomUUID(),siteId:p.siteId,customerId:p.customerId,linkedBy:p.linkedBy||null,plate:p.plate,amount:q.amount,method:b.method||'cash',at:Date.now()});
        save(); return send(res,200,{...p,...q});
      }
      if(url.pathname==='/api/vehicles' && req.method==='POST'){
        if(user.role!=='customer') return send(res,403,{error:'Customer accounts only'});
        const plate=normPlate(b.plate);
        if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
        user.plates=user.plates||[];
        if(!user.plates.includes(plate)) user.plates.push(plate);
        save(); return send(res,200,{ok:true,plates:user.plates});
      }
      if(url.pathname==='/api/reserve' && req.method==='POST'){
        const plate=(b.plate||'').toUpperCase().replace(/[\s-]/g,'');
        if(!PLATE.test(plate)) return send(res,400,{error:'Invalid Indian plate format'});
        const siteId=b.siteId||user.siteId||'saket';
        const bay=db.bays.find(x=>x.siteId===siteId&&x.status==='free');
        if(!bay) return send(res,409,{error:'No bay available'});
        bay.status='reserved';
        const rec={id:crypto.randomUUID(),plate,siteId,bayId:bay.id,bayLabel:bay.label,arrival:b.arrival||null,status:'held',customerId:user.id,at:Date.now(),code:crypto.randomBytes(3).toString('hex').toUpperCase()};
        db.reservations.push(rec); save(); return send(res,201,rec);
      }
      if(url.pathname==='/api/valet' && req.method==='POST'){
        if(b.action==='request'){
          const rec={id:crypto.randomUUID(),plate:(b.plate||'').toUpperCase(),siteId:b.siteId||user.siteId||'saket',status:'requested',customerId:user.id,at:Date.now()};
          db.valet.push(rec); save(); return send(res,201,rec);
        }
        const v=db.valet.find(x=>x.id===b.id); if(!v) return send(res,404,{error:'Not found'});
        const next={requested:'accepted',accepted:'parked',parked:'retrieval',retrieval:'delivered'};
        if(!next[v.status]) return send(res,409,{error:'Already delivered'});
        v.status=next[v.status]; save(); return send(res,200,v);
      }
      return send(res,404,{error:'Unknown API'});
    }
    // static
    const file = url.pathname==='/' ? 'index.html' : url.pathname.slice(1);
    const fp = path.join(PUBLIC_DIR, path.normalize(file));
    if(!fp.startsWith(PUBLIC_DIR) || !fs.existsSync(fp)){ res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200,{'Content-Type': fp.endsWith('.html')?'text/html':'text/plain'});
    res.end(fs.readFileSync(fp));
  }catch(e){ send(res,500,{error:e.message}); }
});
if(require.main===module) server.listen(PORT,()=>console.log('ParkOS listening on '+PORT));
module.exports={server,bill,PLATE};
