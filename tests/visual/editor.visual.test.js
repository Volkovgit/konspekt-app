'use strict';

// Визуальные автотесты редактора: реальный браузер, реальные клики,
// проверка видимых состояний интерфейса (признаки, сообщения, темы,
// загрузка файла, предпросмотр). Сервер запускается на отдельном порту
// с каталогами данных во временной папке.

const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (err) {
  console.warn('[editor.visual] Playwright не установлен — тесты пропущены. ' +
    'Установите: npm i -D playwright && npx playwright install chromium');
}

const { spawnServer } = require('../helpers/server');

const PORT = 3133;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'konspekt-editor-visual-'));
const DATA_DIR = path.join(tmpRoot, 'data');
const OUTPUT_DIR = path.join(tmpRoot, 'output');
const SCREEN_DIR = path.join(tmpRoot, 'screenshots');
const DRAFT_FILE = path.join(DATA_DIR, 'draft.json');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'presentation.html');

const srv = spawnServer(PORT, DATA_DIR, OUTPUT_DIR);
const EDITOR_URL = srv.base + '/';

let browser;
let context;
let page;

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

beforeEach(async function () {
  if (skipAll) return;
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  await page.goto(EDITOR_URL);
  await page.waitForSelector('#note');
});

afterEach(async function () {
  if (context) await context.close();
});

// Ожидание появления текста в области сообщений (результат асинхронных действий).
function waitForMessage(fragment) {
  return page.waitForFunction(function (f) {
    return document.getElementById('messages').textContent.indexOf(f) !== -1;
  }, fragment);
}

function flagText() {
  return page.textContent('#dirty-flag');
}

test('первый запуск: пустой редактор, черновика нет, предпросмотр пуст', { skip: skipAll }, async function () {
  assert.equal(await flagText(), 'Черновик ещё не сохранён');
  assert.equal(await page.inputValue('#note'), '');
  assert.ok(await page.isVisible('#preview-empty'));
  assert.equal(await page.isVisible('#output-box'), false);
});

test('сборка без сохранённого черновика объясняет, что делать, и не создаёт файлов', { skip: skipAll }, async function () {
  await page.click('#btn-build');
  await waitForMessage('Черновик ещё не сохранён');
  assert.match(await page.textContent('#messages'), /Сохранить черновик/);
  assert.equal(await page.isVisible('#output-box'), false);
  assert.ok(!fs.existsSync(OUTPUT_FILE));
});

test('ввод текста включает признак несохранённых изменений, сохранение снимает его', { skip: skipAll }, async function () {
  await page.fill('#note', '# Тест Dirty\nАбзац');
  await page.waitForSelector('#dirty-flag.dirty');
  assert.equal(await flagText(), 'Есть несохранённые изменения');

  await page.click('#btn-save');
  await page.waitForSelector('#dirty-flag.clean');
  assert.equal(await flagText(), 'Изменения сохранены');
  await waitForMessage('Черновик сохранён');

  const saved = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8'));
  assert.equal(saved.text, '# Тест Dirty\nАбзац');
  assert.equal(saved.theme, 'light');
});

test('предпросмотр строится из текущего текста и не записывает файлы', { skip: skipAll }, async function () {
  await page.fill('#note', '# Заголовок предпросмотра\nАбзац');
  const filesBefore = fs.readdirSync(DATA_DIR).sort();

  await page.click('#btn-preview');
  await waitForMessage('Предпросмотр построен');
  await page.waitForSelector('#preview-frame:not([hidden])');

  const h1 = await page.frameLocator('#preview-frame').locator('h1').textContent();
  assert.equal(h1, 'Заголовок предпросмотра');

  await page.click('#html-source summary');
  assert.ok((await page.inputValue('#html-text')).includes('<h1>Заголовок предпросмотра</h1>'));

  assert.equal(await flagText(), 'Есть несохранённые изменения', 'предпросмотр не должен сохранять черновик');
  assert.deepEqual(fs.readdirSync(DATA_DIR).sort(), filesBefore, 'файлы изменились после предпросмотра');
  assert.ok(!fs.existsSync(OUTPUT_FILE));
});

test('тёмная тема меняет оформление, сохраняется и восстанавливается после перезагрузки', { skip: skipAll }, async function () {
  const bgLight = await page.evaluate(function () {
    return getComputedStyle(document.body).backgroundColor;
  });
  await page.check('input[name="theme"][value="dark"]');
  await page.waitForFunction(function () {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  });
  const bgDark = await page.evaluate(function () {
    return getComputedStyle(document.body).backgroundColor;
  });
  assert.notEqual(bgLight, bgDark, 'фон страницы не изменился при смене темы');

  await page.fill('#note', '# Тёмный черновик');
  await page.click('#btn-save');
  await page.waitForSelector('#dirty-flag.clean');

  await page.reload();
  await page.waitForSelector('#note');
  assert.equal(await page.inputValue('#note'), '# Тёмный черновик');
  assert.equal(await page.evaluate(function () {
    return document.documentElement.getAttribute('data-theme');
  }), 'dark', 'тема не восстановилась из черновика');
  assert.equal(await flagText(), 'Изменения сохранены');
});

test('сборка при несохранённых правках берёт сохранённую версию и предупреждает', { skip: skipAll }, async function () {
  // Сохранённая версия — «# Тёмный черновик» из предыдущего теста.
  await page.fill('#note', '# Несохранённая правка');
  await page.click('#btn-build');
  await waitForMessage('Собран сохранённый черновик. В редакторе есть несохранённые изменения');
  assert.equal(await page.isVisible('#output-box'), true);

  const built = fs.readFileSync(OUTPUT_FILE, 'utf8');
  assert.ok(built.includes('Тёмный черновик'), 'собран не сохранённый черновик');
  assert.ok(!built.includes('Несохранённая правка'), 'несохранённая правка попала в сборку');

  await page.click('#btn-save');
  await page.waitForSelector('#dirty-flag.clean');
  await page.click('#btn-build');
  await waitForMessage('Собран сохранённый черновик: output/presentation.html');
  assert.ok(fs.readFileSync(OUTPUT_FILE, 'utf8').includes('Несохранённая правка'));
});

