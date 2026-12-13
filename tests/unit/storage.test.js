'use strict';

// Юнит-тесты работы с файлами (lib/storage): различение статусов чтения,
// атомарная запись, точное сохранение текста без нормализации.
// Каталоги данных перенаправляются во временный каталог до загрузки модуля.

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'konspekt-storage-'));
process.env.KONSPEKT_DATA_DIR = path.join(tmpRoot, 'data');
process.env.KONSPEKT_OUTPUT_DIR = path.join(tmpRoot, 'output');

const storage = require('../../lib/storage');

// В приложении каталоги создаёт server.js при запуске; в юнит-тестах — сами.
storage.ensureDirs();

after(function () {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('файла черновика ещё нет — статус missing', function () {
  const result = storage.readDraft();
  assert.equal(result.status, 'missing');
  assert.equal(result.draft, undefined);
});

test('writeDraft создаёт файл с точным JSON и переводом строки в конце', function () {
  storage.writeDraft('# А\nБ', 'dark');
  const raw = fs.readFileSync(storage.DRAFT_PATH, 'utf8');
  assert.equal(raw, JSON.stringify({ text: '# А\nБ', theme: 'dark' }) + '\n');
});

test('чтение возвращает тот же текст: CRLF и пробелы не нормализуются', function () {
  const text = 'Первая\r\n  вторая  \r\n\r\nтретья';
  storage.writeDraft(text, 'light');
  const result = storage.readDraft();
  assert.equal(result.status, 'ok');
  assert.equal(result.draft.text, text);
  assert.equal(result.draft.theme, 'light');
});

test('пустой текст — допустимый черновик (отличается от отсутствия файла)', function () {
  storage.writeDraft('', 'dark');
  const result = storage.readDraft();
  assert.equal(result.status, 'ok');
  assert.equal(result.draft.text, '');
  assert.equal(result.draft.theme, 'dark');
});

test('повреждённый JSON — статус corrupted, файл не перезаписан', function () {
  const garbage = '<html>сломано</html>';
  fs.writeFileSync(storage.DRAFT_PATH, garbage, 'utf8');
  const result = storage.readDraft();
  assert.equal(result.status, 'corrupted');
  assert.match(result.message, /повреждён/);
  assert.equal(fs.readFileSync(storage.DRAFT_PATH, 'utf8'), garbage);
});

test('неверная структура (чужая тема) — тоже corrupted', function () {
  fs.writeFileSync(storage.DRAFT_PATH, JSON.stringify({ text: 'x', theme: 'blue' }), 'utf8');
  const result = storage.readDraft();
  assert.equal(result.status, 'corrupted');
  assert.match(result.message, /theme/);
});

test('ошибка чтения не подменяется отсутствием черновика (status error)', function () {
  fs.rmSync(storage.DRAFT_PATH, { force: true });
  fs.mkdirSync(storage.DRAFT_PATH); // вместо файла — каталог, чтение упадёт
  try {
    const result = storage.readDraft();
    assert.equal(result.status, 'error');
    assert.ok(result.message.length > 0);
  } finally {
    fs.rmdirSync(storage.DRAFT_PATH);
  }
});

test('явное сохранение восстанавливает черновик после повреждения', function () {
  storage.writeDraft('# Заново', 'light');
  const result = storage.readDraft();
  assert.equal(result.status, 'ok');
  assert.equal(result.draft.text, '# Заново');
});

test('атомарная запись не оставляет временных файлов в каталоге данных', function () {
  storage.writeDraft('а', 'light');
  storage.writeDraft('б', 'dark');
  assert.deepEqual(fs.readdirSync(path.dirname(storage.DRAFT_PATH)), ['draft.json']);
});

test('writeOutput записывает файл и outputExists это видит', function () {
  storage.writeOutput('<p>сборка</p>');
  assert.equal(fs.readFileSync(storage.OUTPUT_PATH, 'utf8'), '<p>сборка</p>');
  assert.equal(storage.outputExists(), true);
});

test('повторная сборка заменяет предыдущий выходной файл', function () {
  storage.writeOutput('версия 1');
  storage.writeOutput('версия 2');
  assert.equal(fs.readFileSync(storage.OUTPUT_PATH, 'utf8'), 'версия 2');
  assert.deepEqual(fs.readdirSync(path.dirname(storage.OUTPUT_PATH)), ['presentation.html']);
});
