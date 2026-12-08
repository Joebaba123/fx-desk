// Keeps the FX desk open in a headless browser in background mode (?bot=1), so it sends each ping to the ntfy app
// even when nobody has the site open. The topic comes from the NTFY_TOPIC repository secret and is never printed.
// Runs for just under 6 hours (the job limit); the workflow starts the next run right after.
const puppeteer = require('puppeteer-core');

const topic = process.env.NTFY_TOPIC || '';
if (!/^[A-Za-z0-9_-]{8,64}$/.test(topic)) {
  console.log('NTFY_TOPIC secret is missing or invalid: add it under Settings > Secrets and variables > Actions.');
  process.exit(0);
}
const URL = 'https://joebaba123.github.io/fx-desk/?bot=1#ntfy=' + topic;
const END = Date.now() + 345 * 60000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    openedAt = Date.now();
    console.log(new Date().toISOString(), 'site opened in background mode');
  };
  await open();
  while (Date.now() < END) {
    await sleep(60000);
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