test('загрузка .md заменяет текст, но не сохраняет черновик', { skip: skipAll }, async function () {
  const savedBefore = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8'));

  await page.setInputFiles('#file-input', {
    name: 'upload.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Из файла\nСтрока из файла', 'utf8'),
  });
  await waitForMessage('загружен в редактор');

  assert.equal(await page.inputValue('#note'), '# Из файла\nСтрока из файла');
  await page.waitForSelector('#dirty-flag.dirty');
  await waitForMessage('Текст пока не сохранён');
  assert.match(await page.textContent('#messages'), /не сохранён/);

  const savedAfter = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8'));
  assert.equal(savedAfter.text, savedBefore.text, 'черновик на диске изменился при загрузке файла');
});

test('файл с недопустимым расширением отклоняется, текст не меняется', { skip: skipAll }, async function () {
  // Сначала загружаем допустимый файл, затем — недопустимый.
  await page.setInputFiles('#file-input', {
    name: 'upload.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Допустимый файл', 'utf8'),
  });
  await waitForMessage('загружен в редактор');
  assert.equal(await page.inputValue('#note'), '# Допустимый файл');

  await page.setInputFiles('#file-input', {
    name: 'malware.js',
    mimeType: 'text/javascript',
    buffer: Buffer.from('alert(1)', 'utf8'),
  });
  await waitForMessage('.md или .txt');
  assert.match(await page.textContent('#messages'), /error|только/i);
  assert.equal(await page.inputValue('#note'), '# Допустимый файл', 'текст изменился при отклонённой загрузке');
});

test('ошибка предпросмотра показывает номер строки незакрытого блока', { skip: skipAll }, async function () {
  await page.fill('#note', '```js\nlet a = 1;');
  await page.click('#btn-preview');
  await waitForMessage('незакрытый');
  const message = await page.textContent('#messages');
  assert.match(message, /Строка 1/);
  assert.equal(await page.isVisible('#preview-frame'), false, 'окно предпросмотра показано при ошибке');
});

test('ошибка сети при сохранении сохраняет признак dirty и возвращает кнопку', { skip: skipAll }, async function () {
  const savedBefore = fs.readFileSync(DRAFT_FILE, 'utf8');
  await page.route('**/api/draft', function (route) {
    if (route.request().method() === 'PUT') return route.abort('failed');
    return route.continue();
  });
  await page.fill('#note', '# Не сохранено из-за сети');
  await page.click('#btn-save');
  await waitForMessage('Ошибка сохранения');
  assert.equal(await flagText(), 'Есть несохранённые изменения');
  assert.equal(await page.isEnabled('#btn-save'), true);
  assert.equal(fs.readFileSync(DRAFT_FILE, 'utf8'), savedBefore);
});

test('повреждённый черновик показывает ошибку и не подменяется пустым сохранением', { skip: skipAll }, async function () {
  const savedBefore = fs.readFileSync(DRAFT_FILE, 'utf8');
  fs.writeFileSync(DRAFT_FILE, '{сломано', 'utf8');
  try {
    await page.reload();
    await waitForMessage('повреждён');
    assert.equal(await flagText(), 'Черновик ещё не сохранён');
    assert.equal(await page.inputValue('#note'), '');
    assert.equal(fs.readFileSync(DRAFT_FILE, 'utf8'), '{сломано');
  } finally {
    fs.writeFileSync(DRAFT_FILE, savedBefore, 'utf8');
  }
});

test('ошибка сборки не затирает предыдущий выходной файл', { skip: skipAll }, async function () {
  await page.fill('#note', '# Из файла\nСтрока из файла');
  await page.click('#btn-save');
  await page.waitForSelector('#dirty-flag.clean');
  await page.click('#btn-build');
  await waitForMessage('Собран сохранённый черновик');
  const builtBefore = fs.readFileSync(OUTPUT_FILE, 'utf8');

  await page.fill('#note', '```quiz\n{}\n```'); // квиз без обязательных полей
  await page.click('#btn-save');
  await page.waitForSelector('#dirty-flag.clean');
  await page.click('#btn-build');
  await waitForMessage('Квиз (строка 1)');

  assert.equal(fs.readFileSync(OUTPUT_FILE, 'utf8'), builtBefore, 'последняя сборка затёрта ошибочной');
  assert.equal(await page.inputValue('#note'), '```quiz\n{}\n```', 'редактор очищен при ошибке');
});

test('скриншоты светлой и тёмной темы снимаются и не пустые', { skip: skipAll }, async function () {
  fs.mkdirSync(SCREEN_DIR, { recursive: true });
  const shotDark = path.join(SCREEN_DIR, 'editor-dark.png');
  const shotLight = path.join(SCREEN_DIR, 'editor-light.png');
  await page.check('input[name="theme"][value="dark"]');
  await page.waitForFunction(function () {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  });
  await page.screenshot({ path: shotDark, fullPage: true });
  await page.check('input[name="theme"][value="light"]');
  await page.waitForFunction(function () {
    return document.documentElement.getAttribute('data-theme') === 'light';
  });
  await page.screenshot({ path: shotLight, fullPage: true });
  assert.ok(fs.statSync(shotDark).size > 5000, 'скриншот тёмной темы пустой');
  assert.ok(fs.statSync(shotLight).size > 5000, 'скриншот светлой темы пустой');
});
