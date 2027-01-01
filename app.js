/* Pocket Ledger — personal expense tracker (PWA). Plain script, no build step, no third-party code. */
(() => {
'use strict';

const VERSION = '1.1.0';
const SCHEMA = 1;
const COLS = ['tx', 'cat', 'acct', 'budget', 'rec', 'meta'];
const S = Object.fromEntries(COLS.map(c => [c, new Map()]));
const ENV = { artifact: typeof window.claude?.use === 'function', downloads: null, db: null, user: null, uid: null, space: 'me', readOnly: false };
const SPACES = { me: { label: 'Personal', icon: '👤' }, home: { label: 'Household', icon: '🏠' } };
let store = null, ready = false;

/* ---------- utils ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const nowIso = () => new Date().toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const plain = o => JSON.parse(JSON.stringify(o));
const newId = () => { try { return crypto.randomUUID().replace(/-/g, '').slice(0, 20); } catch { return Date.now().toString(36) + Math.random().toString(36).slice(2, 12); } };
const slug = s => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isColor = c => /^#[0-9a-f]{6}$/i.test(c || '');
const tint = c => isColor(c) ? `color-mix(in srgb, ${c} 24%, var(--bg))` : 'var(--line)';
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

/* ---------- dates (local calendar dates, stored as YYYY-MM-DD) ---------- */
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const validYmd = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(parseYmd(s)) === s;
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const monthStart = s => s.slice(0, 8) + '01';
const monthEnd = s => { const d = parseYmd(s); return ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
const addMonthsAnchored = (s, n, day) => { const d = parseYmd(s); const y = d.getFullYear(), m = d.getMonth() + n; const last = new Date(y, m + 1, 0).getDate(); return ymd(new Date(y, m, Math.min(day, last))); };
const addMonths = (s, n) => addMonthsAnchored(s, n, 1);
const diffDays = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
const startOfWeek = s => { const ws = cfg().weekStart; const d = parseYmd(s).getDay(); return addDays(s, -((d - ws + 7) % 7)); };
const DF = {
  date: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
  short: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }),
  day: new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
  month: new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }),
  mon: new Intl.DateTimeFormat(undefined, { month: 'short' }),
  stamp: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
};
const fmtDate = s => DF.date.format(parseYmd(s));
const fmtShort = s => DF.short.format(parseYmd(s));
const fmtMonth = s => DF.month.format(parseYmd(s));
const fmtMon = s => DF.mon.format(parseYmd(s));
const dayLabel = s => { const t = today(); if (s === t) return 'Today'; if (s === addDays(t, -1)) return 'Yesterday'; if (s === addDays(t, 1)) return 'Tomorrow'; return s.slice(0, 4) === t.slice(0, 4) ? DF.day.format(parseYmd(s)) : DF.date.format(parseYmd(s)); };
const fmtStamp = iso => { try { return DF.stamp.format(new Date(iso)); } catch { return iso; } };

