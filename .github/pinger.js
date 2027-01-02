// Keeps the FX desk open in a headless browser in background mode (?bot=1), so it sends each ping even when nobody has the
// site open. Pings go to a Discord channel through the DISCORD_WEBHOOK repository secret (preferred), or to the ntfy app through
// NTFY_TOPIC if no webhook is set. Neither secret is ever printed.
// Runs for just under 6 hours (the job limit); the workflow starts the next run right after.
const puppeteer = require('puppeteer-core');

const topic = process.env.NTFY_TOPIC || '';
const hook = (process.env.DISCORD_WEBHOOK || '').trim();
const hookOk = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(hook);
const ntfyOk = !hookOk && /^[A-Za-z0-9_-]{8,64}$/.test(topic);
if (hook && !hookOk) console.log('DISCORD_WEBHOOK secret is not a Discord webhook URL (it should start with https://discord.com/api/webhooks/).');
if (!hookOk && !ntfyOk) {
  console.log('No ping target: add the DISCORD_WEBHOOK secret under Settings > Secrets and variables > Actions.');
  process.exit(0);
}
console.log('Pings go to', hookOk ? 'Discord' : 'ntfy');
const aplus = (process.env.PING_APLUS || 'true').trim().toLowerCase() !== 'false'; // A+ only unless the PING_APLUS variable is set to false
console.log('Setups pinged:', aplus ? 'only A+' : 'all');
const URL = 'https://joebaba123.github.io/fx-desk/?bot=1' + (aplus ? '&aplus=1' : '') + (ntfyOk ? '#ntfy=' + topic : '');
const END = Date.now() + 345 * 60000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// The last 100 events (pings and whether Discord took them, feed problems, page errors), published with the candles as
// status.json on the "data" branch, so anyone can check the bot without opening the Actions log. Never holds a secret.
const LOG = [], STARTED = new Date().toISOString();
function log(...a) { const s = new Date().toISOString().slice(0, 19) + 'Z ' + a.join(' '); console.log(s); LOG.push(s); if (LOG.length > 100) LOG.shift(); }

// One Discord message per ping: green for buys, red for sells, grey for heads-ups and news. Retries once if Discord rate-limits.
// With a card (entries and results), the message also carries a picture of the 5-minute candles with the entry, stop and TP
// lines (drawn by the site, screenshotted here) and the levels as embed fields.
async function discord(title, body, loud, card, png) {
  if (!hookOk) return;
  const t = String(title), color = /\bBUY\b|\bBuy\b|\bbuy\b/.test(t) ? 0x2ea05a : /\bSELL\b|\bSell\b|\bsell\b/.test(t) ? 0xd5463a : 0x8a8f98;
  const res = card && card.r != null ? (card.r > 0 ? 0x2ea05a : 0xd5463a) : color;
  const embed = { title: t.slice(0, 256), description: String(body).slice(0, 4000), color: res,
    url: 'https://joebaba123.github.io/fx-desk/' + (card && card.tag === 'Result' ? '#rewind' : ''), timestamp: new Date().toISOString(),
    footer: { text: card && card.tag === 'Result' ? 'Trade result' : loud ? 'Entry ping' : 'Heads-up' } };
  if (card && Array.isArray(card.fields)) embed.fields = card.fields.slice(0, 10).map(([n, v]) => ({ name: String(n).slice(0, 256), value: String(v).slice(0, 1024), inline: true }));
  if (png) embed.image = { url: 'attachment://chart.png' };
  const payload = { username: 'FX desk', embeds: [embed] };
  for (let i = 0; i < 2; i++) {
    try {
      let req;
      if (png) { const fd = new FormData(); fd.append('payload_json', JSON.stringify(payload)); fd.append('files[0]', new Blob([png], { type: 'image/png' }), 'chart.png'); req = { method: 'POST', body: fd }; }
      else req = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
      const r = await fetch(hook, req);
      if (r.status === 429) { const j = await r.json().catch(() => ({})); await sleep(Math.min(10000, ((j.retry_after || 1) * 1000) + 250)); continue; }
      log(r.ok ? 'Discord took' : 'Discord REFUSED (HTTP ' + r.status + ')', JSON.stringify(t));
      return;
    } catch (e) { log('Discord ping failed:', e.message, JSON.stringify(t)); await sleep(2000); }
  }
}

