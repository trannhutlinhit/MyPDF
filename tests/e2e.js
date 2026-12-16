/* Kiểm thử tự động toàn bộ ứng dụng bằng trình duyệt thật.
 * Yêu cầu: Node.js 18+ và Playwright (npm i -D playwright && npx playwright install chromium).
 * Chạy: node tests/e2e.js            (qua máy chủ HTTP tạm)
 *       node tests/e2e.js --file     (mở trực tiếp index.html qua file://)
 */
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const os = require('os');
const ROOT = path.resolve(__dirname, '..');
const { PDFDocument, StandardFonts, rgb, degrees } = require(path.join(ROOT, 'vendor/pdf-lib/pdf-lib.min.js'));
const fs = require('fs');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'mypdf-test-'));
const results = [];
const check = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

async function pagesOf(buf) { const d = await PDFDocument.load(buf); return d; }

async function makeSamples() {
  process.chdir(T);
  for (const [name, n, land] of [['A', 5, false], ['B', 3, true]]) {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= n; i++) {
      const p = d.addPage(land ? [842, 595] : [595, 842]);
      p.drawText(`Document ${name} page ${i} hello world`, { x: 60, y: p.getHeight() - 100, size: 28, font: f, color: rgb(0, 0, .6) });
      if (name === 'A' && i === 2) p.setRotation(degrees(90));
    }
    d.setTitle('Tai lieu ' + name);
    fs.writeFileSync(`${name}.pdf`, await d.save());
  }
  // bảng kẻ khung có số liệu (kiểm tra PDF → Excel)
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  p.drawText('Sales report', { x: 60, y: 780, size: 18, font: f });
  const rows = [['Region', 'Revenue', 'Growth'], ['North', '1,234,567', '12.5%'], ['South', '2,469,134', '13.5%']];
  const xs = [60, 200, 340, 480], y0 = 740, rh = 24;
  for (let r = 0; r <= rows.length; r++) p.drawLine({ start: { x: xs[0], y: y0 - r * rh }, end: { x: xs[3], y: y0 - r * rh }, thickness: 1 });
  for (const x of xs) p.drawLine({ start: { x, y: y0 }, end: { x, y: y0 - rows.length * rh }, thickness: 1 });
  rows.forEach((row, r) => row.forEach((t, c) => p.drawText(t, { x: xs[c] + 6, y: y0 - r * rh - 17, size: 11, font: f })));
  fs.writeFileSync('T.pdf', await d.save());
}
const JSZip = require(path.join(ROOT, 'vendor/jszip/jszip.min.js'));
async function zipText(file, entry) { const z = await JSZip.loadAsync(fs.readFileSync(file)); const e = z.file(entry); return e ? e.async('string') : ''; }

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  const srv = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