/* ---------- settings & money (amounts stored as integer minor units, e.g. paise) ---------- */
const DEFAULT_SETTINGS = { id: 'settings', currency: 'INR', weekStart: 1, warnAt: 80, lastAcct: null, lastBackup: null, schema: SCHEMA };
const cfg = () => ({ ...DEFAULT_SETTINGS, ...(S.meta.get('settings') || {}) });
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'CAD', 'SGD', 'JPY', 'CNY', 'CHF', 'SAR', 'QAR', 'KWD', 'NZD', 'ZAR', 'BDT', 'LKR', 'NPR', 'PKR', 'MYR', 'THB', 'IDR', 'PHP', 'HKD', 'SEK', 'NOK', 'DKK', 'BRL', 'MXN'];
const fdCache = {}, nfCache = {};
function fd(cur = cfg().currency) {
  if (!(cur in fdCache)) { try { fdCache[cur] = new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits; } catch { fdCache[cur] = 2; } }
  return fdCache[cur];
}
function nf(cur, compact) {
  const k = cur + (compact ? ':c' : '');
  if (!nfCache[k]) {
    try { nfCache[k] = new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : {}) }); }
    catch { nfCache[k] = new Intl.NumberFormat(undefined, { minimumFractionDigits: fd(cur) }); }
  }
  return nfCache[k];
}
function money(minor, { sign = false, compact = false } = {}) {
  const c = cfg().currency; const v = Math.abs(minor) / 10 ** fd(c);
  let s = nf(c, compact).format(v);
  if (minor < 0) s = '−' + s; else if (sign && minor > 0) s = '+' + s;
  return s;
}
function curSymbol() { try { return nf(cfg().currency).formatToParts(0).find(p => p.type === 'currency')?.value || cfg().currency; } catch { return cfg().currency; } }
function minorToStr(minor) {
  const d = fd(); const neg = minor < 0; const s = String(Math.abs(minor)).padStart(d + 1, '0');
  return (neg ? '-' : '') + (d ? s.slice(0, -d) + '.' + s.slice(-d) : s);
}
/** Parse user text into integer minor units without floating-point maths. */
function parseAmount(raw, { allowZero = false, allowNeg = false } = {}) {
  let s = String(raw ?? '').trim().replace(/[\s\u00a0']/g, '');
  let neg = false;
  if (s.startsWith('-') || s.startsWith('−')) { neg = true; s = s.slice(1); }
  s = s.replace(/^[^\d.,]+/, '');
  if (!s) return { error: 'Enter an amount' };
  if (neg && !allowNeg) return { error: 'Enter a positive amount' };
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lc > -1) { const after = s.length - lc - 1; s = ((s.match(/,/g) || []).length === 1 && after > 0 && after <= 2) ? s.replace(',', '.') : s.replace(/,/g, ''); }
  if (!/^\d*\.?\d*$/.test(s) || s === '.') return { error: 'Use numbers only, for example 249.50' };
  const [i = '', f = ''] = s.split('.'); const d = fd();
  if (f.length > d) return { error: d ? `Use at most ${d} decimal places` : 'This currency has no decimal places' };
  const minor = Number((i || '0') + f.padEnd(d, '0'));
  if (!Number.isSafeInteger(minor) || minor > 1e14) return { error: 'That amount is too large' };
  if (minor === 0 && !allowZero) return { error: 'Amount must be more than zero' };
  return { value: neg ? -minor : minor };
}

/* ---------- defaults ---------- */
const EXP_CATS = [
  ['Food & dining', '🍽️', '#e07a3f', [['Groceries', '🛒'], ['Restaurants', '🍜'], ['Snacks & coffee', '☕']]],
  ['Transport', '🚌', '#3b82c4', [['Fuel', '⛽'], ['Cab & auto', '🚕']]],
  ['Rent & housing', '🏠', '#7a5bd0', []],
  ['Bills & utilities', '💡', '#d4a514', [['Electricity', '🔌'], ['Phone & internet', '📱']]],
  ['Shopping', '🛍️', '#d0508a', []],
  ['Health', '💊', '#2e9e6a', []],
  ['Education', '📚', '#4a6fd8', []],
  ['Entertainment', '🎬', '#c0463a', [['Subscriptions', '📺']]],
  ['Travel', '✈️', '#1f9bb0', []],
  ['Personal care', '💇', '#b36bd6', []],
  ['Gifts & donations', '🎁', '#e05a6c', []],
  ['Insurance', '🛡️', '#5c7a8a', []],
  ['Fees & charges', '🧾', '#8a6d4f', []],
  ['Other expense', '📦', '#7d8a85', []],
];
const INC_CATS = [['Salary', '💼', '#0a7a4c'], ['Business', '🏪', '#2e9e6a'], ['Interest', '🏦', '#3b82c4'], ['Refunds', '↩️', '#5c7a8a'], ['Gifts received', '🎁', '#e05a6c'], ['Other income', '➕', '#7d8a85']];
const ACCT_KINDS = { cash: ['Cash', '💵'], bank: ['Bank account', '🏦'], credit: ['Credit card', '💳'], wallet: ['Wallet / UPI', '📲'], savings: ['Savings', '🐖'], other: ['Other', '👛'] };
const EMOJIS = '🍽️ 🛒 🍜 ☕ 🍕 🍺 🚌 ⛽ 🚕 🚗 🏍️ 🚆 🏠 💡 🔌 📱 💧 🔥 🛍️ 👕 💊 🏥 📚 🎓 🎬 📺 🎮 🎵 ✈️ 🏨 💇 🎁 🙏 🛡️ 🧾 📦 💼 🏪 🏦 ↩️ ➕ 💰 📈 🐾 👶 🧹 🔧 🏋️ 💻 📰 🎉 🪙'.split(' ');
const COLORS = ['#e07a3f', '#d4a514', '#2e9e6a', '#0a7a4c', '#1f9bb0', '#3b82c4', '#4a6fd8', '#7a5bd0', '#b36bd6', '#d0508a', '#e05a6c', '#c0463a', '#8a6d4f', '#5c7a8a', '#7d8a85'];

function defaultCatOps() {
  const ops = [];
  EXP_CATS.forEach(([n, e, col, subs], o) => {
    const id = 'c_' + slug(n);
    ops.push({ col: 'cat', put: { id, name: n, icon: e, color: col, type: 'expense', parent: null, order: o, archived: false } });
    subs.forEach(([sn, se], i) => ops.push({ col: 'cat', put: { id: 'c_' + slug(sn), name: sn, icon: se, color: col, type: 'expense', parent: id, order: i, archived: false } }));
  });
  INC_CATS.forEach(([n, e, col], o) => ops.push({ col: 'cat', put: { id: 'c_' + slug(n), name: n, icon: e, color: col, type: 'income', parent: null, order: o, archived: false } }));
  return ops;
}
function defaultAcctOps() {
  return [['a_cash', 'Cash', 'cash'], ['a_bank', 'Bank account', 'bank'], ['a_card', 'Credit card', 'credit']]
    .map(([id, name, kind], i) => ({ col: 'acct', put: { id, name, kind, icon: ACCT_KINDS[kind][1], opening: 0, order: i, archived: false, created: nowIso() } }));
}
function defaultData() {
  const d = Object.fromEntries(COLS.map(c => [c, []]));
  for (const o of [...defaultCatOps(), ...defaultAcctOps()]) d[o.col].push(o.put);
  d.meta.push({ ...DEFAULT_SETTINGS, currency: cfg().currency, created: nowIso() });
  return d;
}

/* ---------- storage: on-device IndexedDB ---------- */
const DeviceStore = {
  mode: 'device', db: null,
  open() {
    return new Promise((res, rej) => {
      let r; try { r = indexedDB.open('pocket-ledger', 1); } catch (e) { return rej(e); }
      r.onupgradeneeded = () => { const d = r.result; for (const c of COLS) if (!d.objectStoreNames.contains(c)) d.createObjectStore(c, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('Could not open storage'));
      r.onblocked = () => rej(new Error('Close other Pocket Ledger windows and try again.'));
    });
  },
  async init() {
    if (!('indexedDB' in window)) throw new Error('This browser has no on-device database (IndexedDB). Private Browsing may block it.');
    this.db = await this.open();
    this.db.onversionchange = () => { this.db.close(); banner('Pocket Ledger was updated in another window. Reload to continue.', true); };
    await new Promise((res, rej) => {
      const t = this.db.transaction(COLS, 'readonly');
      for (const c of COLS) { const q = t.objectStore(c).getAll(); q.onsuccess = () => { for (const o of q.result) S[c].set(o.id, o); }; }
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
    try { this.persisted = await navigator.storage?.persisted?.(); if (!this.persisted) this.persisted = await navigator.storage?.persist?.(); } catch { /* ignore */ }
  },
  write(ops) {
    return new Promise((res, rej) => {
      const t = this.db.transaction([...new Set(ops.map(o => o.col))], 'readwrite');
      for (const o of ops) { const st = t.objectStore(o.col); if (o.put) st.put(o.put); else st.delete(o.del); }
      t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Save was cancelled'));
    });
  },
  replaceAll(data) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(COLS, 'readwrite');
      for (const c of COLS) { const st = t.objectStore(c); st.clear(); for (const o of data[c] || []) st.put(o); }
      t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Restore was cancelled'));
    });
  },
};

/* ---------- storage: private per-user documents when opened as a claude.ai artifact ---------- */
const CloudStore = {
  mode: 'cloud', db: null, base: '', unsubs: [], gen: 0,
  close() { for (const u of this.unsubs) { try { u(); } catch { /* ignore */ } } this.unsubs = []; this.gen++; },
  init(db, base, onRemote) {
    this.close(); const gen = this.gen;
    this.db = db; this.base = base;
    return new Promise((res, rej) => {
      const done = new Set(); let settled = false;
      for (const c of COLS) {
        const u = db.collection(`${this.base}/${c}`).onSnapshot(snap => {
          if (gen !== this.gen) return;
          let changed = false;
          for (const ch of snap.docChanges()) {
            const id = ch.doc.id;
            if (ch.type === 'removed') S[c].delete(id); else S[c].set(id, { ...ch.doc.data(), id });
            changed = true;
          }
          if (!snap.metadata.fromCache) { done.add(c); if (!settled && done.size === COLS.length) { settled = true; res(); } }
          if (settled && changed) onRemote();
        }, err => {
          if (gen !== this.gen) return;
          if (!settled) { settled = true; rej(err); }
          else banner('Lost the connection to your saved data. Reload the page to reconnect.', true);
        });
        this.unsubs.push(u);
      }
    });
  },
  ref(o) { return this.db.doc(`${this.base}/${o.col}/${o.put ? o.put.id : o.del}`); },
  async one(o) {
    const r = this.ref(o);
    for (let attempt = 0; ; attempt++) {
      try { return await (o.put ? r.set(o.put) : r.delete()); }
      catch (e) {
        if ((e?.code === 'unavailable' || e?.code === 'resource_exhausted') && attempt < 3) { await sleep(500 * 2 ** attempt + Math.random() * 400); continue; }
        throw e;
      }
    }
  },
  async write(ops, onProgress) {
    const m = new Map(); for (const o of ops) m.set(o.col + '/' + (o.put ? o.put.id : o.del), o);
    const list = [...m.values()]; let i = 0, n = 0; const errs = [];
    const worker = async () => { while (i < list.length) { const o = list[i++]; try { await this.one(o); } catch (e) { errs.push(e); } n++; onProgress?.(n, list.length); } };
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
    if (errs.length) throw errs[0];
  },
  async replaceAll(data, onProgress) {
    const ops = [], keep = new Set();
    for (const c of COLS) for (const o of data[c] || []) { ops.push({ col: c, put: o }); keep.add(c + '/' + o.id); }
    for (const c of COLS) for (const id of S[c].keys()) if (!keep.has(c + '/' + id)) ops.push({ col: c, del: id });
    await this.write(ops, onProgress);
  },
};

function errMsg(e) {
  const c = e?.code || e?.name;
  if (c === 'quota_exceeded' || c === 'QuotaExceededError') return 'Storage is full. Export a backup, then remove old data or sample data.';
  if (c === 'revoked' || c === 'not_granted') return 'Lost access to your saved data. Reload the page and try again.';
  if (c === 'invalid_argument') return ENV.space === 'home' ? 'You don’t have permission to change the household ledger. Ask the owner to share Pocket Ledger with you as an Editor.' : 'This change could not be saved (it was rejected as invalid).';
  if (c === 'read_only') return 'You can view this household ledger but not change it. Ask the owner to share Pocket Ledger with you as an Editor.';
  if (store?.mode === 'cloud') return 'Couldn’t save. Check your connection and try again.';
  return 'Couldn’t save: ' + (e?.message || 'unknown error');
}

/* ---------- commit with optimistic update + undo ---------- */
function apply(ops) { for (const o of ops) { if (o.put) S[o.col].set(o.put.id, o.put); else S[o.col].delete(o.del); } }
async function commit(ops, opts = {}) {
  if (ENV.readOnly) { const e = { code: 'read_only' }; toast(errMsg(e), { error: true }); throw e; }
  ops = ops.map(o => o.put ? { col: o.col, put: plain(o.put) } : o);
  const prev = ops.map(o => { const id = o.put ? o.put.id : o.del; return { col: o.col, id, old: S[o.col].get(id) }; });
  apply(ops); scheduleRender();
  try { await store.write(ops, opts.progress); }
  catch (e) {
    for (let k = prev.length - 1; k >= 0; k--) { const p = prev[k]; if (p.old) S[p.col].set(p.id, p.old); else S[p.col].delete(p.id); }
    scheduleRender(); toast(errMsg(e), { error: true });
    if (e?.code === 'invalid_argument' && ENV.space === 'home') { ENV.readOnly = true; banner('View only: you can see the household ledger but not change it. Ask the owner for Editor access.', true); }
    throw e;
  }
  return () => commit(prev.slice().reverse().map(p => p.old ? { col: p.col, put: p.old } : { col: p.col, del: p.id }));
}
const setSettings = patch => commit([{ col: 'meta', put: { ...cfg(), ...patch } }]);

/* ---------- derived data ---------- */
const txs = () => [...S.tx.values()];
const sortTx = a => a.sort((x, y) => y.date.localeCompare(x.date) || (y.created || '').localeCompare(x.created || ''));
const inRange = (t, from, to) => (!from || t.date >= from) && (!to || t.date <= to);
function topCat(id) { const c = S.cat.get(id); return c?.parent ? (S.cat.get(c.parent) || c) : c; }
function catLabel(id) { const c = S.cat.get(id); if (!c) return 'Uncategorized'; const p = c.parent && S.cat.get(c.parent); return p ? `${p.name} › ${c.name}` : c.name; }
const catsOf = (type, parent = null, withArchived = false) => [...S.cat.values()].filter(c => c.type === type && (c.parent || null) === parent && (withArchived || !c.archived)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
const accts = (withArchived = false) => [...S.acct.values()].filter(a => withArchived || !a.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const acctName = id => S.acct.get(id)?.name || 'Unknown account';
function totals(list) { let inc = 0, exp = 0; for (const t of list) { if (t.type === 'income') inc += t.amt; else if (t.type === 'expense') exp += t.amt; } return { inc, exp, net: inc - exp }; }
function spent(catId, from, to) {
  let s = 0;
  for (const t of S.tx.values()) {
    if (t.type !== 'expense' || t.date < from || t.date > to) continue;
    if (catId == null || t.cat === catId || S.cat.get(t.cat)?.parent === catId) s += t.amt;
  }
  return s;
}
function balance(id) {
  let b = S.acct.get(id)?.opening || 0;
  for (const t of S.tx.values()) {
    if (t.type === 'income' && t.acct === id) b += t.amt;
    else if (t.type === 'expense' && t.acct === id) b -= t.amt;
    else if (t.type === 'transfer') { if (t.acct === id) b -= t.amt; if (t.to === id) b += t.amt; }
  }
  return b;
}
function budgetRows(month) {
  const from = monthStart(month), to = monthEnd(month), w = cfg().warnAt;
  return [...S.budget.values()].filter(b => b.cat == null || S.cat.has(b.cat)).map(b => {
    const sp = spent(b.cat ?? null, from, to); const pct = b.amt ? sp / b.amt * 100 : 0;
    return { b, sp, left: b.amt - sp, pct, state: sp > b.amt ? 'over' : pct >= w ? 'warn' : 'ok' };
  }).sort((x, y) => (x.b.cat == null ? -1 : y.b.cat == null ? 1 : y.pct - x.pct));
}
const hasSample = () => COLS.some(c => [...S[c].values()].some(o => o.sample));

/* ---------- household members ---------- */
const names = new Map();
let namesBusy = false;
async function resolveNames() {
  if (!ENV.user || ENV.space !== 'home' || namesBusy) return;
  const ids = [...new Set([...S.tx.values()].map(t => t.by).filter(Boolean))].filter(id => id !== ENV.uid && !names.has(id));
  if (!ids.length) return;
  namesBusy = true;
  try { const ps = await ENV.user.profiles(ids); for (const id of ids) names.set(id, ps?.[id]?.name || ''); scheduleRender(); }
  catch { /* names stay generic */ } finally { namesBusy = false; }
}
const who = id => !id ? '' : id === ENV.uid ? 'You' : (names.get(id) || 'Other member');
const members = () => [...new Set([...S.tx.values()].map(t => t.by).filter(Boolean))];

/* ---------- recurring ---------- */
const FREQ = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };
function nextDate(r, d) {
  const n = Math.max(1, r.every || 1);
  if (r.freq === 'daily') return addDays(d, n);
  if (r.freq === 'weekly') return addDays(d, 7 * n);
  if (r.freq === 'yearly') return addMonthsAnchored(d, 12 * n, r.day || parseYmd(d).getDate());
  return addMonthsAnchored(d, n, r.day || parseYmd(d).getDate());
}
const recTxId = (rid, d) => `r${rid}_${d.replace(/-/g, '')}`;
function freqText(r) {
  const n = Math.max(1, r.every || 1); const unit = FREQ[r.freq] || 'month';
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (r.freq === 'monthly') s += ` on day ${r.day}`;
  return s;
}
let recRunning = false;
async function runRecurring() {
  if (recRunning || !ready || ENV.readOnly) return 0; recRunning = true;
  try {
    const t = today(), ops = []; let created = 0;
    for (const r of S.rec.values()) {
      if (r.paused || !validYmd(r.next)) continue;
      let d = r.next, guard = 0;
      while (d <= t && (!r.end || d <= r.end) && guard++ < 400) {
        const id = recTxId(r.id, d);
        if (!S.tx.has(id)) { ops.push({ col: 'tx', put: { ...r.tpl, id, date: d, recId: r.id, created: nowIso(), ...(r.sample ? { sample: true } : {}) } }); created++; }
        d = nextDate(r, d);
      }
      if (d !== r.next) ops.push({ col: 'rec', put: { ...r, next: d } });
    }
    if (ops.length) await commit(ops);
    return created;
  } catch { return 0; } finally { recRunning = false; }
}

/* ---------- UI state ---------- */
const ui = {
  month: monthStart(today()),
  f: { q: '', period: 'all', from: '', to: '', type: '', cat: '', acct: '', min: '', max: '' },
  limit: 150,
  rp: { kind: 'month', off: 0, from: '', to: '' },
  catType: 'expense', showArchived: false, acctId: null, chart: null, sel: -1,
};
let sheet = null; // { kind, st, render }

/* ---------- toast / banner / dialog ---------- */
let toastTimer = 0;
function toast(msg, { undo, error, ms } = {}) {
  const el = $('#toast'); clearTimeout(toastTimer);
  el.className = error ? 'error' : '';
  el.innerHTML = `<span class="msg"></span>${undo ? '<button type="button">Undo</button>' : ''}`;
  el.querySelector('.msg').textContent = msg;
  if (undo) { const b = el.querySelector('button'); b.onclick = async () => { b.disabled = true; el.hidden = true; try { await undo(); toast('Undone'); } catch { /* toast shown */ } }; }
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, ms || (undo ? 6000 : error ? 6000 : 2600));
}
function banner(msg, bad) { const b = $('#banner'); if (!msg) { b.hidden = true; return; } b.textContent = msg; b.className = bad ? 'bad' : ''; b.hidden = false; }

let dlgResolve = null;
function ask({ title, body = '', actions, confirmText }) {
  return new Promise(res => {
    if (dlgResolve) dlgResolve(null);
    dlgResolve = res;
    $('#dlgTitle').textContent = title;
    $('#dlgBody').innerHTML = body + (confirmText ? `<label class="field" style="margin-top:10px"><span>Type ${esc(confirmText)} to confirm</span><input type="text" id="dlgConfirm" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>` : '');
    const acts = [...actions, { key: null, label: 'Cancel' }];
    $('#dlgActions').innerHTML = acts.map((a, i) => `<button type="button" class="btn ${a.cls || ''}" data-i="${i}">${esc(a.label)}</button>`).join('');
    const btns = $$('#dlgActions button');
    btns.forEach((b, i) => b.onclick = () => { close(acts[i].key); });
    const gated = btns.filter((b, i) => acts[i].key && confirmText);
    if (confirmText) { gated.forEach(b => b.disabled = true); $('#dlgConfirm').oninput = e => gated.forEach(b => b.disabled = e.target.value.trim().toUpperCase() !== confirmText); }
    $('#dialogWrap').hidden = false;
    (confirmText ? $('#dlgConfirm') : btns[btns.length - 1]).focus();
    function close(k) { $('#dialogWrap').hidden = true; dlgResolve = null; res(k); }
  });
}
const confirmDanger = (title, body, label) => ask({ title, body, actions: [{ key: 'ok', label, cls: 'danger solid' }] }).then(k => k === 'ok');

/* ---------- sheet ---------- */
function openSheet(kind, st, renderFn, focusSel) {
  sheet = { kind, st, render: renderFn, dirty: false };
  $('#sheetWrap').hidden = false;
  document.body.style.overflow = 'hidden';
  drawSheet();
  if (focusSel) { const el = $(focusSel, $('#sheet')); el?.focus(); }
  else $('#sheet .sh-head button')?.focus({ preventScroll: true });
}
function drawSheet() {
  if (!sheet) return;
  const body = $('#sheet .sh-body'); const top = body ? body.scrollTop : 0;
  const { title, body: b, foot } = sheet.render(sheet.st);
  $('#sheet').innerHTML = `<div class="sh-head"><h2 id="sheetTitle">${esc(title)}</h2><button type="button" class="iconbtn" data-act="close-sheet" aria-label="Close">✕</button></div><form class="sh-body" id="shForm" novalidate>${b}<button type="submit" hidden></button></form>${foot ? `<div class="sh-foot">${foot}</div>` : ''}`;
  $('#sheet .sh-body').scrollTop = top;
}
async function closeSheet(force) {
  if (!sheet) return;
  if (!force && sheet.dirty) { const k = await ask({ title: 'Discard changes?', body: '<p>What you entered here will be lost.</p>', actions: [{ key: 'd', label: 'Discard', cls: 'danger' }] }); if (k !== 'd') return; }
  sheet = null; $('#sheetWrap').hidden = true; $('#sheet').innerHTML = ''; document.body.style.overflow = '';
  ui.txDraft = null;
}

/* ---------- small renderers ---------- */
function txRow(t) {
  const c = S.cat.get(t.cat), isT = t.type === 'transfer';
  const icon = isT ? '⇄' : (c?.icon || '❔');
  const title = t.payee || (isT ? `Transfer to ${acctName(t.to)}` : catLabel(t.cat));
  const sub = (isT ? `${acctName(t.acct)} → ${acctName(t.to)}` : [t.payee ? catLabel(t.cat) : null, acctName(t.acct)].filter(Boolean).join(' · ')) + (ENV.space === 'home' && t.by ? ` · ${who(t.by)}` : '');
  const amt = t.type === 'income' ? money(t.amt, { sign: true }) : t.type === 'expense' ? money(-t.amt) : money(t.amt);
  return `<li><button type="button" class="item" data-act="edit-tx" data-id="${esc(t.id)}"><span class="ico" style="background:${isT ? 'var(--line)' : tint(c?.color)}" aria-hidden="true">${esc(icon)}</span><span class="main"><span class="t">${esc(title)}${t.sample ? '<span class="tag">Sample</span>' : ''}${t.recId ? '<span class="tag rep" title="Recurring">↻</span>' : ''}</span><span class="s">${esc(sub)}${t.note ? ' · ' + esc(t.note) : ''}</span></span><span class="amt num ${t.type === 'income' ? 'inc' : ''}">${amt}</span></button></li>`;
}
function grouped(list, limit = Infinity) {
  let out = '', i = 0;
  while (i < list.length && i < limit) {
    const d = list[i].date; const day = [];
    while (i < list.length && list[i].date === d && i < limit) day.push(list[i++]);
    const T = totals(day);
    out += `<div class="day"><span>${esc(dayLabel(d))}</span><span class="num">${T.exp ? money(-T.exp) : ''}${T.inc ? ' ' + money(T.inc, { sign: true }) : ''}</span></div><ul class="list">${day.map(txRow).join('')}</ul>`;
  }
  return out;
}
function meter(r, label) {
  const st = r.state === 'over' ? `Over by ${money(-r.left)}` : `${Math.round(r.pct)}% used`;
  return `<div class="meter ${r.state}"><div class="top"><span>${label}</span><span class="num">${money(r.sp)} <span class="muted">of ${money(r.b.amt)}</span></span></div>
  <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(r.pct))}"><div class="fill" style="width:${Math.min(100, r.pct).toFixed(1)}%"></div></div>
  <div class="sub"><span class="st">${st}</span><span class="num">${r.left >= 0 ? money(r.left) + ' left' : ''}</span></div></div>`;
}
const budgetName = b => b.cat == null ? 'All spending' : esc(`${S.cat.get(b.cat)?.icon || ''} ${catLabel(b.cat)}`);
const emptyState = (title, text, btn = '') => `<div class="empty"><b>${title}</b>${text}${btn ? `<div>${btn}</div>` : ''}</div>`;
function catOptions(sel, { type, any = true, anyLabel = 'All categories', archived = true } = {}) {
  const types = type ? [type] : ['expense', 'income'];
  let h = any ? `<option value="">${esc(anyLabel)}</option>` : '';
  for (const ty of types) {
    h += `<optgroup label="${ty === 'expense' ? 'Expense' : 'Income'}">`;
    for (const c of catsOf(ty, null, archived)) {
      h += `<option value="${esc(c.id)}"${sel === c.id ? ' selected' : ''}>${esc(c.icon + ' ' + c.name)}</option>`;
      for (const s of catsOf(ty, c.id, archived)) h += `<option value="${esc(s.id)}"${sel === s.id ? ' selected' : ''}>&nbsp;&nbsp;&nbsp;${esc(s.icon + ' ' + s.name)}</option>`;
    }
    h += '</optgroup>';
  }
  return h;
}
const acctOptions = (sel, { any = false, archived = false, anyLabel = 'All accounts' } = {}) =>
  (any ? `<option value="">${esc(anyLabel)}</option>` : '') + accts(archived).map(a => `<option value="${esc(a.id)}"${sel === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('');

/* ---------- views ---------- */
const VIEWS = {};
const TOP = ['home', 'activity', 'reports', 'more'];

VIEWS.home = {
  title: () => ENV.space === 'home' ? 'Household ledger' : 'Pocket Ledger',
  html() {
    const m = ui.month, from = m, to = monthEnd(m), cur = monthStart(today());
    const list = txs().filter(t => inRange(t, from, to));
    const T = totals(list); const rows = budgetRows(m); const overall = rows.find(r => r.b.cat == null);
    const days = m === cur ? parseYmd(today()).getDate() : diffDays(from, to) + 1;
    const alerts = rows.filter(r => r.b.cat != null && r.state !== 'ok');
    let h = `<div class="hero"><div class="mnav"><button type="button" class="iconbtn" data-act="month" data-d="-1" aria-label="Previous month">‹</button><h2>${esc(fmtMonth(m))}</h2><button type="button" class="iconbtn" data-act="month" data-d="1" aria-label="Next month" ${m >= cur ? 'disabled' : ''}>›</button></div>
      <div class="lbl">Spent</div><div class="big num">${money(T.exp)}</div>
      <div class="avg num">${money(Math.round(T.exp / Math.max(1, days)))} a day on average</div>
      <div class="trio"><div><span class="lbl">Income</span><b class="num">${money(T.inc)}</b></div><div><span class="lbl">Net</span><b class="num">${money(T.net, { sign: true })}</b></div></div>
      ${overall ? meter(overall, 'Monthly budget') : `<button type="button" class="linkbtn" style="color:var(--lime)" data-act="budget-edit" data-id="b_all">Set a monthly budget ›</button>`}</div>`;
    if (!standalone() && !ENV.artifact && isIOS() && lsGet('pl-tip') !== '1')
      h += `<section class="block"><div class="alert"><span>📲</span><span><b>Install it:</b> tap Share, then “Add to Home Screen”. This keeps your data from being cleared by Safari after a week without use. <button type="button" class="linkbtn" data-act="dismiss-tip">Got it</button></span></div></section>`;
    if (hasSample()) h += `<section class="block"><div class="alert"><span>🧪</span><span>You’re seeing <b>sample data</b>, marked “Sample”. <button type="button" class="linkbtn" data-act="sample-remove">Remove sample data</button></span></div></section>`;
    const lb = cfg().lastBackup;
    if (store.mode === 'device' && S.tx.size >= 10 && (!lb || Date.now() - new Date(lb) > 30 * 864e5))
      h += `<section class="block"><div class="alert"><span>💾</span><span>${lb ? `Last backup ${esc(fmtStamp(lb))}.` : 'You haven’t made a backup yet.'} Your data lives only on this phone. <button type="button" class="linkbtn" data-act="backup">Back up now</button></span></div></section>`;
    if (alerts.length) h += `<section class="block"><h2>Budget alerts</h2>${alerts.map(r => `<div class="alert ${r.state === 'over' ? 'bad' : ''}"><span>${r.state === 'over' ? '⚠️' : '⏳'}</span><span><b>${budgetName(r.b)}</b>: ${r.state === 'over' ? `over by ${money(-r.left)}` : `${Math.round(r.pct)}% used, ${money(r.left)} left`}</span></div>`).join('')}</section>`;
    if (!S.tx.size) {
      h += emptyState('No transactions yet', '<p>Tap + to add your first expense or income. It takes a few seconds.</p>', `<button type="button" class="btn pri" data-act="add">Add a transaction</button> <button type="button" class="btn" data-act="sample-load">Try with sample data</button>`);
      return h;
    }
    const cats = byCat(list, 'expense').slice(0, 5);
    h += `<section class="block"><div class="h2">Top spending<span class="spacer"></span><a href="#reports" class="small">Reports ›</a></div>${cats.length ? catBars(cats, T.exp, from, to, 'expense') : `<p class="muted">No spending in ${esc(fmtMonth(m))}.</p>`}</section>`;
    const recent = sortTx(list).slice(0, 8);
    h += `<section class="block" style="padding-left:0;padding-right:0"><div class="h2" style="padding:0 16px">Recent<span class="spacer"></span><button type="button" class="linkbtn small" data-act="see-month">See all ›</button></div>${recent.length ? grouped(recent) : `<p class="muted pad">Nothing recorded in ${esc(fmtMonth(m))}.</p>`}</section>`;
    const soon = [...S.rec.values()].filter(r => !r.paused && r.next <= addDays(today(), 14) && (!r.end || r.next <= r.end)).sort((a, b) => a.next.localeCompare(b.next));
    if (soon.length) h += `<section class="block"><div class="h2">Coming up<span class="spacer"></span><a href="#recurring" class="small">Recurring ›</a></div><ul class="list card" style="padding:0">${soon.map(r => `<li><button type="button" class="item" data-act="rec-edit" data-id="${esc(r.id)}"><span class="main"><span class="t">${esc(r.tpl.payee || catLabel(r.tpl.cat))}</span><span class="s">${esc(dayLabel(r.next))} · ${esc(freqText(r))}</span></span><span class="amt num ${r.tpl.type === 'income' ? 'inc' : ''}">${r.tpl.type === 'income' ? money(r.tpl.amt, { sign: true }) : money(-r.tpl.amt)}</span></button></li>`).join('')}</ul></section>`;
    return h;
  },
};

function periodRange(p, f) {
  const t = today();
  if (p === 'month') return [monthStart(t), monthEnd(t)];
  if (p === 'last') { const s = addMonths(monthStart(t), -1); return [s, monthEnd(s)]; }
  if (p === 'year') return [t.slice(0, 4) + '-01-01', t.slice(0, 4) + '-12-31'];
  if (p === 'custom') return [f.from || '', f.to || ''];
  return ['', ''];
}
function filtered() {
  const f = ui.f; const [from, to] = periodRange(f.period, f);
  const q = f.q.trim().toLowerCase();
  const min = f.min ? parseAmount(f.min, { allowZero: true }).value : null, max = f.max ? parseAmount(f.max, { allowZero: true }).value : null;
  return sortTx(txs().filter(t => {
    if (!inRange(t, from, to)) return false;
    if (f.type && t.type !== f.type) return false;
    if (f.cat && t.cat !== f.cat && S.cat.get(t.cat)?.parent !== f.cat) return false;
    if (f.acct && t.acct !== f.acct && t.to !== f.acct) return false;
    if (f.by && t.by !== f.by) return false;
    if (min != null && t.amt < min) return false;
    if (max != null && t.amt > max) return false;
    if (q) {
      const hay = [t.payee, t.note, catLabel(t.cat), acctName(t.acct), t.to ? acctName(t.to) : '', minorToStr(t.amt), t.type].join(' ').toLowerCase();
      if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
    }
    return true;
  }));
}
const extraFilters = () => ['type', 'cat', 'acct', 'min', 'max', 'by'].filter(k => ui.f[k]).length;

VIEWS.activity = {
  title: () => 'Activity',
  html() {
    const f = ui.f; const list = filtered(); const T = totals(list); const n = extraFilters();
    const P = [['all', 'All time'], ['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['custom', 'Custom…']];
    let h = `<div class="searchbar"><input type="search" id="q" placeholder="Search payee, note, category, amount" value="${esc(f.q)}" autocomplete="off" enterkeyhint="search" aria-label="Search transactions"><button type="button" class="btn ${n ? 'pri' : ''}" data-act="open-filters" aria-label="Filters${n ? `, ${n} active` : ''}">⚙︎${n ? ' ' + n : ''}</button></div>
    <div class="chips" role="group" aria-label="Date range">${P.map(([k, l]) => `<button type="button" class="chip" data-act="period" data-v="${k}" aria-pressed="${f.period === k}">${l}${k === 'custom' && f.period === 'custom' && f.from ? `: ${esc(fmtShort(f.from))}–${f.to ? esc(fmtShort(f.to)) : '…'}` : ''}</button>`).join('')}</div>`;
    h += `<div class="sumline"><span><b>${list.length}</b> transaction${list.length === 1 ? '' : 's'}</span><span>Out <b class="num">${money(T.exp)}</b></span><span>In <b class="num">${money(T.inc)}</b></span>${(n || f.q || f.period !== 'all') ? '<button type="button" class="linkbtn small" data-act="clear-filters" style="min-height:0;padding:0">Clear filters</button>' : ''}</div>`;
    if (!S.tx.size) return h + emptyState('No transactions yet', '<p>Everything you add shows up here, newest first.</p>', '<button type="button" class="btn pri" data-act="add">Add a transaction</button>');
    if (!list.length) return h + emptyState('No matches', '<p>Try a different search or clear the filters.</p>', '<button type="button" class="btn" data-act="clear-filters">Clear filters</button>');
    h += grouped(list, ui.limit);
    if (list.length > ui.limit) h += `<div class="pad"><button type="button" class="btn block" data-act="more-tx">Show more (${list.length - ui.limit} left)</button></div>`;
    return h;
  },
};

function byCat(list, type) {
  const m = new Map();
  for (const t of list) { if (t.type !== type) continue; const k = topCat(t.cat)?.id || '_none'; m.set(k, (m.get(k) || 0) + t.amt); }
  return [...m].map(([id, v]) => ({ id, v, c: S.cat.get(id) })).sort((a, b) => b.v - a.v);
}
function catBars(rows, total, from, to, type) {
  const max = rows[0]?.v || 1;
  return `<ul class="bars">${rows.map(r => `<li><button type="button" data-act="drill" data-id="${esc(r.id)}" data-from="${from}" data-to="${to}" data-type="${type}" aria-label="${esc((r.c?.name || 'Uncategorized') + ', ' + money(r.v) + ', ' + Math.round(r.v / total * 100) + ' percent')}">
    <span class="e" aria-hidden="true">${esc(r.c?.icon || '❔')}</span><span class="nm">${esc(r.c?.name || 'Uncategorized')} <span class="muted small">${Math.round(r.v / total * 100)}%</span></span><span class="v num">${money(r.v)}</span>
    <span class="tr"><i style="width:${(r.v / max * 100).toFixed(1)}%;background:${isColor(r.c?.color) ? r.c.color : 'var(--bar)'}"></i></span></button></li>`).join('')}</ul>`;
}
function rpRange() {
  const r = ui.rp, t = today();
  if (r.kind === 'week') { const s = addDays(startOfWeek(t), 7 * r.off), e = addDays(s, 6); return { from: s, to: e, label: `${fmtShort(s)} – ${fmtShort(e)}` }; }
  if (r.kind === 'year') { const y = +t.slice(0, 4) + r.off; return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) }; }
  if (r.kind === 'custom') { const from = r.from || monthStart(t), to = r.to || t; return { from, to, label: `${fmtDate(from)} – ${fmtDate(to)}` }; }
  const s = addMonths(monthStart(t), r.off); return { from: s, to: monthEnd(s), label: fmtMonth(s) };
}
function buckets(from, to, list) {
  const days = diffDays(from, to) + 1, out = [];
  if (days <= 31) for (let d = from; d <= to; d = addDays(d, 1)) out.push({ from: d, to: d, short: String(parseYmd(d).getDate()), label: fmtDate(d) });
  else if (days <= 120) { let s = startOfWeek(from); while (s <= to) { const e = addDays(s, 6); out.push({ from: s < from ? from : s, to: e > to ? to : e, short: fmtShort(s), label: `Week of ${fmtShort(s)}` }); s = addDays(s, 7); } }
  else { let s = monthStart(from); while (s <= to) { const e = monthEnd(s); out.push({ from: s < from ? from : s, to: e > to ? to : e, short: fmtMon(s), label: fmtMonth(s) }); s = addMonths(s, 1); } }
  for (const b of out) { b.inc = 0; b.exp = 0; }
  for (const t of list) { if (t.type === 'transfer') continue; const b = out.find(b => t.date >= b.from && t.date <= b.to); if (b) b[t.type === 'income' ? 'inc' : 'exp'] += t.amt; }
  return out;
}
VIEWS.reports = {
  title: () => 'Reports',
  html() {
    const r = ui.rp; const R = rpRange();
    let h = `<div class="pad" style="padding-bottom:8px"><div class="seg" role="group" aria-label="Report period">${[['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['custom', 'Custom']].map(([k, l]) => `<button type="button" data-act="rp-kind" data-v="${k}" aria-pressed="${r.kind === k}">${l}</button>`).join('')}</div></div>`;
    if (r.kind === 'custom') h += `<div class="range"><label class="field"><span>From</span><input type="date" id="rpFrom" value="${esc(R.from)}"></label><label class="field"><span>To</span><input type="date" id="rpTo" value="${esc(R.to)}"></label></div>`;
    else h += `<div class="hero" style="background:none;color:inherit;padding-top:0;padding-bottom:0"><div class="mnav"><button type="button" class="iconbtn" data-act="rp-shift" data-d="-1" aria-label="Previous period">‹</button><h2 style="color:var(--ink)">${esc(R.label)}</h2><button type="button" class="iconbtn" data-act="rp-shift" data-d="1" aria-label="Next period" ${r.off >= 0 ? 'disabled' : ''}>›</button></div></div>`;
    if (R.from > R.to) return h + emptyState('Check the dates', '<p>The start date is after the end date.</p>');
    if (diffDays(R.from, R.to) > 3700) return h + emptyState('Range too long', '<p>Choose a range of ten years or less.</p>');
    const list = txs().filter(t => inRange(t, R.from, R.to)); const T = totals(list);
    const days = Math.max(1, Math.min(diffDays(R.from, R.to), diffDays(R.from, today())) + 1);
    h += `<section class="block" style="padding-top:4px"><div class="kpis"><div><span>Income</span><b class="num" style="color:var(--inc)">${money(T.inc)}</b></div><div><span>Expenses</span><b class="num">${money(T.exp)}</b></div><div><span>Net</span><b class="num" style="color:${T.net < 0 ? 'var(--bad)' : 'var(--inc)'}">${money(T.net, { sign: true })}</b></div></div>
      <p class="small muted" style="margin:8px 2px 0">Average spending ${money(Math.round(T.exp / days))} per day${T.inc ? ` · ${T.net >= 0 ? 'saved' : 'overspent'} ${Math.abs(Math.round(T.net / T.inc * 100))}% of income` : ''}. Transfers between your accounts are not counted.</p></section>`;
    if (!list.some(t => t.type !== 'transfer')) return h + emptyState('Nothing to chart yet', `<p>No income or expenses between ${esc(fmtDate(R.from))} and ${esc(fmtDate(R.to))}. Pick another period, or add transactions.</p>`);
    ui.chart = buckets(R.from, R.to, list);
    const unit = diffDays(R.from, R.to) + 1 <= 31 ? 'day' : diffDays(R.from, R.to) + 1 <= 120 ? 'week' : 'month';
    h += `<section class="block"><div class="h2">Income and spending by ${unit}<span class="spacer"></span><span class="key"><span><i style="background:var(--inc)"></i>In</span><span><i style="background:var(--coral)"></i>Out</span></span></div>
      <div class="chartbox"><svg id="trend" role="img" aria-label="Bar chart of income and spending by ${unit}"></svg></div><div class="readout num" id="readout">Tap a bar to see its amounts.</div></section>`;
    const exp = byCat(list, 'expense'), inc = byCat(list, 'income');
    h += `<section class="block"><div class="h2">Spending by category</div>${exp.length ? catBars(exp, T.exp, R.from, R.to, 'expense') : '<p class="muted">No spending in this period.</p>'}<p class="small muted">Tap a category to see its transactions.</p></section>`;
    if (inc.length) h += `<section class="block"><div class="h2">Income by category</div>${catBars(inc, T.inc, R.from, R.to, 'income')}</section>`;
    if (ENV.space === 'home') {
      const bm = new Map(); for (const t of list) if (t.type === 'expense') bm.set(t.by || '', (bm.get(t.by || '') || 0) + t.amt);
      const rows = [...bm].sort((a, b) => b[1] - a[1]); const mx = rows[0]?.[1] || 1;
      if (rows.length) h += `<section class="block"><div class="h2">Spending by person</div><ul class="bars">${rows.map(([id, v]) => `<li><button type="button" data-act="drill-by" data-id="${esc(id)}" data-from="${R.from}" data-to="${R.to}"><span class="e" aria-hidden="true">${id === ENV.uid ? '🙂' : id ? '👤' : '⚙️'}</span><span class="nm">${esc(id ? who(id) : 'Added automatically')} <span class="muted small">${Math.round(v / T.exp * 100)}%</span></span><span class="v num">${money(v)}</span><span class="tr"><i style="width:${(v / mx * 100).toFixed(1)}%;background:var(--bar)"></i></span></button></li>`).join('')}</ul><p class="small muted">Recurring items and sample data count as added automatically.</p></section>`;
    }
    const pm = new Map(); for (const t of list) if (t.type === 'expense' && t.payee) { const k = t.payee.trim().toLowerCase(); const o = pm.get(k) || { n: t.payee.trim(), v: 0, c: 0 }; o.v += t.amt; o.c++; pm.set(k, o); }
    const tp = [...pm.values()].sort((a, b) => b.v - a.v).slice(0, 5);
    if (tp.length) h += `<section class="block"><div class="h2">Top payees</div><ul class="list card" style="padding:0">${tp.map(p => `<li class="item" style="cursor:default"><span class="main"><span class="t">${esc(p.n)}</span><span class="s">${p.c} transaction${p.c > 1 ? 's' : ''}</span></span><span class="amt num">${money(p.v)}</span></li>`).join('')}</ul></section>`;
    return h;
  },
  after() { drawTrendSoon(); },
};
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }
let trendRO = null;
function drawTrendSoon() {
  const svg = $('#trend'); if (!svg) return;
  trendRO?.disconnect(); trendRO = new ResizeObserver(drawTrend); trendRO.observe(svg);
}
function drawTrend() {
  const svg = $('#trend'), B = ui.chart; if (!svg || !B) return;
  const W = svg.clientWidth || 320, H = 220, L = 54, R = 6, T = 10, Bm = 24, iw = W - L - R, ih = H - T - Bm;
  const max = niceMax(Math.max(1, ...B.map(b => Math.max(b.inc, b.exp))));
  const bw = iw / B.length, gw = Math.max(3, Math.min(30, bw * 0.78)), each = gw / 2;
  const y = v => T + ih - v / max * ih;
  let g = '';
  for (const f of [0, 0.5, 1]) g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}"/><text x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end">${esc(money(max * f, { compact: true }))}</text>`;
  const every = Math.max(1, Math.ceil(B.length / Math.max(1, Math.floor(iw / 40))));
  B.forEach((b, i) => {
    const x = L + i * bw + (bw - gw) / 2;
    if (i === ui.sel) g += `<rect class="sel" x="${L + i * bw}" y="${T}" width="${bw}" height="${ih}"/>`;
    if (b.inc) g += `<rect class="bi" x="${x}" y="${y(b.inc)}" width="${each}" height="${Math.max(1, ih - (y(b.inc) - T))}" rx="1.5"/>`;
    if (b.exp) g += `<rect class="be" x="${x + each}" y="${y(b.exp)}" width="${each}" height="${Math.max(1, ih - (y(b.exp) - T))}" rx="1.5"/>`;
    if (i % every === 0) g += `<text x="${L + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(b.short)}</text>`;
    g += `<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${ih + Bm}" fill="transparent" data-i="${i}" style="cursor:pointer"><title>${esc(`${b.label}: in ${money(b.inc)}, out ${money(b.exp)}`)}</title></rect>`;
  });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
}

