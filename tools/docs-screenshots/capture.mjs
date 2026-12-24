// SPDX-License-Identifier: AGPL-3.0-or-later
// Captures the screenshots of the user tutorials (tactical report, video, Matchup). See README.md.
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, go, BASE } from './lib.mjs';
const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const LOC = process.argv[2] ?? 'it';
const ONLY = process.argv[3] ?? 'all';
const OUT = `${process.env.OUT_DIR ?? REPO + '/tmp/docs-screenshots'}/${LOC}`; mkdirSync(OUT, { recursive: true });
const parse = (loc) => { const m = new Map(); const files = [`${loc}.ts`, ...readdirSync(`${REPO}/src/i18n/locales`).filter((f) => f.endsWith(`-${loc}.ts`))]; for (const line of files.flatMap((f) => readFileSync(`${REPO}/src/i18n/locales/${f}`, 'utf8').split('\n'))) { const r = line.match(/^\s*([A-Za-z0-9_]+):\s*(['"])(.*)\2,?\s*$/); if (r) m.set(r[1], r[3].replace(/\\'/g, "'").replace(/\\"/g, '"')); } return m; };
const IT = parse('it'), CUR = parse(LOC);
const tr = (text) => { for (const [k, v] of IT) if (v === text) { const out = CUR.get(k); if (out) return out; } console.log('NO KEY FOR', text); return text; };
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { console.log('FAIL', name, String(e).split('\n')[0]); } };
const { ctx, page } = await open(LOC + '-web', { width: 1280, height: 860 });
page.setDefaultTimeout(10000);
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
const shot = (name, target = page, opts = {}) => target.screenshot({ path: `${OUT}/${name}.png`, ...opts });
const btn = (text) => page.getByRole('button', { name: tr(text), exact: true });
await go(page, '/');
await page.evaluate((l) => localStorage.setItem('openvolleyscout.locale', l), LOC);
await page.reload(); await page.waitForTimeout(1200);
await go(page, '/load-data');
const later = btn('Ricordamelo domani'); if (await later.count()) { await later.first().click(); await page.waitForTimeout(400); }

// ---- sample matches: the web app preloads the demo (Melodic Spikers -
// Hollywood Blockers); Stuttgart - Schwerin is imported here, and its preview
// is the "import your own matches" picture.
await page.waitForTimeout(3000);
await go(page, '/load-data');
for (let i = 0; i < 10 && !(await page.locator('tbody tr', { hasText: 'Melodic Spikers' }).count()); i += 1) {
  await page.waitForTimeout(1000); await go(page, '/load-data');
}
if (['all', 'video'].includes(ONLY) && !(await page.locator('tbody tr', { hasText: 'Stuttgart' }).count())) {
  await page.getByRole('tab', { name: tr('Importa gara'), exact: true }).or(btn('Importa gara')).first().click(); await page.waitForTimeout(600);
  await page.locator('input[type=file]').first().setInputFiles(`${REPO}/stuttgart-schwrein.dvw`);
  await page.waitForTimeout(2500);
  await step('import-preview', () => shot('import-preview', page, { fullPage: true }));
  await btn('Conferma import').click({ timeout: 20000 });
  await page.waitForTimeout(5000);
}

/** Dims the page and rings the given elements in orange, like the hand-made "where to click" pictures. */
const ring = (target, selectors) => target.evaluate((sels) => {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.id = 'docs-ring'; svg.setAttribute('style', 'position:fixed;inset:0;width:100vw;height:100vh;z-index:99999;pointer-events:none');
  const mask = document.createElementNS(NS, 'mask'); mask.id = 'docs-ring-mask';
  const full = document.createElementNS(NS, 'rect'); full.setAttribute('width', '100%'); full.setAttribute('height', '100%'); full.setAttribute('fill', 'white'); mask.appendChild(full);
  const rings = [];
  for (const sel of sels) {
    const el = document.querySelector(sel); if (!el) continue;
    const r = el.getBoundingClientRect();
    for (const [fill, group] of [['black', mask], [null, rings]]) {
      const rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('x', r.x - 5); rect.setAttribute('y', r.y - 5); rect.setAttribute('width', r.width + 10); rect.setAttribute('height', r.height + 10); rect.setAttribute('rx', 14);
      if (fill) { rect.setAttribute('fill', fill); mask.appendChild(rect); } else { rect.setAttribute('fill', 'none'); rect.setAttribute('stroke', '#ec7a1c'); rect.setAttribute('stroke-width', 4); group.push(rect); }
    }
  }
  const shade = document.createElementNS(NS, 'rect'); shade.setAttribute('width', '100%'); shade.setAttribute('height', '100%'); shade.setAttribute('fill', 'rgba(30,30,50,0.32)'); shade.setAttribute('mask', 'url(#docs-ring-mask)');
  svg.append(mask, shade, ...rings); document.body.appendChild(svg);
}, selectors);
const unring = (target = page) => target.evaluate(() => document.getElementById('docs-ring')?.remove());
/** Deletes every report of the list (the in-app confirmation is answered with its last button). */
const deleteAllReports = async () => {
  while (await page.locator('tbody tr').count() > 0) {
    await page.locator('tbody tr').first().getByRole('button', { name: tr('Elimina') }).click(); await page.waitForTimeout(600);
    await page.locator('.confirm-dialog__actions button').last().click(); await page.waitForTimeout(1200);
  }
};
/** Opens Match preparation with the team to study chosen (the matches of its latest competition are ticked). */
/** Chooses an option of a searchable select (combobox) or of a plain select. */
const pick = async (loc, label) => {
  if ((await loc.evaluate((el) => el.tagName)) === 'SELECT') { await loc.selectOption({ label }); return; }
  await loc.click(); await loc.fill(label); await page.waitForTimeout(300);
  await page.getByRole('option', { name: label, exact: true }).first().click();
};
const studyOf = async (team, tab) => {
  await go(page, '/tactical-study');
  await page.evaluate(() => localStorage.removeItem('ovs.tacticalStudy.v1')); await page.reload(); await page.waitForTimeout(2500);
  await pick(page.locator('#tactical-study-team'), team); await page.waitForTimeout(1500);
  if (tab === 'select') return;
  await page.locator('.tactical-study__selection button.btn-primary').click(); await page.waitForTimeout(1500);
  if (tab) { await page.getByRole('tab', { name: tr(tab), exact: true }).click(); await page.waitForTimeout(1500); }
};

if (ONLY === 'all' || ONLY === 'report') {
  page.on('dialog', (d) => d.accept());
  await studyOf('Melodic Spikers', 'Report tattici');
  await deleteAllReports();
  let editorUrl = null;
  await step('tr-01-list', () => shot('tr-01-list'));
  await btn('Crea report tattico').click(); await page.waitForTimeout(3500);
  await step('tr-02-setup', () => shot('tr-02-setup', page, { fullPage: true }));
  await btn('Crea bozza').click(); await page.waitForTimeout(6000);
  editorUrl = page.url();
  console.log('EDITOR', editorUrl);
  await page.evaluate(() => window.scrollTo(0, 0));
  await step('tr-03-editor', () => shot('tr-03-editor'));
  const sheets = [['Dove battere', 'tr-04-serve-targets'], ['Direzioni di attacco', 'tr-05-block-defence'], ['Distribuzione in alzata', 'tr-06-setter'], ['Come battono', 'tr-07-how-they-serve']];
  for (const [name, file] of sheets) {
    await step(file, async () => {
      await page.locator('main button').filter({ hasText: tr(name) }).first().click();
      await page.waitForTimeout(1800);
      await page.evaluate(() => window.scrollTo(0, 395)); await page.waitForTimeout(500);
      await shot(file);
    });
  }
  await step('tr-08-drawing', async () => {
    await page.locator('main button').filter({ hasText: tr('Dove battere') }).first().click(); await page.waitForTimeout(1500);
    await page.getByRole('button', { name: tr('Modifica disegno SVG') }).first().click(); await page.waitForTimeout(2500);
    await shot('tr-08-drawing');
    await page.getByRole('button', { name: tr('Chiudi editor disegno') }).first().click(); await page.waitForTimeout(800);
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await step('tr-09-preview', async () => {
    await page.locator('main').getByText(tr('Anteprima'), { exact: true }).first().click(); await page.waitForTimeout(600);
    await page.getByRole('button', { name: 'Booklet', exact: true }).first().click(); await page.waitForTimeout(5000);
    const imgs = page.locator('img.tactical-preview');
    console.log('PREVIEW pages', await imgs.count());
    for (const i of [0, 1, 2, 3]) { await imgs.nth(i).scrollIntoViewIfNeeded(); await imgs.nth(i).screenshot({ path: `${OUT}/tr-09-preview-${i + 1}.png` }); }
  });
  if (ONLY !== 'all') { await ctx.close(); process.exit(0); }
}

if (ONLY === 'all' || ONLY === 'share') {
  await studyOf('Melodic Spikers', 'Report tattici');
  await page.locator('tbody tr').filter({ hasNotText: tr('Solo Matchup') }).first().getByRole('button', { name: tr('Modifica report') }).click(); await page.waitForTimeout(3000);
  await step('tr-10-share', async () => {
    await page.locator('main').getByText(tr('Link del report'), { exact: true }).first().click(); await page.waitForTimeout(600);
    await btn('Crea link web').first().click(); await page.waitForTimeout(4000);
    await shot('tr-10-share');
    console.log('SHARE', (await page.locator('main').first().innerText()).replace(/\n+/g, ' | ').slice(0, 900));
    const links = await page.locator('input, textarea, a').evaluateAll((els) => els.map((e) => e.value || e.href || '').filter((v) => v.includes('tactical-report/')));
    console.log('LINKS', links.length, (links[0] || '').slice(0, 120));
    if (links[0]) { const p2 = await ctx.newPage(); await p2.goto(links[0].replace(/^https?:\/\/[^#]+/, BASE)); await p2.waitForTimeout(3500); await p2.screenshot({ path: `${OUT}/tr-11-shared-page.png` }); await p2.close(); }
  });
  if (ONLY !== 'all') { await ctx.close(); process.exit(0); }
}
if (ONLY === 'all' || ONLY === 'matchup') {
  // Matchup tutorial: the sample match, Melodic Spikers (studied) against Hollywood Blockers (our team).
  page.on('dialog', (d) => d.accept());
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/matchup/i.test(k)) localStorage.removeItem(k); });
  await studyOf('Melodic Spikers', 'Report tattici');
  await deleteAllReports();
  await studyOf('Melodic Spikers', 'select');
  await step('mu-01-study', async () => { await ring(page, ['#tactical-study-team', '.tactical-study__selection button.btn-primary']); await shot('mu-01-study'); await unring(); });
  await page.locator('.tactical-study__selection button.btn-primary').click(); await page.waitForTimeout(1500);
  await page.getByRole('tab', { name: tr('Matchup'), exact: true }).click(); await page.waitForTimeout(4000);
  const own = page.locator('#report-matchup-own-team');
  if (!(await own.isVisible())) { await page.getByText(tr('Squadre e partite')).first().click(); await page.waitForTimeout(600); }
  await step('mu-02-own-team', async () => { await ring(page, ['#report-matchup-own-team']); await shot('mu-02-own-team'); await unring(); });
  await pick(own, 'Hollywood Blockers'); await page.waitForTimeout(3500);
  const stage = page.locator('.matchup__stage > *');
  /** A picture of the window with the element near the top; `rings` highlights parts of it. */
  const view = (name, target, rings = [], top = 110) => step(name, async () => {
    await target.evaluate((el, y) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - y), top); await page.waitForTimeout(600);
    if (rings.length) await ring(page, rings);
    await shot(name); await unring();
  });
  await view('mu-03-hexagons', stage.nth(0));
  // The wheel with the indicator under it (success over a set) and the court beside it with its own indicator: a taller window holds both.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await view('mu-05-phase', stage.nth(0), [], 70);
  await page.setViewportSize({ width: 1280, height: 860 });
  await view('mu-06-why', stage.nth(2), ['.matchup__stage > :nth-child(3)'], 90);
  await view('mu-07-lineup', stage.nth(3), ['.matchup__stage > :nth-child(4)'], 90);
  await step('mu-04-turn', async () => {
    const wheel = stage.nth(0);
    await wheel.locator('select').first().selectOption({ index: 2 });
    await wheel.getByRole('button', { name: tr('Ricezione'), exact: true }).click(); await page.waitForTimeout(1200);
    await view('mu-04-turn', wheel, ['.matchup__stage > :nth-child(1) select']);
    await wheel.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 110));
    const sw = await wheel.getByRole('button', { name: tr('Ricezione'), exact: true }).boundingBox();
    console.log('POINTER mu-04 (switch, % of the window)', Math.round(((sw.x + sw.width / 2) / 1280) * 100), Math.round(((sw.y + sw.height / 2) / 860) * 100));
  });
  await step('mu-11-criteria', async () => {
    const sec = page.locator('details[data-section="criteria"]');
    if (!(await sec.evaluate((e) => e.open))) await sec.locator('summary').click();
    for (const id of ['server', 'receive']) { const c = sec.locator(`[data-criterion="${id}"]`); if (!(await c.isChecked())) await c.check(); }
    // My server is picked from the efficiency list (not the first one), so the suggestion and the wheel follow it.
    const mine = sec.locator('[data-criterion-params="server"] select').first();
    if (await mine.count()) await mine.selectOption({ index: 1 });
    await page.waitForTimeout(800);
    // Taller window for this one, so that the choice and the suggestion sentence below it are both in the picture.
    await page.setViewportSize({ width: 1280, height: 1350 });
    await view('mu-11-criteria', sec.locator('.matchup-criteria__group').first(), [], 110);
    await page.setViewportSize({ width: 1280, height: 860 });
  });
  await view('mu-10-credit', page.locator('.matchup__header'), ['[data-matchup-credit]'], 120);
  await step('mu-09-analysis', async () => {
    await go(page, '/load-data');
    await page.locator('button', { hasText: tr('Statistiche gara') }).first().click(); await page.waitForTimeout(2500);
    await page.getByText(tr('Matchup'), { exact: true }).first().click(); await page.waitForTimeout(4000);
    await page.getByRole('button', { name: 'Hollywood Blockers', exact: true }).first().click(); await page.waitForTimeout(2500);
    await page.evaluate(() => window.scrollTo(0, 560)); await page.waitForTimeout(600);
    await shot('mu-09-analysis');
  });
  if (ONLY !== 'all') { await ctx.close(); process.exit(0); }
}
if (ONLY === 'all' || ONLY === 'video') {
  const main = page.locator('main.app-page-screen');
  await go(page, '/load-data');
  await page.reload(); await page.waitForTimeout(2000);
  await page.getByRole('tab', { name: tr('Gare'), exact: true }).or(btn('Gare')).first().click(); await page.waitForTimeout(800);
  await page.locator('tbody tr', { hasText: 'Stuttgart' }).getByRole('button', { name: tr('Statistiche gara') }).first().click(); await page.waitForTimeout(2500);
  await page.getByRole('tab', { name: tr('Analisi video') }).click(); await page.waitForTimeout(2500);
  // The sample match brings its video: taken off here, to show how one is added.
  const off = btn('Rimuovi video'); if (await off.count()) { await off.first().click(); await page.waitForTimeout(800); const sure = page.locator('.confirm-dialog__actions button'); if (await sure.count()) await sure.last().click(); await page.waitForTimeout(1500); }
  const url = page.getByPlaceholder(tr('Link YouTube, Dropbox, OneDrive o Google Drive'));
  if (await url.count()) {
    await step('vs-01-source', () => shot('vs-01-source'));
    await url.fill('https://www.youtube.com/watch?v=E4WOxZ5a6u4');
    await btn('Carica video').click();
  }
  await page.waitForTimeout(9000);
  /** Scrolls the element just under the player, which stays at the top of the window. */
  const underPlayer = async (target) => { await target.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 525)); await page.waitForTimeout(600); };
  const ok = main.getByRole('button', { name: tr('Ho capito') });
  if (await ok.count()) { await step('vs-02-youtube-notice', async () => { await underPlayer(ok.locator('xpath=ancestor::*[.//ol][1]')); await shot('vs-02-youtube-notice'); await ok.click(); }); }
  await page.evaluate(() => window.scrollTo(0, 380)); await page.waitForTimeout(800);
  await step('vs-03-loaded', () => shot('vs-03-loaded'));
  // start clean: remove points left by earlier runs
  const cal = main.locator('.video-analysis__calibration');
  for (let i = 0; i < 12; i += 1) { const x = cal.locator('.video-analysis__sync-table-actions-col button'); if (!(await x.count())) break; await x.first().click(); await page.waitForTimeout(500); }
  await step('vs-04-calibration', async () => {
    const h = main.locator('.video-analysis__calibration'); await underPlayer(h);
    await shot('vs-04-calibration');
    console.log('CAL', (await h.innerText()).replace(/\n+/g, ' | ').slice(0, 700));
  });
  const rows = main.locator('.video-events__row');
  const tapOnServe = async (code) => {
    // Play the serve (starts 3 s earlier), then tap when it is hit.
    await rows.filter({ hasText: code }).first().click();
    await page.waitForTimeout(3600);
    await main.locator('.video-analysis__rapid-tap').click(); await page.waitForTimeout(900);
  };
  await step('vs-05-rapid', async () => {
    await rows.first().click(); await page.waitForTimeout(2500);
    await btn('Sincronizzazione rapida').click(); await page.waitForTimeout(1500);
    const r = main.locator('.video-analysis__rapid'); await underPlayer(r);
    await shot('vs-05-rapid');
    for (const code of ['*17SM-', 'a06SM-', 'a06SM!']) await tapOnServe(code).catch((e) => console.log('TAP', code, String(e).split('\n').slice(0, 12).join(' | ')));
    await page.waitForTimeout(500);
    await shot('vs-05b-rapid-after');
    await r.getByRole('button', { name: tr('Fatto'), exact: true }).click(); await page.waitForTimeout(1200);
  });
  await step('vs-06-sync-points', async () => {
    await underPlayer(cal.locator('table').first().locator('xpath=ancestor::div[2]'));
    await shot('vs-06-sync-points');
    console.log('CAL2', (await cal.innerText()).replace(/\n+/g, ' | ').slice(-420));
  });
  await step('vs-07-filters', async () => {
    const f = main.locator('.video-analysis__filters');
    await f.getByRole('button', { name: 'SSC Palmberg Schwerin', exact: true }).first().click(); await page.waitForTimeout(400);
    await f.getByRole('button', { name: tr('Attacco'), exact: true }).first().click(); await page.waitForTimeout(600);
    await f.getByRole('button', { name: '#', exact: true }).first().click();
    await page.waitForTimeout(800);
    await f.scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -80)); await page.waitForTimeout(600);
    await shot('vs-07-filters');
    console.log('COUNT', (await main.innerText()).match(/(Azioni|Actions): \d+/)?.[0]);
  });
  await step('vs-08-share', async () => {
    const y = main.locator('.video-analysis__youtube-playlist');
    await y.getByRole('button', { name: tr('Condividi link'), exact: true }).click(); await page.waitForTimeout(3000);
    await page.setViewportSize({ width: 1280, height: 1100 });
    await y.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80)); await page.waitForTimeout(600);
    await shot('vs-08-share'); await page.setViewportSize({ width: 1280, height: 860 });
    await y.screenshot({ path: `${OUT}/vs-08b-share-panel.png` });
    const link = await y.locator('textarea[readonly], input[readonly]').first().inputValue();
    console.log('PLAYLIST LINK', link.length, link.slice(0, 80));
    const m = link.match(/https?:\/\/\S+/);
    if (m) {
      const p2 = await ctx.newPage(); await p2.setViewportSize({ width: 1280, height: 860 });
      await p2.goto(m[0].replace(/^https?:\/\/[^#]+/, BASE)); await p2.waitForTimeout(7000);
      await p2.getByRole('button', { name: tr('Successiva'), exact: true }).last().click().catch((e) => console.log('next fail', String(e).split('\n')[0])); await p2.waitForTimeout(4000);
      const play = p2.getByRole('button', { name: tr('Riproduci'), exact: true }); if (await play.count()) await play.first().click();
      await p2.waitForTimeout(9000); console.log('PLAYER', (await p2.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 260));
      await p2.screenshot({ path: `${OUT}/vs-09-player.png` });
      await p2.setViewportSize({ width: 390, height: 800 }); await p2.waitForTimeout(2500);
      await p2.screenshot({ path: `${OUT}/vs-10-player-phone.png` });
      await p2.close();
    }
  });
  await ctx.close(); process.exit(0);
}
await ctx.close();