(async () => {
  await makeSamples();
  let srv = null, BASE;
  if (process.argv.includes('--file')) BASE = 'file://' + path.join(ROOT, 'index.html');
  else { srv = await serve(); BASE = `http://127.0.0.1:${srv.address().port}/index.html`; }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
  // Khung quảng cáo: không gọi mạng thật, trả bản dự phòng ads/ads.json trong kho mã (ảnh ngoài thì chặn).
  let adFeeds = 0;
  await ctx.route(/^https:\/\/(tranlinh\.io\.vn|raw\.githubusercontent\.com)\//, (route) => {
    if (!/ads\.json/.test(route.request().url())) return route.fulfill({ status: 204, body: '' });
    adFeeds++;
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(ROOT, 'ads', 'ads.json')) });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(BASE + '#viewer');
  await page.waitForSelector('.nav-item');

  // ---- Viewer
  await page.setInputFiles('#vFile', T + '/A.pdf');
  await page.waitForSelector('.page.done', { timeout: 15000 });
  await page.waitForTimeout(800);
  check('viewer pages', await page.locator('.page').count() === 5);
  check('viewer text layer', (await page.locator('.page[data-page="1"] .textLayer span').count()) > 0);
  await page.fill('#vSearch', 'page 4');
  await page.press('#vSearch', 'Enter');
  await page.waitForTimeout(800);
  check('search', /1 kết quả/.test(await page.textContent('#vSearchInfo')), await page.textContent('#vSearchInfo'));
  check('search goto', (await page.inputValue('#vPage')) === '4', await page.inputValue('#vPage'));
  await page.selectOption('#vZoom', '2');
  await page.waitForTimeout(500);
  await page.screenshot({ path: T + '/viewer.png' });
  await page.click('#vRotate');
  await page.waitForTimeout(500);

  async function runTool(id, setup, expectZip) {
    await page.click(`.nav-item[data-id="${id}"]`);
    const panel = page.locator(`#panel-${id}`);
    await setup(panel);
    await page.waitForTimeout(400);
    if (expectZip) {
      await panel.locator('.run-card .btn.big').click();
      await panel.locator('.results-head .btn').waitFor({ timeout: 20000 });
      const names = await panel.locator('.result .f-name').allTextContents();
      const [dl] = await Promise.all([page.waitForEvent('download'), panel.locator('.results-head .btn').click()]);
      const p = T + '/out_' + dl.suggestedFilename(); await dl.saveAs(p);
      return { names, path: p };
    }
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), panel.locator('.run-card .btn.big').click()]);
    const p = T + '/out_' + dl.suggestedFilename(); await dl.saveAs(p);
    return { path: p, name: dl.suggestedFilename() };
  }
  const fileInput = (panel, n = 0) => panel.locator('input[type=file]').nth(n);

  // ---- Merge
  let r = await runTool('merge', async (p) => {
    await fileInput(p).setInputFiles([T + '/A.pdf', T + '/B.pdf']);
    await page.waitForTimeout(500);
    await p.locator('.f-range').nth(0).fill('1-3');
    await p.locator('input[type=checkbox]').nth(1).check();
  });
  let d = await pagesOf(fs.readFileSync(r.path));
  check('merge', d.getPageCount() === 7, `pages=${d.getPageCount()} (3 + blank + 3)`);
  fs.copyFileSync(r.path, T + '/merged.pdf');

  // ---- Split each (zip)
  r = await runTool('split', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); }, true);
  check('split each', r.names.length === 5, r.names.join(','));
  // split by bookmarks on merged file
  await page.click('.nav-item[data-id="split"]');
  r = await runTool('split', async (p) => {
    await fileInput(p).setInputFiles(T + '/merged.pdf');
    await p.locator('input[value="bookmarks"]').check();
  }, true);
  check('split bookmarks', r.names.length === 2, r.names.join(','));
  r = await runTool('split', async (p) => {
    await p.locator('input[value="ranges"]').check();
    await p.locator('textarea').fill('1-2\n3-z\n5-1');
  }, true);
  check('split ranges', r.names.length === 3, r.names.join(','));

  // ---- Rotate
  r = await runTool('rotate', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); await p.locator('select').selectOption('odd'); });
  d = await pagesOf(fs.readFileSync(r.path));
  check('rotate', d.getPages().map((x) => x.getRotation().angle).join(',') === '90,90,90,0,90', d.getPages().map((x) => x.getRotation().angle).join(','));

  // ---- Extract
  r = await runTool('extract', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); await p.locator('input[type=text]').first().fill('5, 1-2'); });
  d = await pagesOf(fs.readFileSync(r.path));
  check('extract', d.getPageCount() === 3);

  // ---- Delete
  r = await runTool('delete', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); await p.locator('input[type=text]').first().fill('2, z'); });
  d = await pagesOf(fs.readFileSync(r.path));
  check('delete', d.getPageCount() === 3);

  // ---- Mix
  r = await runTool('mix', async (p) => {
    await fileInput(p, 0).setInputFiles(T + '/A.pdf');
    await fileInput(p, 1).setInputFiles(T + '/B.pdf');
    await p.locator('input[type=checkbox]').first().check();
  });
  d = await pagesOf(fs.readFileSync(r.path));
  check('mix', d.getPageCount() === 8, 'sizes=' + d.getPages().map((x) => Math.round(x.getWidth())).join(','));

  // ---- Page numbers
  r = await runTool('numbers', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); await p.locator('select').nth(1).selectOption('Trang {n} / {total}'); });
  fs.copyFileSync(r.path, T + '/numbered.pdf');
  check('numbers', (await pagesOf(fs.readFileSync(r.path))).getPageCount() === 5);

  // ---- PDF -> images
  r = await runTool('pdf2img', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); await p.locator('input[type=text]').first().fill('1-2'); }, true);
  check('pdf2img', r.names.length === 2 && /\.png$/.test(r.names[0]), r.names.join(','));

  // ---- Images -> PDF (dùng ảnh chụp màn hình)
  r = await runTool('img2pdf', async (p) => { await fileInput(p).setInputFiles([T + '/viewer.png', T + '/viewer.png']); });
  d = await pagesOf(fs.readFileSync(r.path));
  check('img2pdf', d.getPageCount() === 2, `w=${Math.round(d.getPage(0).getWidth())}`);

  // ---- Meta
  r = await runTool('meta', async (p) => {
    await fileInput(p).setInputFiles(T + '/A.pdf');
    await page.waitForTimeout(800);
    check('meta prefill', (await p.locator('input[type=text]').first().inputValue()) === 'Tai lieu A');
    await p.locator('input[type=text]').first().fill('Tiêu đề tiếng Việt');
  });
  d = await pagesOf(fs.readFileSync(r.path));
  check('meta', d.getTitle() === 'Tiêu đề tiếng Việt', d.getTitle());

  // ---- Organize
  await page.click('.nav-item[data-id="organize"]');
  const op = page.locator('#panel-organize');
  await fileInput(op).setInputFiles(T + '/A.pdf');
  await op.locator('.org-page').first().waitFor();
  await page.waitForTimeout(1500);
  check('organize grid', (await op.locator('.org-page').count()) === 5);
  await op.locator('.org-page').nth(0).click();
  await op.locator('.org-page').nth(2).click({ modifiers: ['Control'] });
  await op.getByText('↻ Xoay phải').click();
  await op.locator('.org-page').nth(4).click();
  await op.getByText('🗑 Xoá').click();
  await op.locator('.org-page').nth(3).dragTo(op.locator('.org-page').nth(0), { targetPosition: { x: 10, y: 60 } });
  await op.getByText('⇅ Đảo ngược').click();
  await page.screenshot({ path: T + '/organize.png' });
  const [dl] = await Promise.all([page.waitForEvent('download'), op.locator('.run-card .btn.big').click()]);
  await dl.saveAs(T + '/org.pdf');
  d = await pagesOf(fs.readFileSync(T + '/org.pdf'));
  check('organize', d.getPageCount() === 4, d.getPages().map((x) => x.getRotation().angle).join(','));

  // ---- Annotate (chú thích & vẽ)
  await page.click('.nav-item[data-id="annotate"]');
  const ap = page.locator('#panel-annotate');
  await ap.locator('input[type=file]').first().setInputFiles(T + '/A.pdf');
  await ap.locator('.page.done').first().waitFor();
  const layer = ap.locator('.page[data-page="1"] .annot-layer');
  const lb = await layer.boundingBox();
  const at = (fx, fy) => [lb.x + fx * lb.width, lb.y + fy * lb.height];
  for (const [tool, a, b] of [['pen', [.1, .3], [.4, .4]], ['rect', [.5, .5], [.8, .7]], ['mark', [.1, .1], [.7, .14]], ['arrow', [.2, .5], [.45, .55]]]) {
    await ap.locator(`.tool-btn[data-tool="${tool}"]`).click();
    await page.mouse.move(...at(...a)); await page.mouse.down();
    await page.mouse.move(...at(...b), { steps: 6 }); await page.mouse.up();
  }
  await ap.locator('.tool-btn[data-tool="text"]').click();
  await page.mouse.click(...at(.2, .6));
  await page.keyboard.type('Xin chào');
  await page.keyboard.press('Control+Enter');
  await ap.locator('input[type=file]').nth(1).setInputFiles(T + '/viewer.png');
  await page.waitForFunction(() => /\(6\)/.test(document.querySelector('#panel-annotate .annot-toolbar .btn.primary').textContent), null, { timeout: 5000 }).catch(() => {});
  check('annotate objects', /\(6\)/.test(await ap.locator('.annot-toolbar .btn.primary').textContent()), await ap.locator('.annot-toolbar .btn.primary').textContent());
  const [adl] = await Promise.all([page.waitForEvent('download'), ap.locator('.annot-toolbar .btn.primary').click()]);
  await adl.saveAs(T + '/annot.pdf');
  d = await pagesOf(fs.readFileSync(T + '/annot.pdf'));
  check('annotate save', d.getPageCount() === 5 && fs.statSync(T + '/annot.pdf').size > fs.statSync(T + '/A.pdf').size * 5);

  // ---- PDF -> Word
  r = await runTool('pdf2word', async (p) => { await fileInput(p).setInputFiles(T + '/A.pdf'); await p.locator('input[type=text]').first().fill('1-2'); });
  let xml = await zipText(r.path, 'word/document.xml');
  check('pdf2word', /\.docx$/.test(r.name) && xml.includes('Document A page 1 hello world') && xml.includes('Document A page 2') && !xml.includes('page 3'), r.name);
  check('pdf2word color', /<w:color w:val="0[0-9A-F]0[0-9A-F]9/.test(xml));
  // ---- PDF -> Excel
  r = await runTool('pdf2excel', async (p) => { await fileInput(p).setInputFiles(T + '/T.pdf'); });
  xml = await zipText(r.path, 'xl/worksheets/sheet1.xml');
  check('pdf2excel', /\.xlsx$/.test(r.name) && xml.includes('<v>1234567</v>') && xml.includes('<v>0.125</v>') && xml.includes('Region'), r.name);
  // chế độ AI không có khóa → báo lỗi, không tải xuống
  await page.click('.nav-item[data-id="pdf2word"]');
  await page.locator('#panel-pdf2word input[value="ai"]').check();
  check('ai key field', await page.locator('#panel-pdf2word input[placeholder^="sk-ant"]').isVisible());
  await page.locator('#panel-pdf2word input[value="gemini"]').check();
  check('gemini key field', await page.locator('#panel-pdf2word input[placeholder^="AIza"]').isVisible() && !(await page.locator('#panel-pdf2word input[placeholder^="sk-ant"]').isVisible()));
  await page.locator('#panel-pdf2word input[value="local"]').check();

  // khung quảng cáo: đọc ads.json, link mở trang phần mềm bằng tab mới
  const ad = await page.locator('.ad-box .ad-card').first().evaluate((a) => ({ href: a.href, target: a.target })).catch(() => null);
  check('ad box', adFeeds > 0 && !!ad && /^https:\/\/tranlinh\.io\.vn\//.test(ad.href) && ad.target === '_blank', JSON.stringify(ad));

  // open result in viewer
  await page.click('.nav-item[data-id="merge"]');
  await page.locator('#panel-merge .result .btn.ghost').first().click();
  await page.waitForTimeout(1000);
  check('open result in viewer', (await page.locator('#panel-viewer .page').count()) === 7);

  await page.click('.nav-item[data-id="merge"]');
  await page.screenshot({ path: T + '/merge.png' });
  await page.click('#themeToggle');
  await page.click('.nav-item[data-id="viewer"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: T + '/viewer-dark.png' });

  console.log(results.join('\n'));
  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
  if (srv) srv.close();
  fs.rmSync(T, { recursive: true, force: true });
  const failed = results.filter((x) => x.startsWith('FAIL')).length + errors.length;
  console.log(failed ? `\n${failed} lỗi` : '\nTất cả đều đạt ✔');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error(e); process.exit(1); });