VIEWS.more = {
  title: () => 'More',
  html() {
    const items = [['household', '🏠', 'Household sharing', store.mode === 'cloud' ? `Now: ${SPACES[ENV.space].label}` : 'Needs the claude.ai version'], ['budgets', '🎯', 'Budgets', `${S.budget.size} set`], ['accounts', '🏦', 'Accounts', `${accts().length} active`], ['categories', '🏷️', 'Categories', `${[...S.cat.values()].filter(c => !c.archived).length} active`], ['recurring', '↻', 'Recurring', `${S.rec.size} rule${S.rec.size === 1 ? '' : 's'}`], ['data', '💾', 'Backup, restore & export', ''], ['prefs', '⚙️', 'Preferences', `${cfg().currency}`], ['about', 'ℹ️', 'Privacy & help', '']];
    return `<section class="block"><div class="note">${storageNote(true)}</div></section><ul class="list menu">${items.map(([k, i, t, s]) => `<li><a class="item" href="#${k}"><span class="ico" aria-hidden="true">${i}</span><span class="main"><span class="t">${t}</span>${s ? `<span class="s">${esc(s)}</span>` : ''}</span><span class="chev" aria-hidden="true">›</span></a></li>`).join('')}</ul><p class="small muted pad">Pocket Ledger ${VERSION}</p>`;
  },
};
function storageNote(short) {
  if (store.mode === 'cloud' && ENV.space === 'home') return `<p><b>You’re in the shared Household ledger.</b> It is stored in this artifact’s storage on claude.ai, and everyone you have given Contributor or Editor access can see and change it. Viewers and commenters can’t see it. It is not end-to-end encrypted.</p>${short ? '' : '<p>Each person’s Personal ledger stays private, even from the others. It needs a connection. Download a backup now and then.</p>'}`;
  if (store.mode === 'cloud') return `<p><b>Where your data is:</b> in this artifact’s private storage on claude.ai, under your signed-in account. It follows you to any device where you open this page while signed in. It is kept separate from other people who open the page, but it is not end-to-end encrypted.</p>${short ? '' : '<p>It needs a connection to load and save. Make a JSON backup now and then so you hold your own copy.</p>'}`;
  return `<p><b>Where your data is:</b> only on this device, in this browser’s storage. Nothing is sent to a server, and there’s no account or sync.</p>${short ? '' : `<p>If you lose or replace this phone, or delete the app, the data is gone unless you have a backup file. Back up regularly and keep the file in iCloud Drive or Files.</p>${DeviceStore.persisted === true ? '<p>Persistent storage: granted.</p>' : ''}`}`;
}

