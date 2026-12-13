'use strict';

// Технические (интеграционные) автотесты HTTP API.
// Поднимается настоящий сервер приложения на отдельном порту
// с каталогами данных во временной папке; запросы — через fetch.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnServer } = require('../helpers/server');
const { buildPresentation } = require('../../lib/builder');

const PORT = 3111;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'konspekt-api-'));
const DATA_DIR = path.join(tmpRoot, 'data');
const OUTPUT_DIR = path.join(tmpRoot, 'output');

const srv = spawnServer(PORT, DATA_DIR, OUTPUT_DIR);
const base = srv.base;
const draftUrl = base + '/api/draft';
const DRAFT_FILE = path.join(DATA_DIR, 'draft.json');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'presentation.html');

before(async function () {
  await srv.waitReady();
});

after(async function () {
  await srv.stop();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function putDraft(text, theme) {
  return fetch(draftUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text, theme: theme }),
  });
}

// --- Состояние до первых действий ---

test('GET /api/draft без файла — статус missing и пустой список полей', async function () {
  const res = await fetch(draftUrl);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  const data = await res.json();
  assert.equal(data.status, 'missing');
  assert.equal(data.draft, null);
  assert.equal(data.outputExists, false);
});

test('сборка без сохранённого черновика — понятный отказ, файлы не создаются', async function () {
  const res = await fetch(base + '/api/build', { method: 'POST', body: '{}' });
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /Черновик ещё не сохранён/);
  assert.ok(!fs.existsSync(OUTPUT_FILE), 'выходной файл создан из пустоты');
});

test('GET /output/presentation.html до первой сборки — 404 с подсказкой', async function () {
  const res = await fetch(base + '/output/presentation.html');
  assert.equal(res.status, 404);
  assert.match(await res.text(), /ещё не создана/);
});

// --- Сохранение черновика ---

const DRAFT1 = { text: '# Версия 1\nТекст с "кавычками" и <тегами>', theme: 'light' };

test('PUT /api/draft сохраняет черновик и отвечает 200 ok', async function () {
  const res = await putDraft(DRAFT1.text, DRAFT1.theme);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('draft.json на диске совпадает с отправленным JSON байт в байт', function () {
  assert.equal(fs.readFileSync(DRAFT_FILE, 'utf8'), JSON.stringify(DRAFT1) + '\n');
});

test('CRLF и пробелы сохраняются без нормализации', async function () {
  const text = 'Первая\r\n  вторая  \r\n\r\nтретья';
  await putDraft(text, 'dark');
  const saved = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8'));
  assert.equal(saved.text, text);
  assert.equal(saved.theme, 'dark');
});

test('GET /api/draft возвращает сохранённый черновик (статус ok)', async function () {
  const data = await (await fetch(draftUrl)).json();
  assert.equal(data.status, 'ok');
  assert.equal(data.draft.theme, 'dark');
  assert.match(data.draft.text, /третья/);
});

test('PUT с некорректным JSON-телом — 400 с объяснением', async function () {
  const res = await fetch(draftUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{битое}',
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /JSON/);
});

test('PUT с text не строкой — 400', async function () {
  const res = await fetch(draftUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{"text": 5, "theme": "light"}',
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /text/);
});

test('PUT с недопустимой темой — 400', async function () {
  const res = await fetch(draftUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{"text": "x", "theme": "blue"}',
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /theme/);
});

const invalidDraftBodies = [
  ['null', 'null'],
  ['массив', '[{"text":"x","theme":"light"}]'],
  ['без text', '{"theme":"light"}'],
  ['без theme', '{"text":"x"}'],
];
invalidDraftBodies.forEach(function (item) {
  test('PUT с телом ' + item[0] + ' — 400, черновик не меняется', async function () {
    const before = fs.readFileSync(DRAFT_FILE, 'utf8');
    const res = await fetch(draftUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: item[1],
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /Ожидается JSON-объект/);
    assert.equal(fs.readFileSync(DRAFT_FILE, 'utf8'), before);
  });
});

// --- Предпросмотр ---

test('preview возвращает ровно тот же HTML, что и сборщик (одна реализация)', async function () {
  const text = '# А\nБ\n---\nВ';
  const res = await fetch(base + '/api/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text, theme: 'light' }),
  });
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.html, buildPresentation(text, 'light').html);
});

test('preview не записывает файлы', async function () {
  const before = fs.readdirSync(DATA_DIR).sort();
  await fetch(base + '/api/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '# Новое\n---\nЕщё', theme: 'dark' }),
  });
  assert.deepEqual(fs.readdirSync(DATA_DIR).sort(), before);
  assert.ok(!fs.existsSync(OUTPUT_FILE));
});

