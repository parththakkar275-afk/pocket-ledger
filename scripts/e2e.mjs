// End-to-end test of Pocket Ledger in headless Chrome over CDP (no dependencies).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SP = process.env.E2E_DIR || '/tmp/pocket-ledger-e2e'; fs.mkdirSync(SP, { recursive: true });
const DL = path.join(SP, 'downloads'); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
const PROFILE = path.join(SP, 'chrome-profile'); fs.rmSync(PROFILE, { recursive: true, force: true });
const URL0 = 'http://127.0.0.1:8765/index.html';
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=9339', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-proxy-server', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const errors = [];
async function connect() {
  for (let i = 0; i < 50; i++) { try { const r = await fetch('http://127.0.0.1:9339/json'); const t = (await r.json()).find(x => x.type === 'page'); if (t) return t.webSocketDebuggerUrl; } catch { } await sleep(200); }
  throw new Error('no chrome');
}
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const results = []; const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); console.log(cond ? 'PASS' : 'FAIL', name, extra); };
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SP, name + '.png'), Buffer.from(r.data, 'base64')); }
const H = `const $=s=>document.querySelector(s);const $$=s=>[...document.querySelectorAll(s)];const w=ms=>new Promise(r=>setTimeout(r,ms));
const click=async s=>{const e=typeof s==='string'?$(s):s;if(!e)throw new Error('missing '+s);e.click();await w(120);};
const setv=async(s,v)=>{const e=$(s);if(!e)throw new Error('missing '+s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));await w(60);};
const P=window.__pl;`;
async function waitReady() { for (let i = 0; i < 60; i++) { const r = await ev(`return !!(window.__pl&&window.__pl.store&&!document.querySelector('#boot'))`).catch(() => false); if (r) return; await sleep(200); } throw new Error('app not ready'); }

