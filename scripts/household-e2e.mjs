// Household-mode test: two users in two tabs share a simulated claude.ai store (localStorage-backed mock of
// claude.use('db'|'user'|'downloads')), plus a view-only third user. Serve the folder on :8765, then:
//   node scripts/household-e2e.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SP = process.env.E2E_DIR || '/tmp/pocket-ledger-household'; fs.mkdirSync(SP, { recursive: true });
const PROFILE = path.join(SP, 'chrome-profile'); fs.rmSync(PROFILE, { recursive: true, force: true });
const BASE = 'http://127.0.0.1:8765/index.html';
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=9342', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-proxy-server', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];

const MOCK = `(() => {
  const q = new URLSearchParams(location.search); const uid = q.get('uid'); if (!uid) return;
  const canWrite = q.get('ro') !== '1'; const KEY = 'mockdb';
  const load = () => JSON.parse(localStorage.getItem(KEY) || '{}'); const save = db => localStorage.setItem(KEY, JSON.stringify(db));
  const mine = p => p.split('/')[2] === uid;
  const visible = p => p.startsWith('data/users/') ? mine(p) : (p.startsWith('household/') ? canWrite || q.get('viewer') !== '1' : true);
  const writable = p => p.startsWith('data/users/') ? mine(p) : canWrite;
  const mk = (id, v) => ({ id, exists: true, data: () => v, metadata: { fromCache: false, hasPendingWrites: false } });
  const listeners = new Set();
  function colDocs(col) { const out = new Map(); for (const [p, v] of Object.entries(load())) { const i = p.lastIndexOf('/'); if (p.slice(0, i) === col && visible(p)) out.set(p.slice(i + 1), v); } return out; }
  function snap(col, prev) { const cur = colDocs(col), ch = [];
    for (const [id, v] of cur) { const o = prev.get(id); if (!o) ch.push({ type: 'added', doc: mk(id, v) }); else if (JSON.stringify(o) !== JSON.stringify(v)) ch.push({ type: 'modified', doc: mk(id, v) }); }
    for (const [id, v] of prev) if (!cur.has(id)) ch.push({ type: 'removed', doc: mk(id, v) });
    return { cur, s: { docs: [...cur].map(([id, v]) => mk(id, v)), size: cur.size, empty: !cur.size, docChanges: () => ch, metadata: { fromCache: false, hasPendingWrites: false } } }; }
  function notify() { for (const l of listeners) { const { cur, s } = snap(l.col, l.prev); if (s.docChanges().length) { l.prev = cur; l.cb(s); } } }
  addEventListener('storage', e => { if (e.key === KEY) notify(); });
  const rej = code => Promise.reject({ code, message: code });
  const doc = p => ({ id: p.split('/').pop(), path: p,
    get: async () => { const v = visible(p) ? load()[p] : undefined; return { id: p.split('/').pop(), exists: v !== undefined, data: () => v, metadata: { fromCache: false } }; },
    set: async d => { await new Promise(r => setTimeout(r, 5)); if (!writable(p)) return rej('invalid_argument'); const db = load(); db[p] = JSON.parse(JSON.stringify(d)); save(db); notify(); },
    delete: async () => { if (!writable(p)) return rej('invalid_argument'); const db = load(); delete db[p]; save(db); notify(); } });
  const collection = col => ({ path: col, doc: id => doc(col + '/' + id),
    onSnapshot(cb) { const l = { col, cb, prev: new Map() }; listeners.add(l); setTimeout(() => { const { cur, s } = snap(col, l.prev); l.prev = cur; cb(s); }, 20); return () => listeners.delete(l); } });
  const NAMES = { owner1: 'Owner Test', partner1: 'Partner Test', guest1: 'Guest Test' };
  const caps = { db: { doc, collection },
    user: { id: async () => uid, isOwner: async () => uid === 'owner1', can: async () => canWrite, canEdit: async () => canWrite, profiles: async ids => Object.fromEntries(ids.map(i => [i, { name: NAMES[i] || '' }])) },
    downloads: { save: async ({ filename, data }) => { (window.__saved ||= []).push({ filename, data: String(data) }); return { status: 'saved' }; } } };
  window.claude = { use: async n => caps[n] || null };
})();`;