// Candles for pairs that have no free feed a browser can read (USD/JPY): every 5 minutes they are downloaded
// from Yahoo Finance and published to the repository's "data" branch (one commit, replaced each time), where the site
// reads them from raw.githubusercontent.com.
const { execSync } = require('child_process');
const fs = require('fs');
const DATA_PAIRS = { USDJPY: 'USDJPY=X', EURUSD: 'EURUSD=X', GBPUSD: 'GBPUSD=X' }; // EUR/GBP: older candles Kraken no longer has after a weekend
const IV = [['5m', '5d'], ['15m', '5d'], ['60m', '1mo'], ['1d', '2y']];
const DIR = '/tmp/fxdata';
// ---- Phone notifications (Web Push) for the installed FX Desk app, also when the app is closed (Android; iPhone/iPad 16.4+ from
// the home screen). The app saves its push address in the fx-desk-push Supabase project (insert only); the bot reads the list with
// a token derived from the VAPID_PRIVATE secret (bot_subs) and sends every ping to each phone at the same moment as Discord.
const VAPID_PUBLIC = 'BLeaFUbRFf6CpyDb40MCyvB4ILiOXqYrD-BCIvtA8grgpoWapmdGK-hdoJk-6eBw3Vd6jw7A7FpnfxQKfGamPqc';
const SB_URL = 'https://lixuaybnfloiqnfkqvcu.supabase.co', SB_KEY = 'sb_publishable_qhQjN9DGeWbHLlJTrt6yxQ_Q2aanjtz';
const VAPID_PRIVATE = (process.env.VAPID_PRIVATE || '').trim();
let webpush = null; try { webpush = require('web-push'); if (VAPID_PRIVATE) webpush.setVapidDetails('https://joebaba123.github.io/fx-desk/', VAPID_PUBLIC, VAPID_PRIVATE); else webpush = null; } catch (e) { webpush = null; }
const SUBS = new Map(); let subsFirst = true;
const subTok = () => require('crypto').createHash('sha256').update('fxdesk-read|' + VAPID_PRIVATE).digest('hex');
const sbRpc = async (fn, body) => { const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(fn + ' ' + r.status); const t = await r.text(); return t ? JSON.parse(t) : null; };
async function pollSubs() { if (!webpush) return; try { const rows = await sbRpc('bot_subs', { token: subTok() }), fresh = [];
    for (const x of rows || []) if (!SUBS.has(x.endpoint)) { const sub = { endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }; SUBS.set(x.endpoint, sub); if (!subsFirst && Date.now() - Date.parse(x.created_at) < 15 * 60000) fresh.push(sub); }
    if (subsFirst) log('phones with notifications:', SUBS.size); subsFirst = false;
    for (const sub of fresh) { log('new phone for notifications, total', SUBS.size); pushOne(sub, { title: 'FX Desk notifications are on ✅', body: 'Entries and trade results will arrive here, also when the app is closed.', tag: 'welcome' }); }
  } catch (e) { log('subs read failed:', e.message); } }
async function pushOne(sub, p) { try { await webpush.sendNotification(sub, JSON.stringify(p), { TTL: 900, urgency: 'high', topic: (p.tag || 'fx').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) }); }
  catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { SUBS.delete(sub.endpoint); try { await sbRpc('bot_del_sub', { token: subTok(), ep: sub.endpoint }); } catch (x) {} } else log('push failed:', e.statusCode || e.message); } }
function pushAll(title, body, loud) { if (!webpush || !SUBS.size) return; const p = { title: String(title).slice(0, 120), body: String(body).replace(/\s+/g, ' ').slice(0, 400), loud: !!loud, tag: 'p' + Date.now() };
  for (const sub of [...SUBS.values()]) pushOne(sub, p); }