VIEWS.budgets = {
  title: () => 'Budgets', back: '#more',
  html() {
    const m = ui.month, cur = monthStart(today()), rows = budgetRows(m);
    const overall = rows.find(r => r.b.cat == null), cats = rows.filter(r => r.b.cat != null);
    let h = `<div class="pad" style="padding-bottom:0"><div class="mnav" style="display:flex;align-items:center"><button type="button" class="iconbtn" data-act="month" data-d="-1" aria-label="Previous month">‹</button><h2 style="flex:1;text-align:center;font-size:16px">${esc(fmtMonth(m))}</h2><button type="button" class="iconbtn" data-act="month" data-d="1" aria-label="Next month" ${m >= cur ? 'disabled' : ''}>›</button></div>
      <p class="small muted">Budgets repeat every month. You’re warned at ${cfg().warnAt}% and when you go over.</p></div>`;
    h += `<section class="block"><h2>Overall</h2>${overall ? `<button type="button" class="card" style="width:100%;text-align:left;border:0;cursor:pointer;color:inherit" data-act="budget-edit" data-id="b_all">${meter(overall, 'All spending')}</button>` : `<div class="card"><p style="margin:0 0 10px">No overall budget. Set one to see how much you can still spend this month.</p><button type="button" class="btn pri" data-act="budget-edit" data-id="b_all">Set overall budget</button></div>`}</section>`;
    h += `<section class="block"><div class="h2">By category<span class="spacer"></span><button type="button" class="btn sm" data-act="budget-new">+ Add</button></div>`;
    h += cats.length ? cats.map(r => `<button type="button" class="card" style="width:100%;text-align:left;border:0;cursor:pointer;margin-bottom:8px;color:inherit" data-act="budget-edit" data-id="${esc(r.b.id)}">${meter(r, budgetName(r.b))}</button>`).join('') : '<p class="muted">No category budgets yet. Add one for categories you want to keep an eye on, like Food or Shopping.</p>';
    return h + '</section>';
  },
};

VIEWS.accounts = {
  title: () => 'Accounts', back: '#more',
  html() {
    const list = accts(true); const act = list.filter(a => !a.archived), arch = list.filter(a => a.archived);
    const net = act.reduce((s, a) => s + balance(a.id), 0);
    const row = a => { const b = balance(a.id); return `<li><button type="button" class="item" data-act="acct-open" data-id="${esc(a.id)}"><span class="ico" aria-hidden="true">${esc(a.icon || ACCT_KINDS[a.kind]?.[1] || '👛')}</span><span class="main"><span class="t">${esc(a.name)}${a.archived ? ' <span class="tag rep">Archived</span>' : ''}</span><span class="s">${esc(ACCT_KINDS[a.kind]?.[0] || 'Other')}${a.kind === 'credit' && b < 0 ? ' · owed' : ''}</span></span><span class="amt num ${b < 0 ? 'neg' : ''}">${money(b)}</span><span class="chev" aria-hidden="true">›</span></button></li>`; };
    return `<section class="block"><div class="card"><div class="small muted">Total across active accounts</div><div class="num" style="font-size:28px;font-weight:700;color:${net < 0 ? 'var(--bad)' : 'inherit'}">${money(net)}</div></div>
      <p class="small muted">Balances are tracked manually: opening balance plus what you record here. Nothing is linked to a bank or card provider.</p></section>
      <ul class="list">${act.map(row).join('')}</ul><div class="pad"><button type="button" class="btn block" data-act="acct-new">+ Add account</button></div>
      ${arch.length ? `<section class="block"><h2 class="muted">Archived</h2></section><ul class="list">${arch.map(row).join('')}</ul>` : ''}`;
  },
};
VIEWS.account = {
  title: () => S.acct.get(ui.acctId)?.name || 'Account', back: '#accounts',
  html() {
    const a = S.acct.get(ui.acctId); if (!a) return emptyState('Account not found', '<p>It may have been deleted.</p>', '<a class="btn" href="#accounts">Back to accounts</a>');
    const b = balance(a.id); const list = sortTx(txs().filter(t => t.acct === a.id || t.to === a.id));
    return `<section class="block"><div class="card"><div class="small muted">${esc(ACCT_KINDS[a.kind]?.[0] || 'Account')} · tracked manually</div><div class="num" style="font-size:32px;font-weight:700;color:${b < 0 ? 'var(--bad)' : 'inherit'}">${money(b)}</div>
      <div class="small muted">Opening balance ${money(a.opening || 0)} · ${list.length} transaction${list.length === 1 ? '' : 's'}</div>
      <div class="btnrow" style="margin-top:12px"><button type="button" class="btn sm" data-act="acct-edit" data-id="${esc(a.id)}">Edit account</button><button type="button" class="btn sm" data-act="acct-filter" data-id="${esc(a.id)}">Open in Activity</button></div></div></section>
      ${list.length ? grouped(list, 200) : emptyState('No transactions', '<p>Transactions paid from or into this account appear here.</p>')}`;
  },
};

VIEWS.categories = {
  title: () => 'Categories', back: '#more',
  html() {
    const ty = ui.catType, arch = ui.showArchived;
    const tops = catsOf(ty, null, arch);
    const row = (c, sibs, i, sub) => `<li style="display:flex;align-items:center;padding-right:12px"><button type="button" class="item ${sub ? 'indent' : ''}" data-act="cat-edit" data-id="${esc(c.id)}"><span class="ico" style="background:${tint(c.color)}" aria-hidden="true">${esc(c.icon)}</span><span class="main"><span class="t">${esc(c.name)}${c.archived ? ' <span class="tag rep">Archived</span>' : ''}</span>${!sub && catsOf(ty, c.id, arch).length ? `<span class="s">${catsOf(ty, c.id, arch).length} subcategories</span>` : ''}</span></button>
      <span class="reorder"><button type="button" data-act="cat-move" data-id="${esc(c.id)}" data-d="-1" aria-label="Move ${esc(c.name)} up" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" data-act="cat-move" data-id="${esc(c.id)}" data-d="1" aria-label="Move ${esc(c.name)} down" ${i === sibs.length - 1 ? 'disabled' : ''}>↓</button></span></li>`;
    let li = '';
    tops.forEach((c, i) => { li += row(c, tops, i, false); const subs = catsOf(ty, c.id, arch); subs.forEach((s, j) => { li += row(s, subs, j, true); }); });
    return `<div class="pad" style="padding-bottom:8px"><div class="seg" role="group" aria-label="Category type">${[['expense', 'Expense'], ['income', 'Income']].map(([k, l]) => `<button type="button" data-act="cat-type" data-v="${k}" aria-pressed="${ty === k}">${l}</button>`).join('')}</div></div>
      <ul class="list">${li}</ul>
      <div class="pad btnrow"><button type="button" class="btn pri" data-act="cat-new">+ Add category</button><button type="button" class="btn" data-act="cat-arch">${arch ? 'Hide archived' : 'Show archived'}</button></div>
      <p class="small muted pad" style="padding-top:0">Archived categories are hidden when adding transactions but stay in your history and reports.</p>`;
  },
};

VIEWS.recurring = {
  title: () => 'Recurring', back: '#more',
  html() {
    const list = [...S.rec.values()].sort((a, b) => (a.paused - b.paused) || a.next.localeCompare(b.next));
    let h = `<section class="block"><p class="small muted" style="margin-top:0">Due items are added automatically each time you open the app, including any that were missed while it was closed. To make something repeat, turn on “Repeat” when adding it.</p><button type="button" class="btn pri block" data-act="rec-new">+ New recurring transaction</button></section>`;
    if (!list.length) return h + emptyState('No recurring transactions', '<p>Use these for rent, salary, subscriptions and bills.</p>');
    return h + `<ul class="list">${list.map(r => `<li><button type="button" class="item" data-act="rec-edit" data-id="${esc(r.id)}"><span class="ico" style="background:${tint(S.cat.get(r.tpl.cat)?.color)}" aria-hidden="true">${esc(r.tpl.type === 'transfer' ? '⇄' : S.cat.get(r.tpl.cat)?.icon || '↻')}</span><span class="main"><span class="t">${esc(r.tpl.payee || catLabel(r.tpl.cat))}${r.paused ? ' <span class="tag rep">Paused</span>' : ''}${r.sample ? '<span class="tag">Sample</span>' : ''}</span><span class="s">${esc(freqText(r))} · ${r.end && r.next > r.end ? 'ended' : 'next ' + esc(fmtDate(r.next))}</span></span><span class="amt num ${r.tpl.type === 'income' ? 'inc' : ''}">${r.tpl.type === 'income' ? money(r.tpl.amt, { sign: true }) : r.tpl.type === 'expense' ? money(-r.tpl.amt) : money(r.tpl.amt)}</span></button></li>`).join('')}</ul>`;
  },
};

VIEWS.data = {
  title: () => 'Backup & export', back: '#more',
  html() {
    const lb = cfg().lastBackup; const n = S.tx.size;
    return `<section class="block"><div class="note">${storageNote(false)}</div></section>
    <section class="block"><h2>Backup</h2><p class="muted small" style="margin-top:0">A backup is one .json file with everything: transactions, categories, accounts, budgets, recurring rules and preferences. ${lb ? `Last backup: ${esc(fmtStamp(lb))}.` : 'No backup made yet.'}</p>
      <div class="btnrow"><button type="button" class="btn pri" data-act="backup">Download backup</button><button type="button" class="btn" data-act="restore">Restore from backup…</button></div>
      <input type="file" id="restoreFile" accept=".json,application/json" hidden></section>
    <section class="block"><h2>Export to CSV</h2><p class="muted small" style="margin-top:0">For spreadsheets such as Numbers, Excel or Google Sheets. CSV is for reading, not for restoring.</p>
      <label class="field"><span>Which transactions</span><select id="csvRange"><option value="all">All time (${n})</option><option value="month">This month</option><option value="last">Last month</option><option value="year">This year</option><option value="filter">Current Activity filter</option></select></label>
      <button type="button" class="btn" data-act="csv">Export CSV</button></section>
    <section class="block"><h2>Sample data</h2><p class="muted small" style="margin-top:0">About three months of made-up transactions, each marked “Sample”. Removing it deletes only items marked as sample.</p>
      <div class="btnrow"><button type="button" class="btn" data-act="sample-load">Load sample data</button><button type="button" class="btn" data-act="sample-remove" ${hasSample() ? '' : 'disabled'}>Remove sample data</button></div></section>
    <section class="block"><h2>Erase everything</h2><p class="muted small" style="margin-top:0">Deletes all transactions, budgets, accounts and recurring rules, and resets the categories. This can’t be undone, so download a backup first.</p>
      <button type="button" class="btn danger" data-act="erase">Erase all data…</button></section>`;
  },
};

VIEWS.prefs = {
  title: () => 'Preferences', back: '#more',
  html() {
    const c = cfg();
    const curs = CURRENCIES.includes(c.currency) ? CURRENCIES : [c.currency, ...CURRENCIES];
    return `<section class="block"><label class="field"><span>Currency</span><select id="prefCur">${curs.map(k => `<option value="${k}"${k === c.currency ? ' selected' : ''}>${k} — ${esc(currencyName(k))}</option>`).join('')}</select></label>
      <p class="small muted" style="margin-top:-6px">Changing currency changes only how amounts are shown. It does not convert them. Use one currency for all records.</p>
      <label class="field"><span>Week starts on</span><select id="prefWeek"><option value="1"${c.weekStart === 1 ? ' selected' : ''}>Monday</option><option value="0"${c.weekStart === 0 ? ' selected' : ''}>Sunday</option><option value="6"${c.weekStart === 6 ? ' selected' : ''}>Saturday</option></select></label>
      <label class="field"><span>Warn me when a budget reaches</span><select id="prefWarn">${[50, 60, 70, 75, 80, 85, 90, 95].map(v => `<option value="${v}"${c.warnAt === v ? ' selected' : ''}>${v}%</option>`).join('')}</select></label>
      <p class="small muted">Light and dark appearance follow your iPhone’s setting.</p></section>`;
  },
};
function currencyName(k) { try { return new Intl.DisplayNames(undefined, { type: 'currency' }).of(k); } catch { return k; } }

