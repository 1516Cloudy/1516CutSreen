// Run with `node tests/ui-smoke.cjs` and Playwright's Chromium and WebKit installed.
// No screen recording, native clipboard, filesystem dialogs or Tauri process required.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { app } = require('../tauri.conf.json');
const main = app.windows.find(win => win.label === 'main');
const origin = 'http://app.test';

// Mock only the native boundary. All UI, image decoding, drawing and PNG encoding are real.
function installBridge(pin) {
  const state = window.mock = { handlers: {}, modes: [], outputs: [], unsaved: false };
  const bytes = url => Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0)).buffer;
  window.__TAURI__ = {
    event: { listen: async (name, callback) => { state.handlers[name] = callback; } },
    window: { getCurrentWindow: () => ({ close: () => { state.closed = true; } }) },
    core: { invoke: async (command, args) => {
      switch (command) {
        case 'shortcuts': return [];
        case 'take_screenshot': {
          state.modes.push(args.mode);
          if (state.cancelCapture) return new ArrayBuffer(0);
          const canvas = document.createElement('canvas');
          canvas.width = args.mode === 'region' ? 640 : 1200;
          canvas.height = 480;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#f6a219';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const raw = bytes(canvas.toDataURL());
          // Exercise both native IPC response formats.
          return args.mode === 'window' ? Array.from(new Uint8Array(raw)) : raw;
        }
        case 'set_unsaved': state.unsaved = args.value; return;
        case 'output': state.outputs.push(args); return args.action !== 'save' || !state.cancelSave;
        case 'pin_image': return Array.from(new Uint8Array(bytes(pin)));
        case 'quit': state.quit = true; return;
        default: throw Error(`Unexpected Tauri command: ${command}`);
      }
    } },
  };
}

async function checkFit(page) {
  await page.waitForFunction(() => {
    const stage = document.querySelector('#stage');
    return stage.scrollWidth <= stage.clientWidth + 1 && stage.scrollHeight <= stage.clientHeight + 1;
  });
  const overflow = await page.evaluate(() => Array.from(document.querySelectorAll('header,#meta,#tools,footer'))
    .filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    .map(el => el.id || el.tagName));
  assert.deepEqual(overflow, []);
}