const sh = c => execSync(c, { cwd: DIR, stdio: 'pipe' });
async function yahoo(sym, iv, range) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${iv}&range=${range}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const res = (await r.json()).chart.result[0], q = res.indicators.quote[0], out = { t: [], o: [], h: [], l: [], c: [] };
  res.timestamp.forEach((t, i) => { if (q.open[i] == null || q.high[i] == null || q.low[i] == null || q.close[i] == null) return;
    out.t.push(t); out.o.push(q.open[i]); out.h.push(q.high[i]); out.l.push(q.low[i]); out.c.push(q.close[i]); });
  return out;
}
// Candles for the background page (window.fxBars): 5-minute candles at most 15 s old, 15-minute built from them, 1-hour every
// 5 minutes (the newest hours rebuilt from the 5-minute ones) and daily every 30 minutes. One download at a time per pair.
const YSYM = { EURUSD: 'EURUSD=X', GBPUSD: 'GBPUSD=X', USDJPY: 'USDJPY=X' }, yc = {};
function aggY(A, sec) { const o = { t: [], o: [], h: [], l: [], c: [] };
  for (let i = 0; i < A.t.length; i++) { const t = Math.floor(A.t[i] / sec) * sec, n = o.t.length - 1;
    if (n >= 0 && o.t[n] === t) { o.h[n] = Math.max(o.h[n], A.h[i]); o.l[n] = Math.min(o.l[n], A.l[i]); o.c[n] = A.c[i]; }
    else { o.t.push(t); o.o.push(A.o[i]); o.h.push(A.h[i]); o.l.push(A.l[i]); o.c.push(A.c[i]); } }
  return o; }
async function barsFor(k) {
  const sym = YSYM[k]; if (!sym) throw new Error('no Yahoo symbol for ' + k);
  const c = yc[k] || (yc[k] = {});
  if (c.busy) return c.busy;
  c.busy = (async () => {
    const now = Date.now();
    try {
      if (!c.m5 || now - c.m5at > 15000) { c.m5 = await yahoo(sym, '5m', '5d'); c.m5at = now; }
      if (!c.h1 || now - c.h1at > 300000) { c.h1 = await yahoo(sym, '60m', '1mo'); c.h1at = now; }
      if (!c.d || now - c.dat > 1800000) { c.d = await yahoo(sym, '1d', '2y'); c.dat = now; }
    } catch (e) { log('Yahoo', k, 'failed:', e.message); if (!c.m5 || !c.h1 || !c.d) throw e; }
    const h5 = aggY(c.m5, 3600), first = h5.t.length ? h5.t[0] : Infinity, h1 = { t: [], o: [], h: [], l: [], c: [] };
    for (let i = 0; i < c.h1.t.length; i++) if (c.h1.t[i] < first) for (const f of ['t', 'o', 'h', 'l', 'c']) h1[f].push(c.h1[f][i]);
    for (const f of ['t', 'o', 'h', 'l', 'c']) h1[f].push(...h5[f]);
    return JSON.stringify({ at: Math.floor(Date.now() / 1000), '5m': c.m5, '15m': aggY(c.m5, 900), '60m': h1, '1d': c.d });
  })();
  try { return await c.busy; } finally { c.busy = null; }
}
let dataReady = false;
// OANDA archive: finished OANDA 5m/15m candles (TradingView's OANDA prices, polled by the site every 3 s) collected from the background
// page and kept for 21 days, so every visitor's chart can use OANDA's exact candles. The data branch is rewritten on each publish,
// so the archive is read back once at start.
const OAR = {}; let oarLoaded = false;
async function oaArchive() {
  if (!oarLoaded) { oarLoaded = true;
    try { const r = await fetch(`https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/data/oanda.json?t=${Date.now()}`);
      if (r.ok) { const j = await r.json(); for (const k in j) for (const m in j[k]) for (const b of j[k][m]) ((OAR[k] = OAR[k] || {})[m] = OAR[k][m] || {})[b[0]] = b; }
      log('OANDA archive loaded:', Object.keys(OAR).map(k => k + ' ' + Object.keys(OAR[k][5] || {}).length).join(', '));
    } catch (e) { log('OANDA archive load failed:', e.message); } }
  try { if (page) { const d = JSON.parse(await page.evaluate(() => window.fxOaDump ? window.fxOaDump() : '{}'));
      for (const k in d) for (const m in d[k]) for (const b of d[k][m]) ((OAR[k] = OAR[k] || {})[m] = OAR[k][m] || {})[b[0]] = b; } } catch (e) {}
  const cut = Date.now() / 1000 - 21 * 86400, out = {};
  for (const k in OAR) { out[k] = {}; for (const m in OAR[k]) { for (const t in OAR[k][m]) if (+t < cut) delete OAR[k][m][t];
      out[k][m] = Object.values(OAR[k][m]).sort((a, b) => a[0] - b[0]); } }
  return out;
}
// FXCM archive (Dec 29 2026): candles older than the OANDA archive came from Yahoo and were off by up to ~8 pips on GBP/USD.
// FXCM's free public 1-minute candles (one file per finished week) match TradingView's OANDA candles: 91-93% within 0.5 pip,
// median 0.15 pip (checked on Dec 20-26 2026). Built into 5m and 15m mid-price candles for the last 28 days -> fxcm.json.
// FXCM weeks start on Sunday; week 1 is the first Sunday on or after Jan 1 (week 51 of 2026 = Dec 20-26).
const zlib = require('zlib');
const FXW = {};
function fxcmWeeks() { const out = [], now = Date.now();
  for (let back = 0; back <= 5; back++) { const d = new Date(now - back * 7 * 86400000); const sun = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay());
    const y = new Date(sun).getUTCFullYear(), j1 = Date.UTC(y, 0, 1), first = j1 + ((7 - new Date(j1).getUTCDay()) % 7) * 86400000;
    if (sun < first) { const y0 = y - 1, j0 = Date.UTC(y0, 0, 1), f0 = j0 + ((7 - new Date(j0).getUTCDay()) % 7) * 86400000; out.push([y0, Math.round((sun - f0) / 604800000) + 1]); }
    else out.push([y, Math.round((sun - first) / 604800000) + 1]); }
  return out; }