VIEWS.household = {
  title: () => 'Household sharing', back: '#more',
  html() {
    if (store.mode !== 'cloud') return `<div class="prose"><div class="note"><p><b>Household sharing works in the claude.ai version of Pocket Ledger.</b> Sharing needs somewhere online that both phones can reach, and this installed app keeps everything only on this phone, with no server.</p></div>
      <h3>To share with your household</h3><ol><li>Open Pocket Ledger on claude.ai (the link is in the setup guide), signed in.</li><li>Tap the ledger switch at the top right and choose <b>Household</b>.</li><li>Invite the other person as described there.</li></ol>
      <p>To move existing entries: Download backup here, then Restore it into the Household ledger.</p></div>`;
    const cur = ENV.space;
    return `<section class="block"><div class="note">${storageNote(false)}</div></section>
      <section class="block"><h2>Which ledger</h2>${spaceChoices(cur)}</section>
      <div class="prose"><h3>Invite your partner</h3><ol>
        <li>Tap Share below (or use the Share menu for this page on claude.ai).</li>
        <li>Add their email and choose <b>Editor</b>. Contributor also works for people in your own organization. Someone outside your organization needs Editor, and your organization’s settings must allow inviting outside people.</li>
        <li>They open the link, sign in to claude.ai, tap the ledger switch at the top right and pick <b>Household</b>.</li></ol>
        <p><claude-share></claude-share></p>
        <h3>Good to know</h3><ul><li>Each entry shows who added it, and Reports splits spending by person.</li><li>Budgets, categories, accounts, recurring items and the currency are shared in the household.</li><li>Changes appear on the other phone within seconds while the app is open.</li><li>To start the household with your existing entries: in Personal, Download backup, switch to Household, then Restore it (only while the household is empty, since restoring replaces it).</li></ul></div>`;
  },
};
function spaceChoices(cur) {
  return Object.entries(SPACES).map(([k, s]) => `<button type="button" class="card" style="width:100%;text-align:left;border:2px solid ${k === cur ? 'var(--accent)' : 'transparent'};cursor:pointer;margin-bottom:8px;color:inherit;display:flex;gap:12px;align-items:center" data-act="space-go" data-v="${k}" aria-pressed="${k === cur}"><span style="font-size:26px" aria-hidden="true">${s.icon}</span><span style="flex:1"><b>${s.label}${k === cur ? ' · open now' : ''}</b><br><span class="small muted">${k === 'me' ? 'Only you can see it.' : 'Shared with the people you invite to Pocket Ledger as Contributor or Editor.'}</span></span></button>`).join('');
}

VIEWS.about = {
  title: () => 'Privacy & help', back: '#more',
  html() {
    return `<div class="prose"><div class="note">${storageNote(false)}</div>
    <h3>What is stored</h3><p>Only what you type: amounts, dates, categories, accounts, payees, notes, budgets and preferences. No name, email, bank login or card number is ever asked for.</p>
    <h3>No tracking</h3><p>No analytics, ads or third-party scripts. The app makes no network requests with your data${store.mode === 'cloud' ? ' other than saving it to your private claude.ai storage' : ''}.</p>
    <h3>Bank accounts</h3><p>Accounts here are manual ledgers. Nothing connects to your bank, so balances are only as accurate as what you record. To correct one, edit its opening balance.</p>
    <h3>Dates and money</h3><p>Each transaction keeps the calendar date you chose, with no time zone, so it never moves to another day when you travel. Amounts are stored as whole minor units (such as paise), so totals don’t pick up rounding errors.</p>
    <h3>Changing or losing your phone</h3><p>${store.mode === 'cloud' ? 'Sign in to claude.ai on the new device and open this page: your data is there. A JSON backup is still a good idea.' : 'Download a backup (More → Backup) and save it to iCloud Drive. On the new phone, install the app, then Restore from that file. Without a backup, data on a lost phone can’t be recovered.'}</p>
    <h3>Limits</h3><ul><li>No reminders or push notifications. Recurring items are added when you open the app.</li><li>No receipt photos.</li><li>One currency at a time, with no conversion.</li>${store.mode === 'cloud' ? '<li>Needs an internet connection. A page holds up to about 25,000 saved items, which is years of everyday use.</li>' : '<li>No sync between devices. Move data with backup and restore.</li>'}</ul></div>`;
  },
};

/* ---------- routing & render ---------- */
const ROUTES = new Set(Object.keys(VIEWS));
const route = () => { const h = location.hash.slice(1); return ROUTES.has(h) ? h : 'home'; };
let rq = 0;
function scheduleRender() { if (!rq) rq = requestAnimationFrame(() => { rq = 0; render(); }); }
function render() {
  if (!ready) return;
  const r = route(), V = VIEWS[r], v = $('#view');
  const ae = document.activeElement, fid = ae && v.contains(ae) && ae.id; let sel = null;
  try { if (fid && ae.selectionStart != null) sel = [ae.selectionStart, ae.selectionEnd]; } catch { /* ignore */ }
  trendRO?.disconnect(); trendRO = null;
  const back = V.back;
  $('#top').innerHTML = `${back ? `<button type="button" class="back" data-go="${back}" aria-label="Back">‹ ${back === '#accounts' ? 'Accounts' : 'More'}</button>` : ''}<h1 id="title"></h1>${store.mode === 'cloud' ? `<button type="button" class="mode" data-act="space" aria-label="Ledger: ${SPACES[ENV.space].label}. Tap to switch">${SPACES[ENV.space].icon} ${SPACES[ENV.space].label} ▾</button>` : '<span class="mode">On this device</span>'}`;
  $('#title').textContent = V.title();
  document.title = r === 'home' ? 'Pocket Ledger' : `${V.title()} · Pocket Ledger`;
  v.innerHTML = V.html();
  V.after?.(v);
  const tab = TOP.includes(r) ? r : (r === 'budgets' || r === 'accounts' || r === 'account' || r === 'categories' || r === 'recurring' || r === 'data' || r === 'prefs' || r === 'about' || r === 'household') ? 'more' : 'home';
  $$('#tabs a').forEach(a => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (fid) { const el = document.getElementById(fid); if (el) { el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(...sel); } catch { /* ignore */ } } }
}
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