test('preview с ошибкой сборки возвращает сообщение с номером строки', async function () {
  const res = await fetch(base + '/api/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '```\nнезакрытый код', theme: 'light' }),
  });
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /Строка 1/);
});

// --- Сборка ---

test('build создаёт output/presentation.html из сохранённого черновика', async function () {
  await putDraft('# План\nПункт\n---\n# Финал', 'light');
  const res = await fetch(base + '/api/build', { method: 'POST', body: '{}' });
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.slideCount, 2);
  assert.ok(fs.readFileSync(OUTPUT_FILE, 'utf8').includes('Финал'));
});

test('GET /output/presentation.html отдаёт собранный файл без изменений', async function () {
  const res = await fetch(base + '/output/presentation.html');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.equal(await res.text(), fs.readFileSync(OUTPUT_FILE, 'utf8'));
});

test('ошибка сборки не затирает последнюю успешную сборку', async function () {
  const before = fs.readFileSync(OUTPUT_FILE, 'utf8');
  await putDraft('```quiz\n{}\n```', 'light'); // квиз без обязательных полей
  const res = await fetch(base + '/api/build', { method: 'POST', body: '{}' });
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /строка 1/);
  assert.equal(fs.readFileSync(OUTPUT_FILE, 'utf8'), before);
});

test('сохранение черновика само по себе не меняет собранный HTML', async function () {
  const before = fs.readFileSync(OUTPUT_FILE, 'utf8');
  await putDraft('# Просто черновик', 'dark');
  assert.equal(fs.readFileSync(OUTPUT_FILE, 'utf8'), before);
});

test('повторная сборка заменяет выходной файл новой версией', async function () {
  await putDraft('# Обновлённый\nслайд', 'light');
  const res = await fetch(base + '/api/build', { method: 'POST', body: '{}' });
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(fs.readFileSync(OUTPUT_FILE, 'utf8').includes('Обновлённый'));
});

// --- Повреждённый черновик ---

test('повреждённый draft.json: corrupted, сборка отказывает, файл не перезаписывается', async function () {
  const outBefore = fs.readFileSync(OUTPUT_FILE, 'utf8');
  fs.writeFileSync(DRAFT_FILE, '{сломано', 'utf8');

  const data = await (await fetch(draftUrl)).json();
  assert.equal(data.status, 'corrupted');
  assert.equal(data.draft, null);
  assert.match(data.message, /повреждён/);

  const buildData = await (await fetch(base + '/api/build', { method: 'POST', body: '{}' })).json();
  assert.equal(buildData.ok, false);
  assert.equal(fs.readFileSync(OUTPUT_FILE, 'utf8'), outBefore);
  assert.equal(fs.readFileSync(DRAFT_FILE, 'utf8'), '{сломано', 'повреждённый файл затёрт');
});

test('явное сохранение восстанавливает работу после повреждения', async function () {
  const res = await putDraft('# Заново', 'light');
  assert.equal(res.status, 200);
  const data = await (await fetch(draftUrl)).json();
  assert.equal(data.status, 'ok');
  assert.equal(data.draft.text, '# Заново');
});

// --- Безопасность статических путей ---

const forbiddenPaths = [
  '/server.js',
  '/lib/storage.js',
  '/lib/builder.js',
  '/data/draft.json',
  '/%2e%2e/server.js',
  '/..%2fserver.js',
  '/api/../server.js',
  '/output/../../server.js',
];
forbiddenPaths.forEach(function (p) {
  test('путь «' + p + '» не отдаёт файлы приложения (404)', async function () {
    const res = await fetch(base + p);
    assert.equal(res.status, 404);
    const body = await res.text();
    assert.ok(!body.includes('createServer'), 'утечка исходников через ' + p);
  });
});

test('статика редактора отдаётся с корректными типами', async function () {
  const cases = [['/', /text\/html/], ['/styles.css', /text\/css/], ['/app.js', /javascript/], ['/editor.js', /javascript/]];
  for (const [p, re] of cases) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), re, p);
  }
  assert.ok((await (await fetch(base + '/')).text()).includes('<textarea id="note"'));
});

// --- Протокол и устойчивость ---

test('методы, не предусмотренные для endpoint, дают 405', async function () {
  const cases = [
    ['DELETE', draftUrl],
    ['POST', draftUrl],
    ['GET', base + '/api/build'],
    ['GET', base + '/api/preview'],
  ];
  for (const [method, url] of cases) {
    const res = await fetch(url, { method: method });
    assert.equal(res.status, 405, method + ' ' + url);
    assert.ok((await res.json()).error.length > 0);
  }
});

test('неизвестный путь — 404 с понятным текстом', async function () {
  const res = await fetch(base + '/nope');
  assert.equal(res.status, 404);
  assert.match(await res.text(), /Не найдено/);
});

test('параллельные PUT не перемешивают данные (последовательная обработка)', async function () {
  const payloads = [];
  for (let i = 0; i < 15; i += 1) {
    payloads.push({ text: '# Параллельный ' + i + '\n---\nстрока ' + i, theme: i % 2 ? 'dark' : 'light' });
  }
  const responses = await Promise.all(payloads.map(function (p) {
    return fetch(draftUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }));
  for (const r of responses) assert.equal(r.status, 200);
  const saved = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8'));
  const matched = payloads.some(function (p) { return p.text === saved.text && p.theme === saved.theme; });
  assert.ok(matched, 'итоговый файл не совпал ни с одним из отправленных черновиков');
});

test('превышение лимита размера тела — явная ошибка 413', async function () {
  const big = 'А'.repeat(6 * 1024 * 1024);
  const res = await fetch(draftUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: big, theme: 'light' }),
  });
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /лимит/);
});