async function fxcmArchive() { const cut = Date.now() / 1000 - 28 * 86400, res = {};
  for (const k of ['EURUSD', 'GBPUSD', 'USDJPY']) { const b5 = new Map();
    for (const [y, w] of fxcmWeeks()) { const id = `${k}/${y}/${w}`;
      if (!FXW[id]) { try { const r = await fetch(`https://candledata.fxcorporate.com/m1/${id}.csv.gz`); if (!r.ok) continue;
          const raw = zlib.gunzipSync(Buffer.from(await r.arrayBuffer())), txt = raw[0] === 0xff || raw[1] === 0 ? raw.toString('utf16le') : raw.toString('utf8'), rows = [];
          for (const ln of txt.split(/\r?\n/).slice(1)) { const c = ln.replace(/^\uFEFF/, '').split(','); if (c.length < 9) continue; const [mo, dd, yr] = c[0].slice(0, 10).split('/');
            const t = Date.UTC(+yr, +mo - 1, +dd, +c[0].slice(11, 13), +c[0].slice(14, 16)) / 1000; if (!isFinite(t)) continue;
            rows.push([t, (+c[1] + +c[5]) / 2, (+c[2] + +c[6]) / 2, (+c[3] + +c[7]) / 2, (+c[4] + +c[8]) / 2]); }
          if (rows.length) FXW[id] = rows; await sleep(300); } catch (e) { log('FXCM ' + id + ' failed:', e.message); } }
      for (const [t, o, h, l, c] of FXW[id] || []) { if (t < cut) continue; const s = Math.floor(t / 300) * 300, x = b5.get(s);
        if (!x) b5.set(s, [s, o, h, l, c]); else { x[2] = Math.max(x[2], h); x[3] = Math.min(x[3], l); x[4] = c; } } }
    const r5 = [...b5.values()].sort((a, b) => a[0] - b[0]), m15 = new Map();
    for (const [t, o, h, l, c] of r5) { const s = Math.floor(t / 900) * 900, x = m15.get(s); if (!x) m15.set(s, [s, o, h, l, c]); else { x[2] = Math.max(x[2], h); x[3] = Math.min(x[3], l); x[4] = c; } }
    const rd = a => a.map(([t, ...v]) => [t, ...v.map(p => +p.toFixed(k.includes('JPY') ? 4 : 6))]);
    res[k] = { 5: rd(r5), 15: rd([...m15.values()]) }; }
  return res; }
