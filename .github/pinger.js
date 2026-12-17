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
      if (!r.ok) console.log('Discord refused the ping: HTTP', r.status);
      return;
    } catch (e) { console.log('Discord ping failed:', e.message); await sleep(2000); }
  }
}

// Candles for pairs that have no free feed a browser can read (USD/JPY): every 5 minutes they are downloaded
// from Yahoo Finance and published to the repository's "data" branch (one commit, replaced each time), where the site
// reads them from raw.githubusercontent.com.
const { execSync } = require('child_process');
const fs = require('fs');
const DATA_PAIRS = { USDJPY: 'USDJPY=X' };
const IV = [['5m', '5d'], ['15m', '5d'], ['60m', '1mo'], ['1d', '2y']];
const DIR = '/tmp/fxdata';
const sh = c => execSync(c, { cwd: DIR, stdio: 'pipe' });
async function yahoo(sym, iv, range) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${iv}&range=${range}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const res = (await r.json()).chart.result[0], q = res.indicators.quote[0], out = { t: [], o: [], h: [], l: [], c: [] };
  res.timestamp.forEach((t, i) => { if (q.open[i] == null || q.high[i] == null || q.low[i] == null || q.close[i] == null) return;
    out.t.push(t); out.o.push(q.open[i]); out.h.push(q.high[i]); out.l.push(q.low[i]); out.c.push(q.close[i]); });
  return out;
}
let dataReady = false;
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
    sh('git checkout -q --orphan next'); sh('git add -A'); sh('git commit -q -m "candles"');
    try { sh('git branch -D data'); } catch (e) {}
    sh('git branch -m data'); sh('git push -q -f origin data');
  } catch (e) { console.log('data publish failed:', String(e.message).replace(/x-access-token:[^@]*@/g, '')); }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  let page = null, openedAt = 0;
  const open = async () => {
    if (page) { try { await page.close(); } catch (e) {} }
    page = await browser.newPage();
    page.on('pageerror', e => console.log('page error:', e.message));
    // The site calls window.fxPing(title, body, loud) for every ping; it is sent to Discord from here, so the webhook never reaches the page.
    await page.exposeFunction('fxPing', async (title, body, loud, cardJson) => {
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
      await discord(title, body, loud, card, png);
    });
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    openedAt = Date.now();
    console.log(new Date().toISOString(), 'site opened in background mode');
  };
  await publishData();
  await open();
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
      try { await open(); } catch (e) { console.log('reopen failed:', e.message); }
    } else if (new Date().getMinutes() % 30 === 0) {
      console.log(new Date().toISOString(), ok ? 'alive' : 'still loading');
    }
  }
  await browser.close();
})().catch(e => { console.log('pinger stopped:', e.message); process.exit(1); });
