'use strict';

// Статические (контрактные) проверки собранного файла presentation.html:
// самодостаточность (работа без сервера, интернета и внешних ресурсов),
// обязательная разметка и корректная кодировка.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPresentation } = require('../../lib/builder');

const DOC = [
  '# Демонстрация',
  'Абзац с <тегами> и &',
  '---',
  '```js',
  'let n = 42;',
  '```',
  '---',
  '```quiz',
  '{"question":"Сколько будет 2×2?","options":["3","4","5"],"correctIndex":1,"explanation":"Таблица умножения."}',
  '```',
].join('\n');

const html = buildPresentation(DOC, 'light').html;

test('файл начинается с <!DOCTYPE html> и имеет lang="ru"', function () {
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<html lang="ru"'));
});

test('кодировка и viewport объявлены', function () {
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(html.includes('name="viewport"'));
});

test('файл корректно кодируется и декодируется как UTF-8', function () {
  assert.equal(Buffer.from(html, 'utf8').toString('utf8'), html);
  assert.ok(html.includes('Демонстрация'));
  assert.ok(html.includes('2×2'), 'многобайтовые символы не искажаются');
});

test('нет внешних ресурсов: ссылок в src/href, CSS url(), @import, подключаемых скриптов и стилей', function () {
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешняя ссылка в src/href');
  assert.ok(!/url\(\s*["']?(?:https?:)?\/\//i.test(html), 'внешний ресурс в CSS url()');
  assert.ok(!/@import/i.test(html));
  assert.ok(!/<script\b[^>]*\bsrc\s*=/i.test(html), 'подключаемый внешний скрипт');
  assert.ok(!/<link\b[^>]*\bhref\s*=/i.test(html), 'подключаемый внешний стиль');
});

test('все стили и скрипты встроены в файл', function () {
  assert.ok(html.includes('<style>'));
  assert.ok(html.includes('<script>'));
});

test('разметка навигации, счётчика и области слайдов присутствует', function () {
  assert.ok(html.includes('id="btn-prev"'));
  assert.ok(html.includes('id="btn-next"'));
  assert.ok(html.includes('id="counter"'));
  assert.ok(html.includes('id="slide-area"'));
  assert.ok(html.includes('Стрелки ← → переключают слайды'));
});

test('число section.slide совпадает с числом слайдов документа', function () {
  const sections = html.match(/<section class="slide"/g).length;
  assert.equal(sections, 3);
});

test('CRLF', function () {
  const result = buildPresentation('# Первый\r\n---\r\n# Второй', 'light');
  assert.equal(result.slideCount, 2);
  assert.match(result.html, /<h1>Первый<\/h1>[\s\S]*<\/section>\s*<section class="slide"[^>]*>[\s\S]*<h1>Второй<\/h1>/);
});

test('данные квиза — корректный JSON в скрипте с type="application/json"', function () {
  const m = html.match(/<script type="application\/json" id="quiz-data">([\s\S]*?)<\/script>/);
  assert.ok(m, 'нет скрипта quiz-data');
  const data = JSON.parse(m[1]);
  assert.equal(data.length, 1);
  assert.equal(data[0].correctIndex, 1);
  assert.deepEqual(data[0].options, ['3', '4', '5']);
});

test('и тёмная сборка отличается только оформлением', function () {
  const dark = buildPresentation(DOC, 'dark').html;
  assert.ok(dark.includes('data-theme="dark"'));
  // Разметка слайдов идентична — разница только в теме и цветовых переменных.
  const lightArea = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const darkArea = dark.slice(dark.indexOf('<main'), dark.indexOf('</main>'));
  assert.equal(lightArea, darkArea);
});