let id = 0;
async function tab(url) {
  const t = await (await fetch('http://127.0.0.1:9342/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  const pending = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } if (d.method === 'Runtime.exceptionThrown') errors.push(url + ': ' + d.params.exceptionDetails.exception?.description); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 2, mobile: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SP, name + '.png'), Buffer.from(r.data, 'base64')); };
  await send('Page.navigate', { url });
  for (let i = 0; i < 60; i++) { if (await ev(`return !!(window.__pl&&window.__pl.store&&!document.querySelector('#boot'))`).catch(() => false)) break; await sleep(200); }
  return { ev, shot, send, front: () => send('Page.bringToFront'), reload: async () => { await send('Page.reload'); await sleep(400); for (let i = 0; i < 60; i++) { if (await ev(`return !!(window.__pl&&window.__pl.store&&!document.querySelector('#boot'))`).catch(() => false)) break; await sleep(200); } } };
}
const H = `const $=s=>document.querySelector(s);const $$=s=>[...document.querySelectorAll(s)];const w=ms=>new Promise(r=>setTimeout(r,ms));
const click=async s=>{const e=typeof s==='string'?$(s):s;if(!e)throw new Error('missing '+s);e.click();await w(200);};
const setv=async(s,v)=>{const e=$(s);if(!e)throw new Error('missing '+s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));await w(80);};
const P=window.__pl;`;
const addTx = (amt, payee) => `${H} await click('#addBtn'); await setv('#f-amt','${amt}'); await click($$('[data-act=f-cat]')[0]); await setv('#f-payee','${payee}'); await click('#f-save'); await w(500);`;
const results = []; const ok = (name, cond, extra = '') => { results.push(cond); console.log(cond ? 'PASS' : 'FAIL', name, extra); };

(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:9342/json'); break; } catch { await sleep(200); } }
  const A = await tab(BASE + '?uid=owner1#home');
  ok('owner starts in cloud mode, Personal ledger', await A.ev(`return __pl.store.mode==='cloud' && __pl.ENV.space==='me' && /Personal/.test(document.querySelector('#top .mode').textContent)`));
  await A.ev(addTx('150', 'Personal coffee'));
  ok('owner adds a personal entry', await A.ev(`return [...__pl.S.tx.values()].some(t=>t.payee==='Personal coffee')`));
  await A.ev(`${H} await click('[data-act=space]'); await click('[data-act=space-go][data-v=home]'); await w(800);`);
  ok('switch to Household: fresh shared ledger with defaults', await A.ev(`return __pl.ENV.space==='home' && __pl.S.tx.size===0 && __pl.S.cat.size>20 && /Household/.test(document.querySelector('#top .mode').textContent) && document.querySelector('#title').textContent==='Household ledger'`));
  await A.ev(addTx('1200', 'Groceries shared'));
  ok('household entry records who added it', await A.ev(`const t=[...__pl.S.tx.values()].find(t=>t.payee==='Groceries shared'); return t && t.by==='owner1'`));
  await A.shot('h1-owner-household');

  const B = await tab(BASE + '?uid=partner1#home');
  ok('partner (not owner, first visit) lands in Household', await B.ev(`return __pl.ENV.space==='home'`));
  ok('partner sees owner’s household entry, labelled with owner’s name', await B.ev(`${H} await w(300); return [...P.S.tx.values()].some(t=>t.payee==='Groceries shared') && /Owner Test/.test($('#view').textContent)`), await B.ev(`return document.querySelector('#view').textContent.slice(0,400)`));
  ok('partner cannot see owner’s personal entry', await B.ev(`return ![...__pl.S.tx.values()].some(t=>t.payee==='Personal coffee')`));
  await B.ev(addTx('60', 'Milk'));
  await sleep(600);
  ok('owner’s data updates live (while in background)', await A.ev(`return [...__pl.S.tx.values()].some(t=>t.payee==='Milk'&&t.by==='partner1')`));
  await A.front();
  ok('owner sees partner’s new entry with name', await A.ev(`${H} await w(300); return [...P.S.tx.values()].some(t=>t.payee==='Milk'&&t.by==='partner1') && /Partner Test/.test($('#view').textContent)`));
  await B.ev(`${H} const id=[...P.S.tx.values()].find(t=>t.payee==='Groceries shared').id; await click('[data-act=edit-tx][data-id="'+id+'"]'); await setv('#f-amt','1250'); await click('#f-save'); await w(500);`);
  await sleep(500);
  ok('edit by partner syncs to owner and keeps original author', await A.ev(`const t=[...__pl.S.tx.values()].find(t=>t.payee==='Groceries shared'); return t.amt===125000 && t.by==='owner1' && t.ed==='partner1'`));
  await A.ev(`${H} location.hash='#reports'; await w(500);`);
  ok('reports split spending by person', await A.ev(`${H} return /Spending by person/.test($('#view').textContent) && /Partner Test/.test($('#view').textContent) && /You/.test($('#view').textContent)`));
  await A.shot('h2-reports-by-person');
  await A.ev(`${H} const b=$$('[data-act=drill-by]').find(x=>x.dataset.id==='partner1'); await click(b); await w(300);`);
  ok('tap a person = their entries in Activity', await A.ev(`${H} return location.hash==='#activity' && $$('[data-act=edit-tx]').length===1 && /Milk/.test($('#view').textContent)`));
  await A.ev(`${H} location.hash='#budgets'; await w(300); await click('[data-act=budget-edit][data-id=b_all]'); await setv('#b-amt','40000'); await click('[data-act=b-save]'); await w(500);`);
  await sleep(500);
  ok('household budget is shared', await B.ev(`return __pl.S.budget.get('b_all')?.amt===4000000`));

  await B.ev(`${H} await click('[data-act=space]'); await click('[data-act=space-go][data-v=me]'); await w(800);`);
  ok('partner’s Personal ledger is separate and private', await B.ev(`return __pl.ENV.space==='me' && __pl.S.tx.size===0`));
  await B.ev(addTx('99', 'Partner private'));
  await A.reload();
  ok('owner’s choice of ledger is remembered after reload', await A.ev(`return __pl.ENV.space==='home'`));
  ok('owner never sees partner’s personal entry', await A.ev(`return ![...__pl.S.tx.values()].some(t=>t.payee==='Partner private')`));
  ok('store layout: personal under data/users/<id>, shared under household/', await A.ev(`const k=Object.keys(JSON.parse(localStorage.getItem('mockdb'))); return k.some(x=>x.startsWith('data/users/owner1/col/tx/')) && k.some(x=>x.startsWith('data/users/partner1/col/tx/')) && k.filter(x=>x.startsWith('household/v1/tx/')).length===2`));

  await A.ev(`${H} location.hash='#data'; await w(300); await click('[data-act=backup]'); await w(400);`);
  ok('backup in household is named as household', await A.ev(`return (window.__saved||[]).some(f=>/pocket-ledger-household-backup_/.test(f.filename) && JSON.parse(f.data).data.tx.length===2)`));

  const C = await tab(BASE + '?uid=guest1&ro=1#home');
  ok('view-only member lands in Household, read-only banner shown', await C.ev(`return __pl.ENV.space==='home' && __pl.ENV.readOnly && /View only/.test(document.querySelector('#banner').textContent)`));
  await C.ev(`${H} await click('#addBtn'); await setv('#f-amt','5'); await click($$('[data-act=f-cat]')[0]); await click('#f-save'); await w(400);`);
  ok('view-only member cannot write', await C.ev(`return JSON.parse(localStorage.getItem('mockdb')) && Object.keys(JSON.parse(localStorage.getItem('mockdb'))).filter(x=>x.startsWith('household/v1/tx/')).length===2 && /Editor/.test(document.querySelector('#toast').textContent)`), await C.ev(`return document.querySelector('#toast').textContent`));
  await C.ev(`${H} await click('[data-act=close-sheet]'); await w(200); const d=$('#dlgActions button'); if(d&&!$('#dialogWrap').hidden) d.click(); location.hash='#household'; await w(300);`);
  await C.shot('h3-household-screen');
  ok('Household sharing screen explains invite steps', await C.ev(`return /Invite your partner/.test(document.querySelector('#view').textContent)`));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  const f = results.filter(x => !x).length; console.log(`\n${results.length - f}/${results.length} passed`);
  chrome.kill(); process.exit(f ? 1 : 0);
})().catch(e => { console.error('ERROR', e, errors); chrome.kill(); process.exit(2); });