async function publishData() {
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GH_TOKEN;
  if (!repo || !token) return;
  try {
    if (!dataReady) {
      fs.mkdirSync(DIR, { recursive: true });
      sh('git init -q'); sh('git config user.name "fx-desk data"'); sh('git config user.email "actions@users.noreply.github.com"');
      sh(`git remote add origin https://x-access-token:${token}@github.com/${repo}.git`);
      dataReady = true;
    }
    for (const [k, sym] of Object.entries(DATA_PAIRS)) {
      const j = { at: Math.floor(Date.now() / 1000) };
      for (const [iv, range] of IV) { j[iv] = await yahoo(sym, iv, range); await sleep(500); }
      fs.writeFileSync(`${DIR}/${k}.json`, JSON.stringify(j));
    }
    // Pinged trades: from the page, or (first publish of a run, before the page is open) carried over from the last published list.
    try { let sig = null; try { if (page) sig = await page.evaluate(() => window.fxPinged ? window.fxPinged() : null); } catch (e) {}
      if (sig == null) { const r = await fetch(`https://raw.githubusercontent.com/${repo}/data/signals.json?t=${Date.now()}`); if (r.ok) sig = await r.text(); }
      if (sig != null) { fs.writeFileSync(`${DIR}/signals.json`, sig); await publishLedger(sig); } } catch (e) { log('signals write failed:', e.message); }
    try { fs.writeFileSync(`${DIR}/oanda.json`, JSON.stringify(await oaArchive())); } catch (e) { log('OANDA archive write failed:', e.message); }
    try { fs.writeFileSync(`${DIR}/fxcm.json`, JSON.stringify(await fxcmArchive())); } catch (e) { log("FXCM archive write failed:", e.message); }
    let state = null; try { state = page ? JSON.parse(await page.evaluate(() => window.fxBotState ? window.fxBotState() : '[]')) : null; } catch (e) {}
    fs.writeFileSync(`${DIR}/status.json`, JSON.stringify({ at: new Date().toISOString(), runStarted: STARTED, aplusOnly: aplus, target: hookOk ? 'discord' : 'ntfy', pairs: state, log: LOG }, null, 1));
    sh('git checkout -q --orphan next'); sh('git add -A'); sh('git commit -q -m "candles"');
    try { sh('git branch -D data'); } catch (e) {}
    sh('git branch -m data'); sh('git push -q -f origin data');
  } catch (e) { console.log('data publish failed:', String(e.message).replace(/x-access-token:[^@]*@/g, '')); }
}

// Permanent paper record of the A+ (Jan 2027). The data branch is force-pushed on every publish, so the record lives on its own
// branch, "ledger", in aplus_ledger.csv. Rows are only ever appended (one per event: PING, FILL, RESULT, CANCEL), never edited or
// removed, and the branch is never force-pushed: a rejected push is retried on top of the latest ledger. Only A+ pings tagged with a
// rule version (rv) are recorded, so the count starts when version 1 went live.
const LDIR = '/tmp/fxledger', LFILE = 'aplus_ledger.csv';
const LHEAD = 'logged_at,event,strategy,id,rule_version,ping_time,pair,direction,entry,stop,target,gap,swept_level,session,fill_time,exit_time,exit_price,gross_pips,cost_pips,result_R,status';
const lsh = c => execSync(c, { cwd: LDIR, stdio: 'pipe' }).toString();
let ledgerReady = false;
let ledgerLock = Promise.resolve();
function publishLedger(sigText) { return (ledgerLock = ledgerLock.then(() => publishLedger_(sigText), () => publishLedger_(sigText))); }
async function publishLedger_(sigText) {
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GH_TOKEN;
  if (!repo || !token) return;
  let sig = []; try { sig = JSON.parse(sigText || '[]'); } catch (e) {}
  const trades = (Array.isArray(sig) ? sig : []).filter(x => x && x.sbf && x.rv);
  // Morning sell (EUR/USD 02:00-08:00 New York): every trade is logged from the candles, pinged or not (its pings are off since Jan 2027):
  // an ENTRY row once the 02:00 candle exists, a RESULT row once the trade has ended.
  let em = []; try { em = page ? JSON.parse(await page.evaluate(() => window.fxEmLedger ? window.fxEmLedger() : '[]')) : []; } catch (e) {}
  if (!trades.length && !em.length) return;
  try {
    if (!ledgerReady) { fs.mkdirSync(LDIR, { recursive: true }); lsh('git init -q'); lsh('git config user.name "fx-desk ledger"'); lsh('git config user.email "actions@users.noreply.github.com"');
      lsh(`git remote add origin https://x-access-token:${token}@github.com/${repo}.git`); ledgerReady = true; }
    for (let attempt = 0; attempt < 3; attempt++) {
      let exists = true; try { lsh('git fetch -q origin ledger'); lsh('git checkout -q -B ledger FETCH_HEAD'); } catch (e) { exists = false; }
      if (!exists) { try { lsh('git checkout -q --orphan ledger'); } catch (e) {} try { lsh('git rm -rq --cached .'); } catch (e) {} fs.writeFileSync(`${LDIR}/${LFILE}`, LHEAD + '\n'); }
      const have = new Set(fs.readFileSync(`${LDIR}/${LFILE}`, 'utf8').trim().split('\n').slice(1).map(l => { const c = l.split(','); return c[3] + '|' + c[1]; }));
      const iso = t => t ? new Date(+t).toISOString() : '', num = v => v == null || !isFinite(+v) ? '' : String(+(+v).toFixed(6)), clean = v => String(v == null ? '' : v).replace(/[,\n\r]/g, ' ');
      const rows = [];
      for (const x of trades) {
        const row = ev => [new Date().toISOString(), ev, 'A+', clean(x.id), x.rv, iso(+x.t + 900000), x.k, x.d > 0 ? 'buy' : 'sell', num(x.e), num(x.st0 != null ? x.st0 : x.st), num(x.tps && x.tps[0]), clean(x.gap), clean(x.lv), clean(x.sess),
          ev === 'PING' ? '' : iso(x.tf), ev === 'RESULT' ? iso(x.te) : '', '', '', '', ev === 'RESULT' ? num(x.r) : '', clean(x.status)].join(',');
        const evs = ['PING']; if (x.tf || ['open', 'tp', 'sl', 'time'].includes(x.status)) evs.push('FILL');
        if (['tp', 'sl', 'time'].includes(x.status) && x.r != null) evs.push('RESULT'); if (x.status === 'cancelled') evs.push('CANCEL');
        for (const ev of evs) if (!have.has(x.id + '|' + ev)) rows.push(row(ev));
      }
      for (const x of em) {
        const row = ev => [new Date().toISOString(), ev, x.strategy, clean(x.id), x.rv, '', x.k, 'sell', num(x.e), num(x.st), '', '', '', '02:00 New York',
          clean(x.key) + ' 02:00 New York', ev === 'RESULT' ? 'by 08:00 New York' : '', ev === 'RESULT' ? num(x.exit) : '', ev === 'RESULT' ? num(x.gross) : '', ev === 'RESULT' ? num(x.cost) : '', ev === 'RESULT' ? num(x.r) : '', clean(x.status)].join(',');
        if (!have.has(x.id + '|ENTRY')) { rows.push(row('ENTRY')); have.add(x.id + '|ENTRY'); }
        if (x.done && x.r != null && !have.has(x.id + '|RESULT')) rows.push(row('RESULT'));
      }
      if (!rows.length) return;
      fs.appendFileSync(`${LDIR}/${LFILE}`, rows.join('\n') + '\n');
      lsh(`git add ${LFILE}`); lsh(`git commit -q -m "A+ paper record: ${rows.length} row(s)"`);
      try { lsh('git push -q origin ledger'); log('ledger: appended', rows.length, 'row(s)'); return; }
      catch (e) { log('ledger push rejected, retrying on top of the latest ledger'); await sleep(3000); }
    }
  } catch (e) { log('ledger failed:', String(e.message).replace(/x-access-token:[^@]*@/g, '')); }
}

