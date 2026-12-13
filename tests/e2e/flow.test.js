'use strict';

// Сквозной (E2E) сценарий по критериям готовности ТЗ:
// ввод конспекта → предпросмотр → сохранение → сборка → просмотр собранного
// файла по HTTP → работа файла через file:// после остановки сервера →
// восстановление черновика после перезапуска приложения.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (err) {
  console.warn('[e2e] Playwright не установлен — тесты пропущены. ' +
    'Установите: npm i -D playwright && npx playwright install chromium');
}

const { spawnServer } = require('../helpers/server');

const PORT = 3144;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'konspekt-e2e-'));
const DATA_DIR = path.join(tmpRoot, 'data');
const OUTPUT_DIR = path.join(tmpRoot, 'output');
const DRAFT_FILE = path.join(DATA_DIR, 'draft.json');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'presentation.html');

const srv = spawnServer(PORT, DATA_DIR, OUTPUT_DIR);
const EDITOR_URL = srv.base + '/';

const NOTE = [
  '# Автотесты лекции',
  'Первый слайд с кодом:',
  '```js',
  'console.log("--- внутри кода не делит слайды");',
  '```',
  '---',
  '# Вопрос',
  'Проверим квиз.',
  '```quiz',
  '{"question":"Какая команда запускает сервер?","options":["node server.js","npm run dev"],"correctIndex":0,"explanation":"Сервер запускается прямо Node.js без сборки."}',
  '```',
].join('\n');

let browser;
const skipAll = !chromium;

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

function waitForMessage(page, fragment) {
  return page.waitForFunction(function (f) {
    return document.getElementById('messages').textContent.indexOf(f) !== -1;
  }, fragment);
}

test('полный путь автора: ввод → предпросмотр → сохранение → сборка → просмотр по HTTP', { skip: skipAll }, async function () {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  // Ввод и предпросмотр.
  await page.goto(EDITOR_URL);
  await page.fill('#note', NOTE);
  await page.click('#btn-preview');
  await waitForMessage(page, 'Предпросмотр построен');
  const frame = page.frameLocator('#preview-frame');
  assert.equal(await frame.locator('.slide').count(), 2, 'в предпросмотре не два слайда');
  assert.ok(await frame.locator('pre code').textContent().then(function (t) {
    return t.includes('--- внутри кода');
  }), 'код внутри слайда потерян');
  assert.equal(await frame.locator('.quiz-check').count(), 1, 'квиз не вошёл в предпросмотр');

  // Сохранение и сборка.
  await page.click('#btn-save');
  await page.waitForSelector('#dirty-flag.clean');
  await page.click('#btn-build');
  await waitForMessage(page, 'Собран сохранённый черновик');

  const saved = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8'));
  assert.equal(saved.text, NOTE);
  const built = fs.readFileSync(OUTPUT_FILE, 'utf8');
  assert.equal((built.match(/<section class="slide"/g) || []).length, 2, 'в собранном файле не два слайда');
  assert.ok(built.includes('Проверить'));

  // Просмотр собранного файла по HTTP.
  const presPage = await context.newPage();
  await presPage.goto(srv.base + '/output/presentation.html');
  await presPage.waitForSelector('.slide');
  assert.equal(await presPage.textContent('#counter'), '1 / 2');
  await presPage.click('#btn-next');
  assert.equal(await presPage.textContent('#counter'), '2 / 2');
  assert.equal(await presPage.evaluate(function () { return document.getElementById('btn-next').disabled; }), true);

  // Квиз в собранной презентации.
  await presPage.locator('.quiz-option input').nth(0).check();
  await presPage.click('.quiz-check');
  await presPage.waitForSelector('.quiz-result.correct');
  assert.match(await presPage.textContent('.quiz-result'), /Верно/);

  await context.close();
});

test('после остановки сервера собранный файл продолжает работать через file://', { skip: skipAll }, async function () {
  await srv.stop(); // сервер выключен — файл должен работать автономно
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto('file://' + OUTPUT_FILE);
  await page.waitForSelector('.slide');

  assert.ok(page.url().startsWith('file://'));
  assert.equal(await page.textContent('#counter'), '1 / 2');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.textContent('#counter'), '2 / 2');

  await page.locator('.quiz-option input').nth(1).check(); // неверный ответ
  await page.click('.quiz-check');
  await page.waitForSelector('.quiz-result.wrong');
  assert.match(await page.textContent('.quiz-result'), /Неверно/);

  await context.close();
});

test('перезапуск приложения восстанавливает черновик в редакторе', { skip: skipAll }, async function () {
  const srv2 = spawnServer(PORT, DATA_DIR, OUTPUT_DIR);
  try {
    await srv2.waitReady();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(srv2.base + '/');
    await page.waitForSelector('#note');

    assert.equal(await page.inputValue('#note'), NOTE, 'текст черновика не восстановился');
    assert.equal(await page.textContent('#dirty-flag'), 'Изменения сохранены');
    assert.equal(await page.isVisible('#output-box'), true, 'ссылка на собранный файл не показана');

    await context.close();
  } finally {
    await srv2.stop();
  }
});