async function drag(page, x1, y1, x2, y2) {
  const box = await page.locator('#paper canvas').boundingBox();
  const move = (x, y) => page.mouse.move(box.x + box.width * x, box.y + box.height * y);
  await move(x1, y1);
  await page.mouse.down();
  await move(x2, y2);
  await page.mouse.up();
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} – annotate, switch, export, pin, import, remove`, async t => {
    const executablePath = process.env[`${engine.name().toUpperCase()}_EXECUTABLE_PATH`];
    const browser = await engine.launch({ executablePath });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: main.minWidth, height: main.minHeight } });
    context.setDefaultTimeout(5000);
    const errors = [];
    context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
    // Fulfill local application assets directly. No HTTP server or outside network access.
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
      if (url.origin !== origin || !/^\/[\w.-]+\.(html|css|js|webp)$/.test(url.pathname)) return route.abort();
      return route.fulfill({
        path: path.join(__dirname, '../ui', url.pathname),
        headers: { 'Content-Security-Policy': app.security.csp },
      });
    });
    const page = await context.newPage();
    const click = selector => page.locator(selector).click();
    const text = selector => page.locator(selector).textContent();
    const png = () => page.locator('#paper canvas').evaluate(canvas => canvas.toDataURL());
    const count = n => page.waitForFunction(n => document.querySelector('#count').textContent === String(n), n);
    await page.addInitScript(installBridge);
    await page.goto(`${origin}/index.html`);
    assert.ok(await page.locator('#home').isVisible());
    const intro = await page.locator('.intro').boundingBox();
    const privacy = await page.locator('.privacy').boundingBox();
    assert.ok(intro.y + intro.height <= privacy.y);
    await click('#help');
    await click('#guide [data-dismiss]');
    await page.evaluate(() => { mock.cancelCapture = true; });
    await click('#home [data-capture=region]');
    assert.ok(await page.locator('#home').isVisible());
    await click('#demo');
    await count(1);
    await checkFit(page);
    await page.setViewportSize({ width: main.width, height: main.height });
    await checkFit(page);
    await click('#zoom');
    assert.equal(await text('#zoom'), '100%');
    await click('#fit');
    await checkFit(page);
    const source = await png();
    await click('[data-size="3"]');
    await page.focus('#search');
    await drag(page, 0.15, 0.15, 0.35, 0.35);
    const arrow = await png();
    assert.ok(arrow !== source, 'arrow should modify pixels');
    await page.keyboard.press('t');
    assert.equal(await page.inputValue('#search'), '');
    await click('#paper canvas');
    await page.fill('textarea', '核对金额\n第二行');
    await page.keyboard.press('Enter');
    const annotated = await png();
    assert.ok(annotated !== arrow, 'text should modify pixels');
    await click('#undo');
    assert.ok(await png() === arrow);
    await click('#redo');
    assert.ok(await png() === annotated);
    await page.keyboard.press('m');
    await drag(page, 0.75, 0.35, 0.05, 0.25);
    const redacted = await png();
    await click('#rename');
    await page.fill('#name', '清单备份');
    await page.keyboard.press('Enter');
    assert.equal(await text('#list b'), '清单备份');

    await page.evaluate(() => { mock.cancelSave = true; });
    await click('[data-output=save]');
    assert.ok(await page.evaluate(() => mock.unsaved));
    await page.evaluate(() => { mock.cancelSave = false; });
    for (const action of ['copy', 'pin', 'save']) await click(`[data-output=${action}]`);
    const outputs = await page.evaluate(() => mock.outputs);
    assert.deepEqual(outputs.map(o => o.action), ['save', 'copy', 'pin', 'save']);
    assert.ok(outputs.every(o => o.name === '清单备份' && o.data === redacted));
    assert.equal(await page.evaluate(() => mock.unsaved), false);
    await click('#undo');
    assert.ok(await page.evaluate(() => mock.unsaved));
    await click('#redo');
    assert.equal(await page.evaluate(() => mock.unsaved), false);
    const pin = await context.newPage();
    await pin.addInitScript(installBridge, outputs[2].data);
    await pin.goto(`${origin}/pin.html`);
    await pin.waitForFunction(() => document.querySelector('img').naturalWidth > 0);
    const maskIsOpaque = await pin.locator('img').evaluate(img => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(72, 190, 812, 52).data;
      return pixels.every((value, i) => value === [23, 27, 36, 255][i % 4]);
    });
    assert.ok(maskIsOpaque, 'all masked pixels must be solid in the exported PNG');
    await pin.keyboard.press('Escape');
    assert.ok(await pin.evaluate(() => mock.closed));
    await pin.close();

    await page.evaluate(() => { mock.cancelCapture = false; });
    await click('#new [data-capture=window]');
    await count(2);
    assert.ok(await page.evaluate(() => mock.unsaved));
    await page.fill('#name', '窗口样图');
    await click('#list .item:last-child');
    assert.equal(await page.inputValue('#name'), '清单备份');
    assert.equal(await text('#list .item:first-child b'), '窗口样图');
    await page.evaluate(() => mock.handlers['capture-request']({ payload: 'region' }));
    await count(3);
    assert.deepEqual(await page.evaluate(() => mock.modes), ['region', 'window', 'region']);
    assert.ok(await page.locator('#undo').isDisabled());
    await page.fill('#search', '清单');
    await click('#list .item');
    assert.ok(await png() === redacted, 'resuming an image should preserve edits');
    await click('#undo');
    assert.ok(await png() === annotated);
    await click('#redo');
    await page.setInputFiles('#file', {
      name: '资料.png', mimeType: 'image/png', buffer: Buffer.from(redacted.split(',')[1], 'base64'),
    });
    await count(4);
    assert.equal(await page.inputValue('#name'), '资料');
    await click('#remove');
    await count(3);
    await click('#remove');
    await click('#confirm [data-dismiss]');
    await count(3);
    for (let n = 2; n > 0; n--) {
      await click('#remove');
      await click('#proceed');
      await count(n);
    }
    assert.equal(await page.evaluate(() => mock.unsaved), false);
    await click('#remove');
    await count(0);
    assert.ok(await page.locator('#home').isVisible());
    assert.equal(await page.evaluate(() => mock.unsaved), false);
    assert.deepEqual(errors, []);
  });
}
