'use strict';

// Дымовой набор: три независимые проверки критического пути.
// Сначала локализуем преобразование, затем HTTP и файлы, затем путь автора
// в настоящем Chromium. Рабочие data/ и output/ не используются.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { renderB } = require('../../lib/renderB');
const { buildPresentation } = require('../../lib/builder');
const { spawnServer } = require('../helpers/server');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (err) {
  console.warn('[smoke] Playwright не установлен — браузерный smoke пропущен. ' +
    'Установите: npm i -D playwright && npx playwright install chromium');
}

const PORT = 3155;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'konspekt-smoke-'));
const DATA_DIR = path.join(tmpRoot, 'data');
const OUTPUT_DIR = path.join(tmpRoot, 'output');
const srv = spawnServer(PORT, DATA_DIR, OUTPUT_DIR);
let browser;
const skipBrowser = !chromium;

before(async function () {
  await srv.waitReady();
  if (chromium) {
    try {
      browser = await chromium.launch({ headless: !process.env.HEADFUL, slowMo: Number(process.env.SLOWMO || 0) });
    } catch (err) {
      throw new Error('Не удалось запустить Chromium: ' + err.message.split('\n')[0] +
        '. Выполните: npx playwright install chromium');
    }
  }
});

after(async function () {
  if (browser) await browser.close();
  await srv.stop();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('SMOKE: заголовок преобразуется, сборщик создаёт два слайда', function () {
  assert.equal(renderB('# План'), '<h1>План</h1>');
  const built = buildPresentation('# План\n---\n# Итог', 'light');
  assert.equal(built.slideCount, 2);
  assert.ok(built.html.includes('<h1>Итог</h1>'));
});

test('SMOKE: API сохраняет черновик, собирает и отдаёт HTML', async function () {
  const text = '# API smoke\nСохранённый текст';
  const put = await fetch(srv.base + '/api/draft', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text, theme: 'light' }),
  });
  assert.equal(put.status, 200);
  assert.deepEqual(await put.json(), { ok: true });

  const build = await fetch(srv.base + '/api/build', { method: 'POST', body: '{}' });
  assert.equal(build.status, 200);
  assert.deepEqual(await build.json(), {
    ok: true,
    path: 'output/presentation.html',
    slideCount: 1,
  });

  const output = await fetch(srv.base + '/output/presentation.html');
  assert.equal(output.status, 200);
  assert.ok((await output.text()).includes('<h1>API smoke</h1>'));
});

test('SMOKE: автор вводит, сохраняет, собирает и открывает презентацию', { skip: skipBrowser }, async function () {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    const initialResponse = page.waitForResponse(function (response) {
      return response.url().endsWith('/api/draft') && response.request().method() === 'GET';
    });
    await page.goto(srv.base + '/');
    const initial = await initialResponse;
    if ((await initial.json()).status === 'ok') await page.waitForSelector('#dirty-flag.clean');
    await page.fill('#note', '# UI smoke\n---\n# Второй слайд');

    await page.click('#btn-save');
    await page.waitForSelector('#dirty-flag.clean');
    await page.click('#btn-build');
    await page.waitForFunction(function () {
      return document.getElementById('messages').textContent.includes('Собран сохранённый черновик');
    });

    await page.goto(srv.base + '/output/presentation.html');
    await page.waitForSelector('.slide:not([hidden]) h1');
    assert.equal(await page.textContent('#counter'), '1 / 2');
    await page.click('#btn-next');
    assert.equal(await page.textContent('#counter'), '2 / 2');
    assert.equal(await page.textContent('.slide:not([hidden]) h1'), 'Второй слайд');
  } finally {
    await context.close();
  }
});