// Morning sell broker check (Jan 2 2027). At 02:00 and 08:00 New York on weekdays the bot asks a DEMO account for the real EUR/USD bid and
// ask and appends them to morning_sell_quotes.csv on the ledger branch. All costs in pips, positive = it cost the trade money:
//   half_spread = (ask - bid) / 2 at the broker
//   slippage    = how much worse the broker's own mid price was than the site's price the paper trade uses (02:00: sell, so lower is
//                 worse; 08:00: buy back, so higher is worse)
//   commission  = the round-turn commission in pips (repo variable BROKER_COMMISSION_PIPS, default 0), put on the 08:00 row
//   trade_total_cost = (site mid - bid at 02:00) + (ask at 08:00 - site mid) + commission, on the 08:00 row when both quotes exist.
// The backtest assumed about 0.7 pip a trade (FXCM's ~0.2-pip spread + 0.5 pip). Rule from the user: after 60 trades, if the average
// total cost is above 0.9 pip the rule is retired. Off until the secrets BROKER_TOKEN and BROKER_ACCOUNT (OANDA practice) are set.
// Quotes only, no orders are placed. Rows are only ever appended.
const QFILE = 'morning_sell_quotes.csv', QHEAD = 'captured_at,date_ny,slot_ny,source,bid,ask,site_mid,half_spread_pips,slippage_pips,commission_pips,trade_total_cost_pips';
const qDone = new Set(); let qWarned = false, qBusy = false;
async function quoteTick() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return;
  const sec = (+p.hour % 24) * 3600 + +p.minute * 60 + +p.second, day = `${p.year}-${p.month}-${p.day}`;
  // 02:00:00-02:02:00 = the entry; 07:59:30-08:01:00 = the exit (the close of the last candle before 08:00)
  const slot = sec >= 7200 && sec < 7320 ? '02:00' : sec >= 28770 && sec < 28860 ? '08:00' : null;
  // A slot counts as done only once its row is saved (or already in the file); until then it is retried every 5 s inside the window.
  if (!slot || qDone.has(day + slot) || qBusy) return;
  const token = process.env.BROKER_TOKEN, acct = process.env.BROKER_ACCOUNT;
  if (!token || !acct) { if (!qWarned) { qWarned = true; log('broker quotes: off (no BROKER_TOKEN / BROKER_ACCOUNT demo account set)'); } return; }
  qBusy = true; try {
  let bid = null, ask = null, mid = null;
  try { const r = await fetch(`https://api-fxpractice.oanda.com/v3/accounts/${encodeURIComponent(acct)}/pricing?instruments=EUR_USD`, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json(), q = j.prices && j.prices[0]; bid = q && q.bids && +q.bids[0].price; ask = q && q.asks && +q.asks[0].price; } catch (e) { log('broker quote failed:', e.message); }
  if (!(bid > 0 && ask > 0)) return; // no quote: try again in 5 s
  try { mid = page ? await page.evaluate(() => window.fxMid ? window.fxMid('EURUSD') : null) : null; } catch (e) {}
  const PIP = 0.0001, ok = v => v != null && isFinite(v) && v > 0, f = v => ok(v) ? String(+v.toFixed(6)) : '', g = v => v == null || !isFinite(v) ? '' : (Math.round(v * 100) / 100 || 0).toFixed(2);
  const comm = +(process.env.BROKER_COMMISSION_PIPS || 0) || 0, half = ok(bid) && ok(ask) ? (ask - bid) / 2 / PIP : null;
  const slip = ok(bid) && ok(ask) && ok(mid) ? (slot === '02:00' ? mid - (bid + ask) / 2 : (bid + ask) / 2 - mid) / PIP : null;
  const rowsFn = text => {
    const lines = text.trim().split('\n').slice(1).map(l => l.split(','));
    if (lines.some(c => c[1] === day && c[2] === slot)) { qDone.add(day + slot); return []; } // already saved (e.g. by an earlier run)
    let total = null;
    if (slot === '08:00') { const r2 = text.trim().split('\n').slice(1).map(l => l.split(',')).find(c => c[1] === day && c[2] === '02:00');
      if (r2 && ok(+r2[4]) && ok(+r2[6]) && ok(ask) && ok(mid)) total = (+r2[6] - +r2[4]) / PIP + (ask - mid) / PIP + comm; }
    return [[new Date().toISOString(), day, slot, 'OANDA practice', f(bid), f(ask), f(mid), g(half), g(slip), slot === '08:00' ? g(comm) : '', g(total)].join(',')];
  };
  const saved = await (ledgerLock = ledgerLock.then(() => appendLedgerFile(QFILE, QHEAD, rowsFn), () => appendLedgerFile(QFILE, QHEAD, rowsFn)));
  if (saved) qDone.add(day + slot);
  } finally { qBusy = false; }
}
async function appendLedgerFile(file, head, rowsFn) {
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GH_TOKEN; if (!repo || !token) return;
  try {
    if (!ledgerReady) { fs.mkdirSync(LDIR, { recursive: true }); lsh('git init -q'); lsh('git config user.name "fx-desk ledger"'); lsh('git config user.email "actions@users.noreply.github.com"');
      lsh(`git remote add origin https://x-access-token:${token}@github.com/${repo}.git`); ledgerReady = true; }
    for (let attempt = 0; attempt < 3; attempt++) {
      let exists = true; try { lsh('git fetch -q origin ledger'); lsh('git checkout -q -B ledger FETCH_HEAD'); } catch (e) { exists = false; }
      if (!exists) { try { lsh('git checkout -q --orphan ledger'); } catch (e) {} try { lsh('git rm -rq --cached .'); } catch (e) {} }
      if (!exists && !fs.existsSync(`${LDIR}/${LFILE}`)) fs.writeFileSync(`${LDIR}/${LFILE}`, LHEAD + '\n');
      if (!fs.existsSync(`${LDIR}/${file}`)) fs.writeFileSync(`${LDIR}/${file}`, head + '\n');
      const rows = rowsFn(fs.readFileSync(`${LDIR}/${file}`, 'utf8')); if (!rows.length) return false;
      fs.appendFileSync(`${LDIR}/${file}`, rows.join('\n') + '\n');
      lsh(`git add ${LFILE} ${file}`); lsh(`git commit -q -m "morning sell broker quote"`);
      try { lsh('git push -q origin HEAD:ledger'); log('ledger: broker quote saved'); return true; } catch (e) { log('ledger push rejected, retrying'); await sleep(3000); }
    }
  } catch (e) { log('ledger quote write failed:', String(e.message).replace(/x-access-token:[^@]*@/g, '')); }
  return false;
}