/* ---------- transaction sheet ---------- */
function blankTx(type = 'expense') {
  const c = cfg(); const a = (c.lastAcct && S.acct.get(c.lastAcct) && !S.acct.get(c.lastAcct).archived) ? c.lastAcct : accts()[0]?.id || '';
  return { id: null, type, amt: '', cat: '', acct: a, to: accts().find(x => x.id !== a)?.id || '', date: today(), payee: '', note: '', repeat: false, freq: 'monthly', end: '', catTouched: false, errs: {} };
}
function openTx(st, focusAmount = true) {
  ui.txDraft = st;
  openSheet('tx', st, renderTx, focusAmount ? '#f-amt' : null);
}
function renderTx(f) {
  const isT = f.type === 'transfer', editing = !!f.id;
  const orig = editing ? S.tx.get(f.id) : null;
  let b = `<div class="seg ${f.type === 'expense' ? 'exp' : ''}" role="group" aria-label="Type">${[['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer']].map(([k, l]) => `<button type="button" data-act="f-type" data-v="${k}" aria-pressed="${f.type === k}">${l}</button>`).join('')}</div>
    <label class="amountbox"><span class="cur" aria-hidden="true">${esc(curSymbol())}</span><input id="f-amt" name="amt" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="0" value="${esc(f.amt)}" aria-label="Amount" aria-invalid="${!!f.errs.amt}" class="num ${f.errs.amt ? 'invalid' : ''}"></label>
    ${f.errs.amt ? `<div class="err" role="alert" style="margin-top:-8px;margin-bottom:10px">${esc(f.errs.amt)}</div>` : ''}`;
  if (!isT) {
    const tops = catsOf(f.type);
    const curTop = topCat(f.cat);
    if (f.cat && S.cat.get(f.cat)?.archived && !tops.some(c => c.id === curTop?.id)) tops.push(curTop);
    b += `<span class="lbl2">Category</span><div class="catgrid" role="group" aria-label="Category">${tops.map(c => `<button type="button" data-act="f-cat" data-id="${esc(c.id)}" aria-pressed="${curTop?.id === c.id}"><span class="e" aria-hidden="true">${esc(c.icon)}</span><span>${esc(c.name)}</span></button>`).join('')}</div>`;
    if (!tops.length) b += `<p class="muted small">No ${f.type} categories yet. Add one in More → Categories.</p>`;
    const subs = curTop ? catsOf(f.type, curTop.id) : [];
    if (subs.length) b += `<div class="subrow" role="group" aria-label="Subcategory"><button type="button" class="chip" data-act="f-cat" data-id="${esc(curTop.id)}" aria-pressed="${f.cat === curTop.id}">${esc(curTop.name)} (general)</button>${subs.map(s => `<button type="button" class="chip" data-act="f-cat" data-id="${esc(s.id)}" aria-pressed="${f.cat === s.id}">${esc(s.icon + ' ' + s.name)}</button>`).join('')}</div>`;
    if (f.errs.cat) b += `<div class="err" role="alert">${esc(f.errs.cat)}</div>`;
    b += '<div style="height:8px"></div>';
  }
  b += isT
    ? `<div class="grid2"><label class="field"><span>From account</span><select id="f-acct">${acctOptions(f.acct)}</select></label><label class="field"><span>To account</span><select id="f-to">${acctOptions(f.to)}</select></label></div>${f.errs.acct ? `<div class="err" role="alert" style="margin-top:-8px;margin-bottom:10px">${esc(f.errs.acct)}</div>` : ''}`
    : `<label class="field"><span>${f.type === 'income' ? 'Paid into' : 'Paid with'}</span><select id="f-acct">${acctOptions(f.acct)}</select>${f.errs.acct ? `<div class="err" role="alert">${esc(f.errs.acct)}</div>` : ''}</label>`;
  b += `<label class="field"><span>Date</span><input type="date" id="f-date" value="${esc(f.date)}" required class="${f.errs.date ? 'invalid' : ''}">${f.errs.date ? `<div class="err" role="alert">${esc(f.errs.date)}</div>` : ''}
    <div class="quick"><button type="button" class="chip" data-act="f-date" data-v="0" aria-pressed="${f.date === today()}">Today</button><button type="button" class="chip" data-act="f-date" data-v="-1" aria-pressed="${f.date === addDays(today(), -1)}">Yesterday</button></div></label>
    <label class="field"><span>${f.type === 'income' ? 'From (payer)' : isT ? 'Description' : 'Paid to (merchant or person)'}</span><input type="text" id="f-payee" list="payees" maxlength="80" autocomplete="off" autocapitalize="words" enterkeyhint="done" value="${esc(f.payee)}" placeholder="Optional"></label>
    <datalist id="payees">${payeeList(f.type).map(p => `<option value="${esc(p)}"></option>`).join('')}</datalist>
    <label class="field"><span>Note</span><textarea id="f-note" maxlength="500" rows="2" placeholder="Optional">${esc(f.note)}</textarea></label>`;
  if (!editing) {
    b += `<label class="toggle"><span><b>Repeat</b><br><span class="small muted">Rent, salary, subscriptions, bills</span></span><input type="checkbox" id="f-repeat" ${f.repeat ? 'checked' : ''}></label>`;
    if (f.repeat) b += `<div class="grid2"><label class="field"><span>How often</span><select id="f-freq">${Object.entries({ weekly: 'Every week', monthly: 'Every month', yearly: 'Every year', daily: 'Every day' }).map(([k, l]) => `<option value="${k}"${f.freq === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><label class="field"><span>Ends (optional)</span><input type="date" id="f-end" value="${esc(f.end)}"></label></div>${f.errs.end ? `<div class="err" role="alert">${esc(f.errs.end)}</div>` : ''}<p class="small muted" style="margin-top:0">Future copies are added automatically when they come due.${f.date < today() ? ' Missed dates since the start date are added too.' : ''}</p>`;
  } else if (orig?.recId) {
    b += `<p class="small muted">Part of a recurring series. Changes here affect only this one. <button type="button" class="linkbtn small" data-act="rec-edit" data-id="${esc(orig.recId)}">Edit the series</button></p>`;
  }
  if (editing) b += `<div class="btnrow" style="margin-top:12px"><button type="button" class="btn" data-act="f-dup">Duplicate</button><button type="button" class="btn danger" data-act="f-del">Delete</button></div>${orig?.created ? `<p class="small muted">Added ${esc(fmtStamp(orig.created))}${orig.updated ? ` · edited ${esc(fmtStamp(orig.updated))}` : ''}</p>` : ''}`;
  return { title: editing ? 'Edit transaction' : f.dupOf ? 'Duplicate transaction' : 'New transaction', body: b, foot: `<button type="button" class="btn pri" id="f-save" data-act="f-save">${editing ? 'Save changes' : 'Add ' + f.type}</button>` };
}
function payeeList(type) {
  const seen = new Map();
  for (const t of sortTx(txs()).slice(0, 600)) if (t.payee && t.type === type) { const k = t.payee.trim().toLowerCase(); if (!seen.has(k)) seen.set(k, t.payee.trim()); }
  return [...seen.values()].slice(0, 200);
}
function syncTx() {
  const f = sheet?.st; if (!f || sheet.kind !== 'tx') return;
  const v = id => document.getElementById(id);
  if (v('f-amt')) f.amt = v('f-amt').value;
  if (v('f-acct')) f.acct = v('f-acct').value;
  if (v('f-to')) f.to = v('f-to').value;
  if (v('f-date')) f.date = v('f-date').value;
  if (v('f-payee')) f.payee = v('f-payee').value;
  if (v('f-note')) f.note = v('f-note').value;
  if (v('f-repeat')) f.repeat = v('f-repeat').checked;
  if (v('f-freq')) f.freq = v('f-freq').value;
  if (v('f-end')) f.end = v('f-end').value;
}
let saving = false;
async function saveTx() {
  if (saving) return; syncTx();
  const f = sheet.st; const errs = {};
  const p = parseAmount(f.amt); if (p.error) errs.amt = p.error;
  if (f.type !== 'transfer' && !S.cat.has(f.cat)) errs.cat = 'Choose a category';
  if (!S.acct.has(f.acct)) errs.acct = 'Choose an account';
  if (f.type === 'transfer') { if (!S.acct.has(f.to)) errs.acct = 'Choose the account the money goes to'; else if (f.to === f.acct) errs.acct = 'From and To must be different accounts'; }
  if (!validYmd(f.date)) errs.date = 'Choose a valid date';
  if (f.repeat && f.end && (!validYmd(f.end) || f.end < f.date)) errs.end = 'End date must be on or after the start date';
  f.errs = errs;
  if (Object.keys(errs).length) { drawSheet(); const first = $('#sheet .invalid, #sheet .err'); first?.scrollIntoView({ block: 'center' }); if (errs.amt) $('#f-amt')?.focus(); return; }
  saving = true; const btn = $('#f-save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    const old = f.id ? S.tx.get(f.id) : null;
    const tx = { ...(old || {}), id: f.id || newId(), type: f.type, amt: p.value, cat: f.type === 'transfer' ? null : f.cat, acct: f.acct, to: f.type === 'transfer' ? f.to : null, date: f.date, payee: f.payee.trim().slice(0, 80), note: f.note.trim().slice(0, 500), created: old?.created || nowIso() };
    if (old) { tx.updated = nowIso(); if (ENV.uid) tx.ed = ENV.uid; } else if (ENV.uid) tx.by = ENV.uid;
    const ops = [];
    let rule = null;
    if (!old && f.repeat) {
      rule = { id: newId(), tpl: { type: tx.type, amt: tx.amt, cat: tx.cat, acct: tx.acct, to: tx.to, payee: tx.payee, note: tx.note }, freq: f.freq, every: 1, day: parseYmd(f.date).getDate(), start: f.date, end: f.end || null, paused: false, created: nowIso() };
      rule.next = nextDate(rule, f.date); tx.id = recTxId(rule.id, f.date); tx.recId = rule.id;
      ops.push({ col: 'rec', put: rule });
    }
    ops.unshift({ col: 'tx', put: tx });
    if (cfg().lastAcct !== tx.acct) ops.push({ col: 'meta', put: { ...cfg(), lastAcct: tx.acct } });
    const beforeStates = tx.type === 'expense' ? budgetStatesFor(tx, old) : null;
    const undo = await commit(ops);
    closeSheet(true);
    let msg = old ? 'Saved' : `Added ${money(tx.amt)} ${tx.type}`;
    if (rule) { const n = await runRecurring(); if (n) msg += ` and ${n} past repeat${n > 1 ? 's' : ''}`; }
    const alert = beforeStates ? budgetAlert(tx, beforeStates) : '';
    toast(alert ? `${msg}. ${alert}` : msg, { undo: rule ? null : undo, ms: alert ? 7000 : undefined });
  } catch { /* commit already reported */ }
  finally { saving = false; const b2 = $('#f-save'); if (b2) { b2.disabled = false; b2.textContent = sheet?.st?.id ? 'Save changes' : 'Add ' + (sheet?.st?.type || ''); } }
}
function budgetStatesFor(tx) {
  const m = monthStart(tx.date); const out = {};
  for (const r of budgetRows(m)) out[r.b.id] = r.state;
  return out;
}
function budgetAlert(tx, before) {
  const m = monthStart(tx.date); const top = topCat(tx.cat)?.id;
  const rel = budgetRows(m).filter(r => r.b.cat == null || r.b.cat === tx.cat || r.b.cat === top);
  const rank = { ok: 0, warn: 1, over: 2 };
  const worse = rel.filter(r => rank[r.state] > rank[before[r.b.id] || 'ok']).sort((a, b) => rank[b.state] - rank[a.state]);
  if (!worse.length) return '';
  const r = worse[0]; const name = r.b.cat == null ? 'Your monthly budget' : `${S.cat.get(r.b.cat)?.name} budget`;
  return r.state === 'over' ? `⚠️ ${name} is over by ${money(-r.left)}` : `${name} is at ${Math.round(r.pct)}%`;
}
function txToForm(t, dup) {
  return { ...blankTx(t.type), id: dup ? null : t.id, dupOf: dup ? t.id : null, type: t.type, amt: minorToStr(t.amt), cat: t.cat || '', acct: S.acct.has(t.acct) ? t.acct : blankTx().acct, to: t.to || '', date: dup ? today() : t.date, payee: t.payee || '', note: t.note || '', catTouched: true };
}

/* ---------- other sheets ---------- */
function openBudget(id, catPreset) {
  const b = id ? S.budget.get(id) : null;
  const st = { id: id || null, cat: b ? (b.cat ?? '') : (id === 'b_all' ? '' : catPreset || ''), amt: b ? minorToStr(b.amt) : '', all: id === 'b_all' || (b && b.cat == null), err: '' };
  openSheet('budget', st, s => {
    const used = new Set([...S.budget.values()].map(x => x.cat).filter(Boolean));
    const opts = s.all ? '' : `<label class="field"><span>Category</span><select id="b-cat" ${b ? 'disabled' : ''}><option value="">Choose…</option>${catsOf('expense').flatMap(c => [c, ...catsOf('expense', c.id)]).map(c => `<option value="${esc(c.id)}"${s.cat === c.id ? ' selected' : ''}${used.has(c.id) && c.id !== s.cat ? ' disabled' : ''}>${esc((c.parent ? '   ' : '') + c.icon + ' ' + c.name)}${used.has(c.id) && c.id !== s.cat ? ' (has budget)' : ''}</option>`).join('')}</select></label>`;
    return {
      title: s.all ? 'Overall monthly budget' : b ? 'Edit budget' : 'New category budget',
      body: `${opts}<label class="field"><span>Monthly amount</span><input type="text" id="b-amt" inputmode="decimal" autocomplete="off" value="${esc(s.amt)}" placeholder="0" class="num ${s.err ? 'invalid' : ''}"></label>${s.err ? `<div class="err" role="alert">${esc(s.err)}</div>` : ''}
        <p class="small muted">${s.all ? 'Covers all expenses in a month. Transfers are not counted.' : 'Includes spending in its subcategories.'}</p>${b ? '<button type="button" class="btn danger block" data-act="b-del">Remove budget</button>' : ''}`,
      foot: '<button type="button" class="btn pri" data-act="b-save">Save budget</button>',
    };
  }, '#b-amt');
}
async function saveBudget() {
  const s = sheet.st; if (saving) return;
  s.amt = $('#b-amt').value; if ($('#b-cat')) s.cat = $('#b-cat').value;
  const p = parseAmount(s.amt);
  if (p.error) { s.err = p.error; return drawSheet(); }
  if (!s.all && !S.cat.has(s.cat)) { s.err = 'Choose a category'; return drawSheet(); }
  const id = s.all ? 'b_all' : 'b_' + s.cat;
  saving = true;
  try { const old = S.budget.get(id); await commit([{ col: 'budget', put: { ...(old || {}), id, cat: s.all ? null : s.cat, amt: p.value, sample: false, updated: nowIso() } }]); closeSheet(true); toast('Budget saved'); } catch { /* shown */ } finally { saving = false; }
}

function openAcct(id) {
  const a = id ? S.acct.get(id) : null;
  const st = { id, name: a?.name || '', kind: a?.kind || 'bank', opening: a ? minorToStr(Math.abs(a.opening || 0)) : '', owed: a ? (a.opening || 0) < 0 : false, archived: !!a?.archived, err: {} };
  openSheet('acct', st, s => ({
    title: a ? 'Edit account' : 'New account',
    body: `<label class="field"><span>Name</span><input type="text" id="a-name" maxlength="40" autocomplete="off" autocapitalize="words" value="${esc(s.name)}" placeholder="e.g. HDFC Savings" class="${s.err.name ? 'invalid' : ''}">${s.err.name ? `<div class="err" role="alert">${esc(s.err.name)}</div>` : ''}</label>
      <label class="field"><span>Type</span><select id="a-kind">${Object.entries(ACCT_KINDS).map(([k, [l, i]]) => `<option value="${k}"${s.kind === k ? ' selected' : ''}>${i} ${l}</option>`).join('')}</select></label>
      <label class="field"><span>Opening balance</span><input type="text" id="a-open" inputmode="decimal" autocomplete="off" value="${esc(s.opening)}" placeholder="0" class="num ${s.err.opening ? 'invalid' : ''}">${s.err.opening ? `<div class="err" role="alert">${esc(s.err.opening)}</div>` : ''}</label>
      <label class="toggle"><span>This is money owed (a debt, like a card bill)</span><input type="checkbox" id="a-owed" ${s.owed ? 'checked' : ''}></label>
      <p class="small muted">The balance you had before your first transaction here. The app adds and subtracts what you record. It does not connect to your bank.</p>
      ${a ? `<label class="toggle"><span>Archived (hidden from new transactions)</span><input type="checkbox" id="a-arch" ${s.archived ? 'checked' : ''}></label><button type="button" class="btn danger block" data-act="a-del" style="margin-top:8px">Delete account</button>` : ''}`,
    foot: '<button type="button" class="btn pri" data-act="a-save">Save account</button>',
  }), a ? null : '#a-name');
}
async function saveAcct() {
  const s = sheet.st; if (saving) return;
  s.name = $('#a-name').value.trim(); s.kind = $('#a-kind').value; s.opening = $('#a-open').value; s.owed = $('#a-owed').checked; s.archived = !!$('#a-arch')?.checked; s.err = {};
  if (!s.name) s.err.name = 'Enter a name';
  else if (accts(true).some(a => a.id !== s.id && a.name.toLowerCase() === s.name.toLowerCase())) s.err.name = 'You already have an account with this name';
  const p = s.opening.trim() ? parseAmount(s.opening, { allowZero: true }) : { value: 0 };
  if (p.error) s.err.opening = p.error;
  if (Object.keys(s.err).length) return drawSheet();
  if (s.archived && accts().filter(a => a.id !== s.id).length === 0) { s.err.name = 'Keep at least one active account'; return drawSheet(); }
  saving = true;
  try {
    const old = s.id ? S.acct.get(s.id) : null;
    await commit([{ col: 'acct', put: { ...(old || { created: nowIso(), order: accts(true).length }), id: s.id || newId(), name: s.name, kind: s.kind, icon: ACCT_KINDS[s.kind][1], opening: s.owed ? -p.value : p.value, archived: s.archived } }]);
    closeSheet(true); toast('Account saved');
  } catch { /* shown */ } finally { saving = false; }
}

function openCat(id) {
  const c = id ? S.cat.get(id) : null;
  const st = { id, name: c?.name || '', type: c?.type || ui.catType, icon: c?.icon || '📦', color: c?.color || COLORS[0], parent: c?.parent || '', archived: !!c?.archived, err: '' };
  openSheet('cat', st, s => {
    const hasKids = c && catsOf(s.type, c.id, true).length > 0;
    return {
      title: c ? 'Edit category' : 'New category',
      body: `${c ? '' : `<div class="seg" role="group" aria-label="Type" style="margin-bottom:14px">${[['expense', 'Expense'], ['income', 'Income']].map(([k, l]) => `<button type="button" data-act="c-type" data-v="${k}" aria-pressed="${s.type === k}">${l}</button>`).join('')}</div>`}
        <label class="field"><span>Name</span><input type="text" id="c-name" maxlength="30" autocomplete="off" autocapitalize="sentences" value="${esc(s.name)}" class="${s.err ? 'invalid' : ''}">${s.err ? `<div class="err" role="alert">${esc(s.err)}</div>` : ''}</label>
        <label class="field"><span>Subcategory of</span><select id="c-parent" ${hasKids ? 'disabled' : ''}><option value="">None (main category)</option>${catsOf(s.type).filter(x => x.id !== s.id).map(x => `<option value="${esc(x.id)}"${s.parent === x.id ? ' selected' : ''}>${esc(x.icon + ' ' + x.name)}</option>`).join('')}</select>${hasKids ? '<div class="small muted">It has subcategories, so it stays a main category.</div>' : ''}</label>
        <span class="lbl2">Icon</span><div class="emojis" role="group" aria-label="Icon">${EMOJIS.map(e => `<button type="button" data-act="c-icon" data-v="${e}" aria-pressed="${s.icon === e}" aria-label="${e}">${e}</button>`).join('')}</div>
        <span class="lbl2" style="margin-top:14px">Colour</span><div class="swatches" role="group" aria-label="Colour">${COLORS.map(k => `<button type="button" data-act="c-color" data-v="${k}" aria-pressed="${s.color === k}" style="background:${k}" aria-label="Colour ${k}"></button>`).join('')}</div>
        ${c ? `<label class="toggle" style="margin-top:12px"><span>Archived (hidden when adding)</span><input type="checkbox" id="c-arch" ${s.archived ? 'checked' : ''}></label><button type="button" class="btn danger block" data-act="c-del" style="margin-top:8px">Delete category</button>` : ''}`,
      foot: '<button type="button" class="btn pri" data-act="c-save">Save category</button>',
    };
  }, c ? null : '#c-name');
}
function syncCat() { const s = sheet.st; s.name = $('#c-name')?.value ?? s.name; if ($('#c-parent') && !$('#c-parent').disabled) s.parent = $('#c-parent').value; if ($('#c-arch')) s.archived = $('#c-arch').checked; }
async function saveCat() {
  if (saving) return; syncCat(); const s = sheet.st; s.name = s.name.trim();
  if (!s.name) { s.err = 'Enter a name'; return drawSheet(); }
  if ([...S.cat.values()].some(x => x.id !== s.id && x.type === s.type && (x.parent || '') === (s.parent || '') && x.name.toLowerCase() === s.name.toLowerCase())) { s.err = 'A category with this name already exists here'; return drawSheet(); }
  saving = true;
  try {
    const old = s.id ? S.cat.get(s.id) : null; const parent = s.parent || null;
    const order = old && (old.parent || null) === parent ? old.order : catsOf(s.type, parent, true).length;
    await commit([{ col: 'cat', put: { ...(old || {}), id: s.id || 'c' + newId(), name: s.name, type: s.type, icon: s.icon, color: s.color, parent, order, archived: s.archived } }]);
    closeSheet(true); toast('Category saved');
  } catch { /* shown */ } finally { saving = false; }
}

function openRec(id) {
  const r = S.rec.get(id); if (!r) return toast('That recurring rule no longer exists', { error: true });
  const st = { id, amt: minorToStr(r.tpl.amt), freq: r.freq, next: r.next, end: r.end || '', paused: !!r.paused, payee: r.tpl.payee || '', err: '' };
  openSheet('rec', st, s => ({
    title: 'Recurring transaction',
    body: `<div class="note" style="margin-bottom:14px"><b>${esc(r.tpl.payee || catLabel(r.tpl.cat))}</b><br>${esc(r.tpl.type === 'transfer' ? `${acctName(r.tpl.acct)} → ${acctName(r.tpl.to)}` : `${catLabel(r.tpl.cat)} · ${acctName(r.tpl.acct)}`)}<br>Started ${esc(fmtDate(r.start))}</div>
      <label class="field"><span>Amount each time</span><input type="text" id="r-amt" inputmode="decimal" autocomplete="off" value="${esc(s.amt)}" class="num"></label>
      <label class="field"><span>Paid to / from</span><input type="text" id="r-payee" maxlength="80" value="${esc(s.payee)}"></label>
      <div class="grid2"><label class="field"><span>How often</span><select id="r-freq">${Object.entries({ weekly: 'Every week', monthly: 'Every month', yearly: 'Every year', daily: 'Every day' }).map(([k, l]) => `<option value="${k}"${s.freq === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><label class="field"><span>Next date</span><input type="date" id="r-next" value="${esc(s.next)}"></label></div>
      <label class="field"><span>Ends (optional)</span><input type="date" id="r-end" value="${esc(s.end)}"></label>
      <label class="toggle"><span>Paused</span><input type="checkbox" id="r-paused" ${s.paused ? 'checked' : ''}></label>
      ${s.err ? `<div class="err" role="alert">${esc(s.err)}</div>` : ''}
      <p class="small muted">Changes apply to future copies. Transactions already added stay as they are.</p>
      <button type="button" class="btn danger block" data-act="r-del">Stop repeating (delete rule)</button>`,
    foot: '<button type="button" class="btn pri" data-act="r-save">Save</button>',
  }));
}
async function saveRec() {
  if (saving) return; const s = sheet.st; const r = S.rec.get(s.id); if (!r) return closeSheet(true);
  s.amt = $('#r-amt').value; s.payee = $('#r-payee').value.trim(); s.freq = $('#r-freq').value; s.next = $('#r-next').value; s.end = $('#r-end').value; s.paused = $('#r-paused').checked;
  const p = parseAmount(s.amt);
  if (p.error) { s.err = p.error; return drawSheet(); }
  if (!validYmd(s.next)) { s.err = 'Choose a valid next date'; return drawSheet(); }
  if (s.end && (!validYmd(s.end) || s.end < s.next)) { s.err = 'End date must be on or after the next date'; return drawSheet(); }
  saving = true;
  try {
    const day = s.next !== r.next || s.freq !== r.freq ? parseYmd(s.next).getDate() : r.day;
    await commit([{ col: 'rec', put: { ...r, tpl: { ...r.tpl, amt: p.value, payee: s.payee.slice(0, 80) }, freq: s.freq, next: s.next, end: s.end || null, paused: s.paused, day } }]);
    closeSheet(true); const n = await runRecurring(); toast(n ? `Saved. Added ${n} due transaction${n > 1 ? 's' : ''}.` : 'Saved');
  } catch { /* shown */ } finally { saving = false; }
}

function openFilters() {
  const st = { ...ui.f };
  openSheet('filter', st, f => ({
    title: 'Filter transactions',
    body: `<label class="field"><span>Type</span><select id="x-type"><option value="">All types</option><option value="expense"${f.type === 'expense' ? ' selected' : ''}>Expenses</option><option value="income"${f.type === 'income' ? ' selected' : ''}>Income</option><option value="transfer"${f.type === 'transfer' ? ' selected' : ''}>Transfers</option></select></label>
      <label class="field"><span>Category</span><select id="x-cat">${catOptions(f.cat)}</select></label>
      <label class="field"><span>Account</span><select id="x-acct">${acctOptions(f.acct, { any: true, archived: true })}</select></label>
      ${ENV.space === 'home' ? `<label class="field"><span>Added by</span><select id="x-by"><option value="">Anyone</option>${[...new Set([ENV.uid, ...members()])].filter(Boolean).map(id => `<option value="${esc(id)}"${f.by === id ? ' selected' : ''}>${esc(who(id))}</option>`).join('')}</select></label>` : ''}
      <div class="grid2"><label class="field"><span>Min amount</span><input type="text" id="x-min" inputmode="decimal" value="${esc(f.min)}" placeholder="Any"></label><label class="field"><span>Max amount</span><input type="text" id="x-max" inputmode="decimal" value="${esc(f.max)}" placeholder="Any"></label></div>
      <span class="lbl2">Custom dates</span><div class="grid2"><label class="field"><span>From</span><input type="date" id="x-from" value="${esc(f.from)}"></label><label class="field"><span>To</span><input type="date" id="x-to" value="${esc(f.to)}"></label></div>
      <p class="small muted">Setting dates here switches the range to Custom.</p>${f.err ? `<div class="err" role="alert">${esc(f.err)}</div>` : ''}`,
    foot: '<button type="button" class="btn" data-act="x-reset">Reset</button><button type="button" class="btn pri" data-act="x-apply">Show results</button>',
  }));
}
function applyFilters() {
  const f = sheet.st; const v = id => $('#' + id).value.trim();
  Object.assign(f, { type: v('x-type'), cat: v('x-cat'), acct: v('x-acct'), by: $('#x-by') ? v('x-by') : '', min: v('x-min'), max: v('x-max'), from: v('x-from'), to: v('x-to'), err: '' });
  for (const k of ['min', 'max']) if (f[k] && parseAmount(f[k], { allowZero: true }).error) { f.err = `Check the ${k === 'min' ? 'minimum' : 'maximum'} amount`; return drawSheet(); }
  if (f.from && f.to && f.from > f.to) { f.err = 'The From date is after the To date'; return drawSheet(); }
  if (f.from || f.to) f.period = 'custom'; else if (f.period === 'custom') f.period = 'all';
  delete f.err; ui.f = f; ui.limit = 150; closeSheet(true); go('#activity');
}

/* ---------- files: CSV, backup, restore ---------- */
async function saveFile(name, text, mime) {
  if (ENV.artifact) {
    const dl = ENV.downloads;
    if (dl) {
      try { await dl.save({ filename: name, data: text }); return true; }
      catch (e) {
        if (e?.code === 'declined') return false;
        if (e?.code === 'rate_limited') { toast('A save prompt is already open'); return false; }
      }
    }
    showCopy(name, text); return false;
  }
  const blob = new Blob([text], { type: mime });
  try {
    const file = new File([blob], name, { type: mime });
    if (isIOS() && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return true; }
  } catch (e) { if (e?.name === 'AbortError') return false; }
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000);
  return true;
}
function showCopy(name, text) {
  ask({ title: `Copy ${name}`, body: `<p>Saving files isn’t available here. Copy the contents and paste them into a note or file named <b>${esc(name)}</b>.</p><textarea readonly id="copyBox" style="width:100%;min-height:140px;font-size:12px">${esc(text.slice(0, 200000))}</textarea>`, actions: [{ key: 'copy', label: 'Copy to clipboard', cls: 'pri' }] })
    .then(async k => { if (k === 'copy') { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy failed. Select the text and copy it by hand.', { error: true }); } } });
}
const stamp = () => { const d = new Date(); return `${ymd(d)}_${pad(d.getHours())}${pad(d.getMinutes())}`; };
function backupJson() {
  const data = Object.fromEntries(COLS.map(c => [c, [...S[c].values()]]));
  return JSON.stringify({ app: 'pocket-ledger', schema: SCHEMA, version: VERSION, exportedAt: nowIso(), currency: cfg().currency, counts: Object.fromEntries(COLS.map(c => [c, S[c].size])), data }, null, 1);
}
async function doBackup() {
  const ok = await saveFile(`pocket-ledger${ENV.space === 'home' ? '-household' : ''}-backup_${stamp()}.json`, backupJson(), 'application/json');
  if (ok) { try { await setSettings({ lastBackup: nowIso() }); } catch { /* shown */ } toast('Backup ready. Keep the file somewhere safe, such as iCloud Drive.'); }
}
function csvCell(v, text) { let s = String(v ?? ''); if (text && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function doCsv() {
  const r = $('#csvRange')?.value || 'all';
  let list;
  if (r === 'filter') list = filtered();
  else { const [from, to] = periodRange(r === 'all' ? 'all' : r, {}); list = sortTx(txs().filter(t => inRange(t, from, to))); }
  if (!list.length) return toast('No transactions in that range', { error: true });
  const head = ['Date', 'Type', 'Amount', 'Signed amount', 'Currency', 'Category', 'Subcategory', 'Account', 'To account', 'Payee', 'Notes', 'Recurring', 'Sample', 'ID'];
  const rows = list.slice().reverse().map(t => {
    const c = S.cat.get(t.cat), top = topCat(t.cat);
    return [t.date, t.type, minorToStr(t.amt), minorToStr(t.type === 'expense' ? -t.amt : t.type === 'income' ? t.amt : 0), cfg().currency,
      csvCell(top?.name || '', true), csvCell(c?.parent ? c.name : '', true), csvCell(acctName(t.acct), true), csvCell(t.to ? acctName(t.to) : '', true), csvCell(t.payee, true), csvCell(t.note, true), t.recId ? 'yes' : '', t.sample ? 'yes' : '', t.id].join(',');
  });
  saveFile(`pocket-ledger_${r}_${stamp()}.csv`, '\ufeff' + [head.join(','), ...rows].join('\r\n'), 'text/csv').then(ok => ok && toast(`Exported ${list.length} transactions`));
}
const ID_RE = /^[\w\-.~:@+]{1,120}$/;
const VALID = {
  tx: o => ['expense', 'income', 'transfer'].includes(o.type) && Number.isSafeInteger(o.amt) && o.amt > 0 && validYmd(o.date),
  cat: o => typeof o.name === 'string' && o.name.length > 0 && ['expense', 'income'].includes(o.type),
  acct: o => typeof o.name === 'string' && o.name.length > 0 && Number.isSafeInteger(o.opening || 0),
  budget: o => Number.isSafeInteger(o.amt) && o.amt > 0,
  rec: o => o.tpl && typeof o.tpl === 'object' && Number.isSafeInteger(o.tpl.amt) && o.tpl.amt > 0 && o.freq in FREQ && validYmd(o.next),
  meta: o => true,
};
function parseBackup(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('This file isn’t valid JSON. Choose a Pocket Ledger backup (.json).'); }
  if (!j || j.app !== 'pocket-ledger' || typeof j.data !== 'object') throw new Error('This file isn’t a Pocket Ledger backup.');
  if (j.schema > SCHEMA) throw new Error('This backup comes from a newer version of the app. Update the app first.');
  const out = {}; let skipped = 0;
  for (const c of COLS) {
    const arr = Array.isArray(j.data[c]) ? j.data[c] : [];
    out[c] = arr.filter(o => { const ok = o && typeof o === 'object' && typeof o.id === 'string' && ID_RE.test(o.id) && VALID[c](o); if (!ok) skipped++; return ok; }).map(plain);
  }
  if (!out.meta.some(m => m.id === 'settings')) out.meta.push({ ...DEFAULT_SETTINGS, currency: CURRENCIES.includes(j.currency) ? j.currency : cfg().currency });
  return { data: out, skipped, exportedAt: j.exportedAt };
}
async function onRestoreFile(file) {
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) return toast('That file is too large to be a backup', { error: true });
  let parsed;
  try { parsed = parseBackup(await file.text()); } catch (e) { return ask({ title: 'Can’t restore this file', body: `<p>${esc(e.message)}</p>`, actions: [] }); }
  const d = parsed.data;
  const body = `<p><b>${esc(file.name)}</b>${parsed.exportedAt ? `<br>Made ${esc(fmtStamp(parsed.exportedAt))}` : ''}</p>
    <p>Contains ${d.tx.length} transactions, ${d.cat.length} categories, ${d.acct.length} accounts, ${d.budget.length} budgets and ${d.rec.length} recurring rules.${parsed.skipped ? ` ${parsed.skipped} damaged item(s) will be skipped.` : ''}</p>
    <p><b>Restoring replaces everything in the app now</b> (${S.tx.size} transactions). Download a backup of the current data first if you might need it.</p>`;
  for (;;) {
    const k = await ask({ title: 'Restore this backup?', body, actions: [{ key: 'save', label: 'Download current data first' }, { key: 'go', label: 'Replace with backup', cls: 'danger solid' }] });
    if (k === 'save') { await doBackup(); continue; }
    if (k !== 'go') return;
    break;
  }
  banner('Restoring… keep the app open.');
  try {
    await store.replaceAll(d, (n, t) => banner(`Restoring… ${n} of ${t}. Keep the app open.`));
    for (const c of COLS) { S[c].clear(); for (const o of d[c]) S[c].set(o.id, o); }
    banner(''); render(); await runRecurring();
    toast(`Restored ${d.tx.length} transactions`);
  } catch (e) {
    banner(store.mode === 'cloud' ? 'Restore stopped partway. Check your connection and restore the same file again.' : 'Restore failed. Nothing was changed.', true);
    toast(errMsg(e), { error: true });
  }
}

/* ---------- sample data ---------- */
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }
function pickCat(id, type) { if (S.cat.has(id)) return id; return catsOf(type)[0]?.id || null; }
function pickAcct(id) { if (S.acct.has(id) && !S.acct.get(id).archived) return id; return accts()[0]?.id || null; }
async function loadSample() {
  if (hasSample()) return toast('Sample data is already loaded');
  const r = rng(20261231), d0 = addMonths(monthStart(today()), -2), end = today(), sc = 10 ** fd(), ops = [];
  const cash = pickAcct('a_cash'), bank = pickAcct('a_bank'), card = pickAcct('a_card');
  if (!bank) return toast('Add an account first', { error: true });
  const amt = (lo, hi, step = 10) => Math.round((lo + r() * (hi - lo)) / step) * step * sc;
  const add = (date, type, cat, acct, a, payee, note = '', to = null) => { const c = type === 'transfer' ? null : pickCat(cat, type); if (type !== 'transfer' && !c) return; ops.push({ col: 'tx', put: { id: 's_' + newId(), type, amt: a, cat: c, acct: acct || bank, to, date, payee, note, created: nowIso(), sample: true } }); };
  for (let d = d0; d <= end; d = addDays(d, 1)) {
    const day = parseYmd(d).getDate(), wd = parseYmd(d).getDay();
    if (day === 1) add(d, 'income', 'c_salary', bank, 65000 * sc, 'Employer payroll', 'Monthly salary');
    if (day === 7) { add(d, 'expense', 'c_electricity', bank, amt(1400, 2300), 'Torrent Power'); add(d, 'expense', 'c_phone-and-internet', card, 599 * sc, 'Jio'); }
    if (day === 12) add(d, 'expense', 'c_subscriptions', card, 199 * sc, 'Netflix');
    if (day === 15) add(d, 'transfer', null, bank, amt(6000, 9000, 100), 'Credit card payment', '', card || cash);
    if (day === 20 && r() < 0.6) add(d, 'income', 'c_interest', bank, amt(300, 900), 'Savings interest');
    if (wd === 0 || wd === 3) add(d, 'expense', 'c_groceries', r() < 0.5 ? card : bank, amt(600, 2200), r() < 0.5 ? 'DMart' : 'Reliance Fresh');
    if (wd === 5 || wd === 6) if (r() < 0.6) add(d, 'expense', 'c_restaurants', card, amt(300, 1400), r() < 0.5 ? 'Swiggy' : 'Zomato');
    if (r() < 0.25) add(d, 'expense', 'c_snacks-and-coffee', cash, amt(60, 320), 'Tea stall');
    if (day % 9 === 3) add(d, 'expense', 'c_fuel', card, amt(500, 1500, 50), 'Petrol pump');
    if (r() < 0.12) add(d, 'expense', 'c_cab-and-auto', cash, amt(80, 450), 'Auto rickshaw');
    if (r() < 0.07) add(d, 'expense', 'c_shopping', card, amt(500, 3500, 50), 'Amazon');
    if (r() < 0.04) add(d, 'expense', 'c_health', cash, amt(150, 900), 'Pharmacy');
    if (r() < 0.03) add(d, 'expense', 'c_entertainment', card, amt(300, 900), 'Movie tickets');
  }
  const rentCat = pickCat('c_rent-and-housing', 'expense');
  if (rentCat) {
    const rule = { id: 'samplerent', tpl: { type: 'expense', amt: 15000 * sc, cat: rentCat, acct: bank, to: null, payee: 'Landlord', note: 'Monthly rent' }, freq: 'monthly', every: 1, day: 5, start: addDays(d0, 4), next: addDays(d0, 4), end: null, paused: false, created: nowIso(), sample: true };
    ops.push({ col: 'rec', put: rule });
  }
  for (const [cat, a] of [[null, 45000], ['c_food-and-dining', 12000], ['c_shopping', 4000], ['c_transport', 4000]]) {
    const id = cat ? 'b_' + cat : 'b_all';
    if (!S.budget.has(id) && (cat == null || S.cat.has(cat))) ops.push({ col: 'budget', put: { id, cat, amt: a * sc, sample: true } });
  }
  try { await commit(ops); await runRecurring(); toast(`Loaded ${ops.length} sample items. Remove them any time.`); } catch { /* shown */ }
}
async function removeSample() {
  const ops = []; for (const c of COLS) for (const o of S[c].values()) if (o.sample) ops.push({ col: c, del: o.id });
  if (!ops.length) return toast('No sample data to remove');
  if (!await confirmDanger('Remove sample data?', `<p>Deletes the ${ops.length} items marked “Sample”. Your own entries stay.</p>`, 'Remove sample data')) return;
  banner('Removing sample data…');
  try { await commit(ops, { progress: (n, t) => banner(`Removing sample data… ${n} of ${t}`) }); toast('Sample data removed'); } catch { /* shown */ } finally { banner(''); }
}
async function eraseAll() {
  const ok = await ask({ title: 'Erase all data?', body: `<p>This deletes ${S.tx.size} transactions and all accounts, budgets and recurring rules, and resets the categories. It can’t be undone.</p>`, actions: [{ key: 'ok', label: 'Erase everything', cls: 'danger solid' }], confirmText: 'DELETE' });
  if (ok !== 'ok') return;
  const d = defaultData();
  banner('Erasing…');
  try { await store.replaceAll(d, (n, t) => banner(`Erasing… ${n} of ${t}`)); for (const c of COLS) { S[c].clear(); for (const o of d[c]) S[c].set(o.id, o); } toast('All data erased'); go('#home'); }
  catch (e) { toast(errMsg(e), { error: true }); } finally { banner(''); }
}

/* ---------- actions ---------- */
const A = {
  add: () => openTx(blankTx()),
  'edit-tx': el => { const t = S.tx.get(el.dataset.id); if (t) openTx(txToForm(t), false); },
  month: el => { ui.month = addMonths(ui.month, +el.dataset.d); render(); },
  'see-month': () => { ui.f = { ...ui.f, q: '', type: '', cat: '', acct: '', min: '', max: '', period: 'custom', from: ui.month, to: monthEnd(ui.month) }; go('#activity'); },
  period: el => { const v = el.dataset.v; if (v === 'custom') return openFilters(); ui.f.period = v; ui.f.from = ui.f.to = ''; ui.limit = 150; render(); },
  'open-filters': openFilters,
  'clear-filters': () => { ui.f = { q: '', period: 'all', from: '', to: '', type: '', cat: '', acct: '', min: '', max: '' }; render(); },
  'more-tx': () => { ui.limit += 200; render(); },
  'rp-kind': el => { ui.rp.kind = el.dataset.v; ui.rp.off = 0; ui.sel = -1; render(); },
  'rp-shift': el => { ui.rp.off = Math.min(0, ui.rp.off + +el.dataset.d); ui.sel = -1; render(); },
  drill: el => { ui.f = { q: '', period: 'custom', from: el.dataset.from, to: el.dataset.to, type: el.dataset.type, cat: el.dataset.id === '_none' ? '' : el.dataset.id, acct: '', min: '', max: '' }; go('#activity'); },
  'budget-edit': el => openBudget(el.dataset.id),
  'budget-new': () => openBudget(null),
  'acct-open': el => { ui.acctId = el.dataset.id; go('#account'); },
  'acct-edit': el => openAcct(el.dataset.id),
  'acct-new': () => openAcct(null),
  'acct-filter': el => { ui.f = { q: '', period: 'all', from: '', to: '', type: '', cat: '', acct: el.dataset.id, min: '', max: '' }; go('#activity'); },
  'cat-type': el => { ui.catType = el.dataset.v; render(); },
  'cat-arch': () => { ui.showArchived = !ui.showArchived; render(); },
  'cat-new': () => openCat(null),
  'cat-edit': el => openCat(el.dataset.id),
  'cat-move': async el => {
    const c = S.cat.get(el.dataset.id); if (!c || saving) return;
    const sibs = catsOf(c.type, c.parent || null, ui.showArchived); const i = sibs.findIndex(x => x.id === c.id), j = i + +el.dataset.d;
    if (j < 0 || j >= sibs.length) return;
    [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
    const ops = sibs.map((x, k) => x.order === k ? null : { col: 'cat', put: { ...x, order: k } }).filter(Boolean);
    saving = true; try { await commit(ops); } catch { /* shown */ } finally { saving = false; }
  },
  'rec-edit': el => { const go2 = () => openRec(el.dataset.id); if (sheet) { closeSheet(true); setTimeout(go2, 0); } else go2(); },
  'rec-new': () => openTx({ ...blankTx(), repeat: true }),
  backup: doBackup,
  csv: doCsv,
  restore: () => { const i = $('#restoreFile'); if (i) { i.value = ''; i.click(); } else { go('#data'); } },
  'sample-load': loadSample,
  'sample-remove': removeSample,
  erase: eraseAll,
  'dismiss-tip': () => { lsSet('pl-tip', '1'); render(); },
  // sheet actions
  'close-sheet': () => closeSheet(),
  space: () => openSheet('space', {}, () => ({ title: 'Switch ledger', body: spaceChoices(ENV.space) + '<p class="small muted">Each ledger has its own entries, budgets and settings. <a href="#household">How sharing works</a></p>' })),
  'space-go': async el => { const v = el.dataset.v; if (sheet) closeSheet(true); if (v === ENV.space) return; await switchSpace(v); },
  'drill-by': el => { ui.f = { q: '', period: 'custom', from: el.dataset.from, to: el.dataset.to, type: 'expense', cat: '', acct: '', min: '', max: '', by: el.dataset.id }; go('#activity'); },
  'f-type': el => { syncTx(); const f = sheet.st; if (f.type !== el.dataset.v) { f.type = el.dataset.v; if (S.cat.get(f.cat)?.type !== f.type) f.cat = ''; f.errs = {}; } drawSheet(); },
  'f-cat': el => { syncTx(); const f = sheet.st; f.cat = el.dataset.id; f.catTouched = true; f.errs.cat = ''; sheet.dirty = true; drawSheet(); },
  'f-date': el => { syncTx(); sheet.st.date = addDays(today(), +el.dataset.v); drawSheet(); },
  'f-save': saveTx,
  'f-dup': () => { syncTx(); const t = S.tx.get(sheet.st.id); if (!t) return; closeSheet(true); openTx(txToForm(t, true)); toast('Copy ready with today’s date. Check it, then tap Add.'); },
  'f-del': async () => {
    const t = S.tx.get(sheet.st.id); if (!t) return closeSheet(true);
    if (!await confirmDanger('Delete this transaction?', `<p>${esc(money(t.amt))} · ${esc(t.payee || catLabel(t.cat))} · ${esc(fmtDate(t.date))}</p>${t.recId ? '<p>Other copies in its recurring series are not affected.</p>' : ''}`, 'Delete')) return;
    try { const undo = await commit([{ col: 'tx', del: t.id }]); closeSheet(true); toast('Transaction deleted', { undo }); } catch { /* shown */ }
  },
  'b-save': saveBudget,
  'b-del': async () => { const id = sheet.st.all ? 'b_all' : 'b_' + sheet.st.cat; try { const undo = await commit([{ col: 'budget', del: id }]); closeSheet(true); toast('Budget removed', { undo }); } catch { /* shown */ } },
  'a-save': saveAcct,
  'a-del': async () => {
    const id = sheet.st.id; const used = txs().some(t => t.acct === id || t.to === id) || [...S.rec.values()].some(r => r.tpl.acct === id || r.tpl.to === id);
    if (used) return ask({ title: 'Account is in use', body: '<p>Transactions or recurring rules use this account, so deleting it would break your history. Archive it instead to hide it.</p>', actions: [] });
    if (accts().filter(a => a.id !== id).length === 0) return ask({ title: 'Keep one account', body: '<p>You need at least one active account.</p>', actions: [] });
    if (!await confirmDanger('Delete this account?', '<p>It has no transactions.</p>', 'Delete')) return;
    try { const undo = await commit([{ col: 'acct', del: id }]); closeSheet(true); go('#accounts'); toast('Account deleted', { undo }); } catch { /* shown */ }
  },
  'c-type': el => { syncCat(); sheet.st.type = el.dataset.v; sheet.st.parent = ''; drawSheet(); },
  'c-icon': el => { syncCat(); sheet.st.icon = el.dataset.v; drawSheet(); },
  'c-color': el => { syncCat(); sheet.st.color = el.dataset.v; drawSheet(); },
  'c-save': saveCat,
  'c-del': async () => {
    const id = sheet.st.id;
    const used = txs().some(t => t.cat === id) || [...S.rec.values()].some(r => r.tpl.cat === id) || [...S.cat.values()].some(c => c.parent === id) || [...S.budget.values()].some(b => b.cat === id);
    if (used) return ask({ title: 'Category is in use', body: '<p>Transactions, budgets, recurring rules or subcategories use it. Archive it instead: it disappears from the picker but your history stays correct.</p>', actions: [] });
    if (!await confirmDanger('Delete this category?', '<p>Nothing uses it.</p>', 'Delete')) return;
    try { const undo = await commit([{ col: 'cat', del: id }]); closeSheet(true); toast('Category deleted', { undo }); } catch { /* shown */ }
  },
  'r-save': saveRec,
  'r-del': async () => {
    const r = S.rec.get(sheet.st.id); if (!r) return closeSheet(true);
    if (!await confirmDanger('Stop repeating?', '<p>No more copies will be added. Transactions already recorded stay.</p>', 'Stop repeating')) return;
    try { const undo = await commit([{ col: 'rec', del: r.id }]); closeSheet(true); toast('Recurring rule deleted', { undo }); } catch { /* shown */ }
  },
  'x-apply': applyFilters,
  'x-reset': () => { sheet.st = { ...sheet.st, by: '', type: '', cat: '', acct: '', min: '', max: '', from: '', to: '', period: 'all' }; drawSheet(); },
};
const busy = new WeakSet();
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]'); if (g) { go(g.dataset.go); return; }
  const bar = e.target.closest('#trend [data-i]'); if (bar) { const i = +bar.dataset.i, b = ui.chart?.[i]; if (b) { ui.sel = i; drawTrend(); $('#readout').textContent = `${b.label}: in ${money(b.inc)} · out ${money(b.exp)} · net ${money(b.inc - b.exp, { sign: true })}`; } return; }
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const fn = A[el.dataset.act]; if (!fn) return;
  e.preventDefault();
  if (busy.has(el)) return; busy.add(el);
  try { await fn(el); } finally { busy.delete(el); }
});
$('#addBtn').addEventListener('click', () => { if (ready) A.add(); });
$('#scrim').addEventListener('click', () => closeSheet());
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('#dialogWrap').hidden) { dlgResolve?.(null); $('#dialogWrap').hidden = true; dlgResolve = null; }
  else if (sheet) closeSheet();
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (!sheet) return;
  const map = { tx: saveTx, budget: saveBudget, acct: saveAcct, cat: saveCat, rec: saveRec, filter: applyFilters };
  map[sheet.kind]?.();
});
let qTimer = 0;
document.addEventListener('input', e => {
  const t = e.target;
  if (sheet && $('#sheet').contains(t)) { sheet.dirty = true; if (sheet.kind === 'tx') { syncTx(); ui.txDraft = sheet.st; } return; }
  if (t.id === 'q') { clearTimeout(qTimer); qTimer = setTimeout(() => { ui.f.q = t.value; ui.limit = 150; render(); }, 180); }
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'restoreFile') return onRestoreFile(t.files?.[0]);
  if (sheet && t.id === 'f-repeat') { syncTx(); drawSheet(); return; }
  if (sheet && t.id === 'f-payee') {
    syncTx(); const f = sheet.st; const k = f.payee.trim().toLowerCase();
    if (k && !f.catTouched && f.type !== 'transfer') { const last = sortTx(txs()).find(x => x.type === f.type && (x.payee || '').trim().toLowerCase() === k && S.cat.has(x.cat) && !S.cat.get(x.cat).archived); if (last) { f.cat = last.cat; if (S.acct.has(last.acct) && !S.acct.get(last.acct).archived) f.acct = last.acct; drawSheet(); } }
    return;
  }
  if (t.id === 'rpFrom' || t.id === 'rpTo') { if (validYmd(t.value)) { ui.rp[t.id === 'rpFrom' ? 'from' : 'to'] = t.value; ui.sel = -1; render(); } return; }
  try {
    if (t.id === 'prefCur') { await setSettings({ currency: t.value }); toast(`Currency set to ${t.value}`); }
    if (t.id === 'prefWeek') { await setSettings({ weekStart: +t.value }); toast('Saved'); }
    if (t.id === 'prefWarn') { await setSettings({ warnAt: +t.value }); toast('Saved'); }
  } catch { /* shown */ }
});
addEventListener('hashchange', () => { if (sheet) closeSheet(true); render(); scrollTo(0, 0); $('#view').focus({ preventScroll: true }); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ready) { runRecurring(); if (ui.month < monthStart(today()) && route() === 'home') { /* keep chosen month */ } render(); } });
addEventListener('offline', () => { if (store?.mode === 'cloud') banner('You’re offline. Changes may not save until you reconnect.', true); });
addEventListener('online', () => { if (store?.mode === 'cloud') banner(''); });

