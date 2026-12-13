'use strict';

// Юнит-тесты чистой функции renderB: правила R1–R6 из раздела 4 ТЗ.
// Таблица «точные ожидания» проверяется посимвольно.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderB, escapeHtml } = require('../../lib/renderB');

// Таблица точных ожиданий из спецификации (13 строк).
const specCases = [
  ['# Тема', '<h1>Тема</h1>'],
  ['#Тема', '<p>#Тема</p>'],
  ['## Тема', '<p>## Тема</p>'],
  [' # Тема', '<p> # Тема</p>'],
  ['# ', '<h1></h1>'],
  ['  текст  ', '<p>  текст  </p>'],
  ['', ''],
  ['А\nБ', '<p>А</p>\n<p>Б</p>'],
  ['А\r\nБ', '<p>А</p>\n<p>Б</p>'],
  ['А\n\nБ', '<p>А</p>\n<p></p>\n<p>Б</p>'],
  ['А\n', '<p>А</p>\n<p></p>'],
  ['<b>важно</b> &', '<p>&lt;b&gt;важно&lt;/b&gt; &amp;</p>'],
  ['&lt;', '<p>&amp;lt;</p>'],
];

specCases.forEach(function (pair) {
  test('точное ожидание ТЗ: ' + JSON.stringify(pair[0]) + ' → ' + JSON.stringify(pair[1]), function () {
    assert.equal(renderB(pair[0]), pair[1]);
  });
});

test('R6: нестроковый вход (42, null, undefined, {}, []) даёт TypeError', function () {
  [42, null, undefined, {}, []].forEach(function (value) {
    assert.throws(function () { renderB(value); }, TypeError, 'вход: ' + String(value));
  });
});

test('R6: объект-обёртка new String() тоже отвергается без приведения', function () {
  assert.throws(function () { renderB(new String('А')); }, TypeError);
});

test('R6: сообщение TypeError называет тип входа', function () {
  assert.throws(function () { renderB(42); }, function (err) {
    assert.match(err.message, /number/);
    return true;
  });
});

test('R5: одинаковый вход даёт одинаковый результат', function () {
  assert.equal(renderB('А\nБ'), renderB('А\nБ'));
});

test('R3: завершающий CRLF создаёт последнюю пустую строку', function () {
  assert.equal(renderB('А\r\n'), '<p>А</p>\n<p></p>');
});

test('R1: спецсимволы внутри заголовка экранируются', function () {
  assert.equal(renderB('# A&B<c>'), '<h1>A&amp;B&lt;c&gt;</h1>');
});

test('элементы соединяются одним LF, без хвостового перевода строки', function () {
  const html = renderB('А\nБ\nВ');
  assert.ok(!html.endsWith('\n'));
  assert.equal(html.split('\n').length, 3);
});

test('escapeHtml экранирует &, <, > и ничего больше', function () {
  assert.equal(escapeHtml('a & b < c > d "e" \'f\''), 'a &amp; b &lt; c &gt; d "e" \'f\'');
});