(async () => {
  ws = new WebSocket(await connect());
  await new Promise(r => ws.onopen = r);
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description); if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map(a => a.value || a.description).join(' ')); };
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
  await send('Page.navigate', { url: URL0 + '#home' }); await waitReady();
  ok('boots in on-device mode with defaults', await ev(`${H} return P.store.mode==='device' && P.S.cat.size>20 && P.S.acct.size===3`));
  await shot('01-home-empty');

  // validation
  await ev(`${H} await click('#addBtn'); await click('#f-save');`);
  ok('empty amount rejected', await ev(`${H} return !!$('#sheet .err') && P.S.tx.size===0`), await ev(`${H} return $$('#sheet .err').map(e=>e.textContent).join(' | ')`));
  await ev(`${H} await setv('#f-amt','12.345'); await click('#f-save');`);
  ok('3 decimals rejected for INR', await ev(`${H} return /decimal/.test($('#sheet .err').textContent) && P.S.tx.size===0`));
  await ev(`${H} await setv('#f-amt','abc'); await click('#f-save');`);
  ok('non-numeric rejected', await ev(`${H} return P.S.tx.size===0 && !!$('#sheet .err')`));

  // add (with double tap)
  await ev(`${H} await setv('#f-amt','1,249.50'); await click($$('[data-act=f-cat]')[0]); const sub=$$('.subrow [data-act=f-cat]')[1]; if(sub) await click(sub); await setv('#f-payee','Test Mart');
    const b=$('#f-save'); b.click(); b.click(); b.click(); await w(600);`);
  await shot('02-after-add');
  ok('add transaction (triple tap -> one record)', await ev(`${H} const t=[...P.S.tx.values()]; return t.length===1 && t[0].amt===124950 && t[0].cat==='c_groceries' && t[0].payee==='Test Mart'`), await ev(`return JSON.stringify([...__pl.S.tx.values()])`));
  ok('sheet closed and toast shown', await ev(`${H} return document.querySelector('#sheetWrap').hidden && !$('#toast').hidden`), await ev(`${H} return $('#toast').textContent`));

  // edit
  await ev(`${H} location.hash='#activity'; await w(300); await click('[data-act=edit-tx]'); await setv('#f-amt','300'); await setv('#f-note','edited'); await click('#f-save'); await w(400);`);
  ok('edit transaction keeps id, updates amount', await ev(`${H} const t=[...P.S.tx.values()]; return t.length===1 && t[0].amt===30000 && t[0].note==='edited' && !!t[0].updated`));
  await shot('03-activity');

  // duplicate
  await ev(`${H} await click('[data-act=edit-tx]'); await click('[data-act=f-dup]'); await w(200); await click('#f-save'); await w(400);`);
  ok('duplicate transaction', await ev(`${H} const t=[...P.S.tx.values()]; return t.length===2 && t.every(x=>x.amt===30000) && new Set(t.map(x=>x.id)).size===2`));

  // delete + undo + delete
  await ev(`${H} await click('[data-act=edit-tx]'); await click('[data-act=f-del]'); await w(150); await click('#dlgActions button'); await w(400);`);
  ok('delete transaction (after confirm)', await ev(`return __pl.S.tx.size===1`));
  await ev(`${H} await click('#toast button'); await w(500);`);
  ok('undo delete restores it', await ev(`return __pl.S.tx.size===2`));
  await ev(`${H} await click('[data-act=edit-tx]'); await click('[data-act=f-del]'); await w(150); await click('#dlgActions button'); await w(400);`);
  ok('delete again', await ev(`return __pl.S.tx.size===1`));

  // search & filter
  await ev(`${H} await setv('#q','zzz-nomatch'); await w(400);`);
  ok('search with no match shows empty state', await ev(`${H} return /No matches/.test($('#view').textContent)`));
  await ev(`${H} await setv('#q','test mart'); await w(400);`);
  ok('search matches payee', await ev(`${H} return $$('[data-act=edit-tx]').length===1`));
  await ev(`${H} await click('[data-act=clear-filters]');`);

  // budgets
  await ev(`${H} location.hash='#budgets'; await w(300); await click('[data-act=budget-edit][data-id=b_all]'); await setv('#b-amt','250'); await click('[data-act=b-save]'); await w(400);
    await click('[data-act=budget-new]'); await setv('#b-cat','c_food-and-dining'); await setv('#b-amt','320'); await click('[data-act=b-save]'); await w(400);`);
  ok('set overall + category budget', await ev(`return __pl.S.budget.get('b_all')?.amt===25000 && __pl.S.budget.get('b_c_food-and-dining')?.amt===32000`));
  ok('budget shows over / warn states', await ev(`${H} return $$('.meter.over').length>=1 && $$('.meter.warn').length>=1`), await ev(`${H} return $$('.meter .st').map(e=>e.textContent).join(' | ')`));
  await shot('04-budgets');
  await ev(`${H} location.hash='#home'; await w(300);`);
  ok('home shows budget alert', await ev(`${H} return /Budget alerts/.test($('#view').textContent)`));

  // sample data + reports
  await ev(`${H} location.hash='#data'; await w(300); await click('[data-act=sample-load]'); await w(1500);`);
  const nSample = await ev(`return [...__pl.S.tx.values()].filter(t=>t.sample).length`);
  ok('sample data loaded and marked', nSample > 50, `${nSample} sample tx`);
  await ev(`${H} location.hash='#home'; await w(400); window.scrollTo(0,0)`); await shot('05-home-sample');
  await ev(`${H} location.hash='#reports'; await w(600);`);
  ok('report renders chart bars and category bars', await ev(`${H} await click('[data-act=rp-shift][data-d="-1"]'); await w(300); return $$('#trend rect.be').length>5 && $$('.bars li').length>3`), await ev(`${H} return $$('#trend rect.be').length+' bars'`));
  await ev(`${H} const r=$('#trend [data-i="3"]'); r.dispatchEvent(new MouseEvent('click',{bubbles:true})); await w(200);`);
  ok('tapping a bar shows readout', await ev(`${H} return /in .* out/.test($('#readout').textContent)`), await ev(`${H} return $('#readout').textContent`));
  await shot('06-reports');
  await ev(`${H} await click('[data-act=rp-kind][data-v=year]'); await w(400);`);
  ok('year report uses monthly buckets', await ev(`return __pl.ui.chart.length===12`));
  await ev(`${H} await click('[data-act=rp-kind][data-v=week]'); await click('[data-act=rp-shift][data-d="-1"]'); await w(300);`);
  ok('week report has 7 buckets', await ev(`return __pl.ui.chart.length===7`));
  await ev(`${H} await click('[data-act=rp-kind][data-v=custom]'); await w(200); await setv('#rpFrom','2026-12-10'); await setv('#rpTo','2026-12-05'); await w(200);`);
  ok('custom range with reversed dates shows message', await ev(`${H} return /start date is after/.test($('#view').textContent)`));
  await ev(`${H} await click('[data-act=rp-kind][data-v=month]'); await w(200); await click('.bars [data-act=drill]'); await w(300);`);
  ok('category drill-down filters Activity', await ev(`return location.hash==='#activity' && !!__pl.ui.f.cat`));

  // totals sanity: sum check against independent calc
  ok('totals consistent', await ev(`const t=[...__pl.S.tx.values()]; const d=new Date(); const m=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'); let e=0; for(const x of t) if(x.type==='expense'&&x.date.startsWith(m)) e+=x.amt; const txt=document.querySelector('#view'); location.hash='#home'; await new Promise(r=>setTimeout(r,300)); const shown=document.querySelector('.hero .big').textContent; return shown===__pl.money(e)`), await ev(`return document.querySelector('.hero .big').textContent`));

  // recurring catch-up
  await ev(`${H} await click('#addBtn'); await setv('#f-amt','499'); await click($$('[data-act=f-cat]').find(b=>/Entertainment/.test(b.textContent))); await setv('#f-date','2026-09-15'); await setv('#f-payee','Streaming'); const r=$('#f-repeat'); r.checked=true; r.dispatchEvent(new Event('change',{bubbles:true})); await w(150); await click('#f-save'); await w(900);`);
  ok('recurring monthly adds missed occurrences', await ev(`const t=[...__pl.S.tx.values()].filter(x=>x.payee==='Streaming').map(x=>x.date).sort(); return JSON.stringify(t)==='["2026-09-15","2026-10-15","2026-11-15","2026-12-15"]'`), await ev(`return JSON.stringify([...__pl.S.tx.values()].filter(x=>x.payee==='Streaming').map(x=>x.date).sort())`));
  ok('recurring rule next date advanced', await ev(`return [...__pl.S.rec.values()].some(r=>r.tpl.payee==='Streaming'&&r.next==='2027-01-15')`));
  ok('month-end anchoring (Jan 31 + 1 month = Feb 28)', await ev(`return __pl.nextDate({freq:'monthly',every:1,day:31},'2027-01-31')==='2027-02-28' && __pl.nextDate({freq:'monthly',every:1,day:31},'2027-02-28')==='2027-03-31'`));

  // CSV export
  await ev(`${H} location.hash='#data'; await w(300); await setv('#csvRange','all'); await click('[data-act=csv]'); await w(1200);`);
  let files = fs.readdirSync(DL); const csvF = files.find(f => f.endsWith('.csv'));
  const csv = csvF ? fs.readFileSync(path.join(DL, csvF), 'utf8') : '';
  ok('CSV exported', !!csvF && csv.split('\r\n').length - 1 === await ev(`return __pl.S.tx.size`), `${csvF} lines=${csv.split('\r\n').length}`);
  ok('CSV header + decimal amounts', csv.startsWith('\ufeffDate,Type,Amount') && /,expense,300\.00,-300\.00,INR,/.test(csv));

  // backup
  const counts = await ev(`return JSON.stringify(Object.fromEntries(Object.entries(__pl.S).map(([k,v])=>[k,v.size])))`);
  await ev(`${H} await click('[data-act=backup]'); await w(1200);`);
  files = fs.readdirSync(DL); const jsonF = files.find(f => f.endsWith('.json'));
  ok('backup JSON downloaded', !!jsonF, jsonF);
  const bj = JSON.parse(fs.readFileSync(path.join(DL, jsonF), 'utf8'));
  ok('backup contains every collection', bj.app === 'pocket-ledger' && bj.data.tx.length === JSON.parse(counts).tx);

  // erase (needs DELETE)
  await ev(`${H} await click('[data-act=erase]'); await w(150);`);
  ok('erase button disabled until DELETE typed', await ev(`${H} return $('#dlgActions button').disabled===true`));
  await ev(`${H} await setv('#dlgConfirm','delete'); await click('#dlgActions button'); await w(800);`);
  ok('erase all data', await ev(`return __pl.S.tx.size===0 && __pl.S.budget.size===0 && __pl.S.cat.size>20`));

  // restore
  await ev(`${H} location.hash='#data'; await w(300);`);
  const doc = await send('DOM.getDocument'); const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#restoreFile' });
  await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [path.join(DL, jsonF)] }); await sleep(600);
  ok('restore shows summary + warning', await ev(`${H} return !$('#dialogWrap').hidden && /replaces everything/.test($('#dlgBody').textContent)`));
  await shot('07-restore-dialog');
  await ev(`${H} await click($$('#dlgActions button')[1]); await w(1000);`);
  const after = await ev(`return JSON.stringify(Object.fromEntries(Object.entries(__pl.S).map(([k,v])=>[k,v.size])))`);
  ok('restore brings back all data', after === counts, `${counts} -> ${after}`);

  // bad restore file
  fs.writeFileSync(path.join(SP, 'bad.json'), '{"hello":1}');
  await send('DOM.setFileInputFiles', { nodeId: (await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument')).root.nodeId, selector: '#restoreFile' })).nodeId, files: [path.join(SP, 'bad.json')] }); await sleep(500);
  ok('wrong file rejected with message', await ev(`${H} return /isn’t a Pocket Ledger backup/.test($('#dlgBody').textContent)`));
  await ev(`${H} await click($$('#dlgActions button').pop());`);

  // persistence across reload
  await send('Page.reload'); await sleep(500); await waitReady();
  const reloaded = await ev(`return JSON.stringify(Object.fromEntries(Object.entries(__pl.S).map(([k,v])=>[k,v.size])))`);
  ok('data persists after reload', reloaded === counts, reloaded);
  ok('service worker registered', await ev(`const r=await navigator.serviceWorker.getRegistration(); return !!r`));

  // remove sample
  await ev(`${H} location.hash='#data'; await w(300); await click('[data-act=sample-remove]'); await w(150); await click('#dlgActions button'); await w(1500);`);
  ok('remove sample leaves only own data', await ev(`return [...__pl.S.tx.values()].every(t=>!t.sample) && [...__pl.S.tx.values()].length>=5`), await ev(`return __pl.S.tx.size`));

  // other screens render without errors
  for (const h of ['accounts', 'categories', 'recurring', 'prefs', 'about', 'more']) { await ev(`location.hash='#${h}'; await new Promise(r=>setTimeout(r,250));`); }
  await ev(`${H} location.hash='#accounts'; await w(250); await click('[data-act=acct-open]'); await w(250);`);
  ok('account detail shows balance', await ev(`${H} return location.hash==='#account' && /tracked manually/.test($('#view').textContent)`));
  await ev(`${H} location.hash='#categories'; await w(250); await click('[data-act=cat-new]'); await setv('#c-name','Pets'); await click('[data-act=c-icon][data-v="🐾"]'); await click('[data-act=c-save]'); await w(300);`);
  ok('add category', await ev(`return [...__pl.S.cat.values()].some(c=>c.name==='Pets'&&c.icon==='🐾')`));
  await ev(`${H} const id=[...P.S.cat.values()].find(c=>c.name==='Pets').id; await click('[data-act=cat-move][data-id="'+id+'"][data-d="-1"]'); await w(300);`);
  ok('reorder category', await ev(`const c=[...__pl.S.cat.values()].filter(c=>c.type==='expense'&&!c.parent).sort((a,b)=>a.order-b.order); return c[c.length-2].name==='Pets'`));
  await shot('08-categories');

  // small screen + dark mode screenshots
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await ev(`location.hash='#home'; await new Promise(r=>setTimeout(r,400)); scrollTo(0,0)`); await shot('09-home-dark-320');
  ok('no horizontal overflow at 320px', await ev(`return document.documentElement.scrollWidth<=320`), await ev(`return document.documentElement.scrollWidth`));
  await ev(`document.querySelector('#addBtn').click(); await new Promise(r=>setTimeout(r,400));`); await shot('10-add-dark-320');
  ok('no horizontal overflow in add sheet', await ev(`return document.querySelector('#sheet').scrollWidth<=320`));

  ok('no console errors', errors.length === 0, errors.join(' || '));
  const fails = results.filter(r => r[0] === 'FAIL').length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  ws.close(); chrome.kill(); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERROR', e); console.error(errors); chrome.kill(); process.exit(2); });