const topRO = new ResizeObserver(() => document.documentElement.style.setProperty('--top-h', $('#top').offsetHeight + 'px'));
topRO.observe($('#top'));

/* ---------- live-reload safety for the claude.ai viewer: keep an unsaved draft ---------- */
const hot = window.claude?.hot;
let pendingDraft = null;
try { hot?.snapshot?.(() => (ui.txDraft && sheet?.kind === 'tx' ? { draft: ui.txDraft } : {})); } catch { /* ignore */ }

/* ---------- boot ---------- */
const setBoot = m => { const b = $('#bootMsg'); if (b) b.textContent = m; };
async function migrate() {
  // ensure required defaults exist (e.g. after a restore of a partial backup)
  const ops = [];
  if (!S.cat.size) ops.push(...defaultCatOps());
  if (!S.acct.size) ops.push(...defaultAcctOps());
  if (!S.meta.has('settings')) ops.push({ col: 'meta', put: { ...DEFAULT_SETTINGS, created: nowIso() } });
  if (ops.length) await commit(ops);
}
const spaceBase = sp => sp === 'home' ? 'household/v1' : `data/users/${ENV.uid}/col`;
async function openSpace(sp, savePref = true) {
  ready = false; ENV.space = sp; ENV.readOnly = false; names.clear(); banner('');
  for (const c of COLS) S[c].clear();
  $('#view').innerHTML = `<div class="loading" id="boot"><div class="spin" aria-hidden="true"></div><p id="bootMsg">Loading your ${sp === 'home' ? 'household' : 'personal'} ledger…</p></div>`;
  if (sp === 'home') { try { if (await ENV.user.can('data.write') === false) ENV.readOnly = true; } catch { /* decided by writes */ } }
  const t = setTimeout(() => setBoot('Can’t reach your data yet. Check your connection; it will load as soon as it can.'), 10000);
  try { await CloudStore.init(ENV.db, spaceBase(sp), () => { scheduleRender(); resolveNames(); }); } finally { clearTimeout(t); }
  ready = true;
  if (!ENV.readOnly) await migrate().catch(() => { /* shown */ });
  else banner('View only: you can see the household ledger but not change it. Ask the owner for Editor access.', true);
  await runRecurring();
  if (savePref) ENV.db.doc(`data/users/${ENV.uid}/prefs`).set({ space: sp }).catch(() => { /* not critical */ });
  resolveNames(); render();
}
async function switchSpace(sp) {
  try { await openSpace(sp); scrollTo(0, 0); toast(`Switched to ${SPACES[sp].label}`); }
  catch (e) {
    $('#view').innerHTML = `<div class="empty"><b>Couldn’t open that ledger</b><p></p><button type="button" class="btn pri" data-act="space-go" data-v="${sp === 'home' ? 'home' : 'me'}">Try again</button> <button type="button" class="btn" onclick="location.reload()">Reload</button></div>`;
    $('#view p').textContent = e?.message || (e?.code ? `Storage error: ${e.code}` : 'Unknown error');
    ENV.space = sp === 'home' ? 'me' : 'home';
  }
}
async function boot() {
  try {
    if (ENV.artifact) {
      setBoot('Connecting to your private storage…');
      const slow = setTimeout(() => setBoot('Still connecting… this can take up to a minute on a slow connection.'), 10000);
      const [db, user, dl] = await Promise.all([claude.use('db'), claude.use('user'), claude.use('downloads')]);
      ENV.downloads = dl;
      const id = user ? await user.id() : null;
      clearTimeout(slow);
      if (db && id) {
        store = CloudStore; Object.assign(ENV, { db, user, uid: id });
        let sp = null;
        try { const snap = await db.doc(`data/users/${id}/prefs`).get(); if (snap.exists) sp = snap.data().space; } catch { /* default below */ }
        if (!SPACES[sp]) sp = (await user.isOwner().catch(() => true)) ? 'me' : 'home';
        await openSpace(sp, false);
      } else {
        store = DeviceStore; await DeviceStore.init();
        banner('Sign in to claude.ai to keep your data safely. Until then, entries stay only in this browser and may be lost.', true);
      }
    } else {
      store = DeviceStore; await DeviceStore.init();
      if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'))
        navigator.serviceWorker.register('sw.js').catch(() => { /* offline support unavailable */ });
    }
    if (store === DeviceStore) { ready = true; await migrate(); await runRecurring(); render(); }
    if (pendingDraft) openTx(pendingDraft, false);
  } catch (e) {
    $('#view').innerHTML = `<div class="empty"><b>Couldn’t open your ledger</b><p></p><button type="button" class="btn pri" onclick="location.reload()">Try again</button></div>`;
    $('#view p').textContent = e?.message || (e?.code ? `Storage error: ${e.code}` : 'Unknown error');
  }
}
if (hot?.ready) { try { hot.ready(d => { pendingDraft = d?.draft || null; if (pendingDraft) pendingDraft.errs = {}; boot(); }); } catch { boot(); } }
else boot();

// test hook (no effect on normal use)
window.__pl = { S, ui, ENV, who, parseAmount, minorToStr, nextDate, money, get store() { return store; }, runRecurring, parseBackup, backupJson };
})();
