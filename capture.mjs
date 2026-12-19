// Takes a preview picture of every world connected to Citygate, so lists and gates can show where they lead.
// Worlds do nothing for it: a headless browser opens the arrival page, waits for it to draw and keeps one frame.
//
//   node capture.mjs --out site [--api https://citygate.dev] [--max 40] [--world <id>] [--force]
//
// site/index.json maps each world id to {v, at, url, source}. Pictures are site/w/<id>.webp, 800x450.
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import sharp from 'sharp';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1] : fallback;
};
const out = option('out', 'site');
const api = option('api', 'https://citygate.dev').replace(/\/+$/, '');
const max = Number(option('max', '40'));
const only = option('world', '');
const force = args.includes('--force');
const STALE = 7 * 24 * 3600 * 1000;
const WIDTH = 800;
const HEIGHT = 450;
const SETTLE = Number(option('settle', '12000'));

async function allWorlds() {
  const worlds = [];
  let cursor = null;
  do {
    const params = new URLSearchParams({limit: '100'});
    if (cursor) params.set('cursor', cursor);
    const response = await fetch(`${api}/api/worlds?${params}`);
    if (!response.ok) throw new Error(`directory answered ${response.status}`);
    const page = await response.json();
    worlds.push(...page.worlds);
    cursor = page.next;
  } while (cursor);
  return worlds;
}

// A frame that is one flat color is a loading screen or a page that failed to draw.
async function looksBlank(buffer) {
  const {channels} = await sharp(buffer).stats();
  return channels.slice(0, 3).every(channel => channel.stdev < 4);
}

async function shrink(buffer) {
  return sharp(buffer).resize(WIDTH, HEIGHT, {fit: 'cover', position: 'attention'}).webp({quality: 74}).toBuffer();
}

async function ogImage(page, base) {
  const href = await page.evaluate(() => document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')?.content || '').catch(() => '');
  if (!href) return null;
  const url = new URL(href, base);
  if (url.protocol !== 'https:') return null;
  const response = await fetch(url, {redirect: 'follow', signal: AbortSignal.timeout(15000)});
  const type = response.headers.get('content-type') || '';
  if (!response.ok || !type.startsWith('image/')) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length > 8 * 1024 * 1024 ? null : bytes;
}

let agent = '';
async function capture(browser, world) {
  if (!agent) {
    const probe = await browser.newPage();
    agent = `${(await probe.evaluate(() => navigator.userAgent)).replace('HeadlessChrome', 'Chrome')} CitygatePreview/1 (+${api}/docs/)`;
    await probe.close();
  }
  const context = await browser.newContext({viewport: {width: 1280, height: 720}, deviceScaleFactor: 1, userAgent: agent});
  const page = await context.newPage();
  try {
    await page.goto(world.url, {waitUntil: 'load', timeout: 45000});
    await page.waitForTimeout(SETTLE);
    const shot = await page.screenshot({type: 'png', timeout: 90000, animations: 'disabled', caret: 'hide'});
    if (!(await looksBlank(shot))) return {picture: await shrink(shot), source: 'capture'};
    const og = await ogImage(page, world.url).catch(() => null);
    if (og) return {picture: await shrink(og), source: 'og:image'};
    return {error: 'the page showed one flat color'};
  } catch (error) {
    const og = await ogImage(page, world.url).catch(() => null);
    if (og) return {picture: await shrink(og), source: 'og:image'};
    return {error: error.message.split('\n')[0]};
  } finally {
    await context.close();
  }
}

const manifestPath = join(out, 'index.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8').catch(() => '{"worlds":{}}'));
manifest.worlds ||= {};
await mkdir(join(out, 'w'), {recursive: true});

const worlds = await allWorlds();
const listed = new Set(worlds.map(world => world.id));
for (const id of Object.keys(manifest.worlds)) {
  if (listed.has(id)) continue;
  delete manifest.worlds[id];
  await rm(join(out, 'w', `${id}.webp`), {force: true});
  console.log(`removed ${id}`);
}

const now = Date.now();
const due = worlds
  .filter(world => (only ? world.id === only : true))
  .filter(world => {
    const known = manifest.worlds[world.id];
    return force || only || !known || known.url !== world.url || now - Date.parse(known.at) > STALE;
  })
  .sort((a, b) => Number(Boolean(manifest.worlds[a.id])) - Number(Boolean(manifest.worlds[b.id])))
  .slice(0, max);

const browser = await chromium.launch({
  channel: process.env.PREVIEW_CHANNEL || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
});
let failures = 0;
for (const world of due) {
  const started = Date.now();
  const result = await capture(browser, world);
  if (result.picture) {
    await writeFile(join(out, 'w', `${world.id}.webp`), result.picture);
    manifest.worlds[world.id] = {v: now.toString(36), at: new Date(now).toISOString(), url: world.url, source: result.source};
    console.log(`${world.id}: ${result.source}, ${Math.round(result.picture.length / 1024)} KB, ${Math.round((Date.now() - started) / 1000)} s`);
  } else {
    failures++;
    console.log(`${world.id}: kept the old picture (${result.error})`);
  }
}
await browser.close();

manifest.updated = new Date(now).toISOString();
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 1)}\n`);
await writeFile(join(out, '.nojekyll'), '');
console.log(`${due.length} due, ${due.length - failures} captured, ${Object.keys(manifest.worlds).length} in the manifest`);