let page = null, openedAt = 0;
(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  openedAt = 0;
  const open = async () => {
    if (page) { try { await page.close(); } catch (e) {} }
    page = await browser.newPage();
    page.on('pageerror', e => log('page error:', e.message));
    page.on('console', m => { const s = m.text(); if (s.startsWith('[bot] ')) log(s.slice(6)); });
    await page.exposeFunction('fxBars', k => barsFor(k));
    // The site calls window.fxPing(title, body, loud) for every ping; it is sent to Discord from here, so the webhook never reaches the page.
    await page.exposeFunction('fxPing', async (title, body, loud, cardJson) => {
      pushAll(title, body, loud);
      let card = null, png = null;
      try { card = cardJson ? JSON.parse(cardJson) : null; } catch (e) {}
      if (card) {
        try {
          await page.evaluate(c => window.drawPingCard && window.drawPingCard(c), cardJson);
          const el = await page.$('#pingCard');
          if (el) png = Buffer.from(await el.screenshot({ type: 'png' }));
          await page.evaluate(() => { const e = document.getElementById('pingCard'); if (e) e.remove(); });
        } catch (e) { console.log('card picture failed:', e.message); }
      }
      log('ping:', JSON.stringify(String(title)));
      await discord(title, body, loud, card, png);
    });
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // Pinged trades survive restarts: the last published list is handed back to the page, which keeps following open trades.
    try { const r = await fetch(`https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/data/signals.json?t=${Date.now()}`);
      if (r.ok) { const j = await r.text(); await page.waitForFunction(() => !!window.fxPingedLoad, { timeout: 60000 }); await page.evaluate((x) => window.fxPingedLoad(x), j); log('pinged trades restored'); }
    } catch (e) { log('pinged trades restore failed:', e.message); }
    openedAt = Date.now();
    log('site opened in background mode');
  };
  await publishData();
  await open();
  // new phones for notifications: checked every 20 s, so the welcome notification arrives quickly
  pollSubs(); setInterval(pollSubs, 20000);
  setInterval(() => { quoteTick().catch(e => log('quote tick:', e.message)); }, 5000);
  // Test message: a card for the latest finished trade on the site (or plain text if none is loaded yet), so the picture can be checked.
  if (hookOk && process.env.PING_TEST === 'true') {
    let cj = '';
    for (let i = 0; i < 12 && !cj; i++) {
      await sleep(10000);
      try { cj = await page.evaluate(() => window.fxLastCard ? window.fxLastCard() : ''); } catch (e) {}
    }
    await page.evaluate((c) => window.fxPing('FX desk: test ping', 'Discord pings are connected. Entries (buy in green, sell in red) and trade results arrive here with a chart like this one' + (c ? ' (the latest finished trade).' : '.'), false, c), cj || '');
  }
  let lastPub = Math.floor(Date.now() / 300000);
  while (Date.now() < END) {
    await sleep(60000);
    // publish ~40 s after each 5-minute candle closes
    const slot = Math.floor((Date.now() - 40000) / 300000);
    if (slot > lastPub) { lastPub = slot; await publishData(); }
    let ok = false;
    try { ok = await page.evaluate(() => !!document.getElementById('vBody') && !document.getElementById('vBody').innerText.startsWith('Loading')); } catch (e) {}
    // Reload every 2 hours to pick up site updates, or straight away if the page has died.
    if (!ok && Date.now() - openedAt > 5 * 60000 || Date.now() - openedAt > 120 * 60000) {
      try { await open(); } catch (e) { log('reopen failed:', e.message); }
    } else if (new Date().getMinutes() % 30 === 0) {
      let st = ''; try { st = await page.evaluate(() => window.fxBotState ? window.fxBotState() : ''); } catch (e) {}
      log(ok ? 'alive' : 'still loading', st);
    }
  }
  await browser.close();
})().catch(e => { console.log('pinger stopped:', e.message); process.exit(1); });
