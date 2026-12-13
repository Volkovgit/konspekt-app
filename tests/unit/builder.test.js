'use strict';

// Юнит-тесты сборщика buildPresentation: разбиение на слайды,
// код-блоки, квизы, оформление и защита от HTML/JS из конспекта.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPresentation, BuildError } = require('../../lib/builder');

const VALID_QUIZ = JSON.stringify({
  question: 'Столица Франции?',
  options: ['Лондон', 'Париж', 'Берлин'],
  correctIndex: 1,
  explanation: 'Париж — столица Франции.',
});

function slideAreaOf(html) {
  const start = html.indexOf('<main id="slide-area">');
  const end = html.indexOf('</main>');
  return html.slice(start, end);
}

// --- Слайды и разделители ---

test('документ без разделителей даёт один слайд', function () {
  assert.equal(buildPresentation('# А\nБ', 'light').slideCount, 1);
});

test('один разделитель даёт два слайда', function () {
  assert.equal(buildPresentation('# А\n---\n# Б', 'light').slideCount, 2);
});

test('начальные и конечные разделители не создают пустых слайдов', function () {
  assert.equal(buildPresentation('---\n# А\n---', 'light').slideCount, 1);
});

test('соседние разделители не создают пустых слайдов', function () {
  assert.equal(buildPresentation('# А\n---\n---\n# Б', 'light').slideCount, 2);
});

test('сегмент из одних пробельных строк не создаёт слайд', function () {
  const built = buildPresentation('# А\n---\n   \n\n---\n# Б', 'light');
  assert.equal(built.slideCount, 2);
});

test('пустые строки внутри непустого слайда сохраняются', function () {
  const built = buildPresentation('# А\n\nБ', 'light');
  assert.ok(built.html.includes('<p></p>'));
});

test('пустой документ даёт ошибку «Нет слайдов» без фиктивного слайда', function () {
  assert.throws(function () { buildPresentation('', 'light'); }, /Нет слайдов/);
});

test('документ из одних разделителей тоже даёт «Нет слайдов»', function () {
  assert.throws(function () { buildPresentation('---\n---', 'light'); }, /Нет слайдов/);
});

test('ошибка «Нет слайдов» — это BuildError', function () {
  assert.throws(function () { buildPresentation('', 'light'); }, BuildError);
});

test('порядок блоков сохраняется: заголовок, абзац, код, квиз', function () {
  const built = buildPresentation(
    '# Заголовок\nАбзац\n```\nкод\n```\n```quiz\n' + VALID_QUIZ + '\n```', 'light');
  const area = slideAreaOf(built.html);
  const iH1 = area.indexOf('<h1>');
  const iP = area.indexOf('<p>');
  const iPre = area.indexOf('<pre>');
  const iQuiz = area.indexOf('<div class="quiz"');
  assert.ok(iH1 < iP && iP < iPre && iPre < iQuiz, 'порядок нарушен');
});

// --- Код-блоки ---

test('код-блок выводится как <pre><code>, «---» внутри кода не делит слайды', function () {
  const built = buildPresentation('# А\n```js\nlet a = 1;\n---\nlet b = 2;\n```', 'light');
  assert.equal(built.slideCount, 1);
  assert.ok(built.html.includes('<pre><code>let a = 1;\n---\nlet b = 2;</code></pre>'));
});

test('HTML-подобные символы в коде экранируются', function () {
  const built = buildPresentation('```\n<script>alert(1)</script>\n```', 'light');
  assert.ok(built.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!slideAreaOf(built.html).includes('<script>'));
});

test('метка языка не попадает в вывод как абзац', function () {
  const built = buildPresentation('```python\nprint(1)\n```', 'light');
  assert.ok(built.html.includes('<pre><code>print(1)</code></pre>'));
  assert.ok(!built.html.includes('<p>python</p>'));
});

test('пробелы и переводы строк внутри кода сохраняются буквально', function () {
  const built = buildPresentation('```\n  отступ\n\nследующая\n```', 'light');
  assert.ok(built.html.includes('<pre><code>  отступ\n\nследующая</code></pre>'));
});

test('незакрытый код-блок: ошибка с номером строки открытия', function () {
  const doc = '# А\nтекст\n```\nкод без закрытия\n';
  assert.throws(function () { buildPresentation(doc, 'light'); }, function (err) {
    assert.ok(err instanceof BuildError);
    assert.match(err.message, /Строка 3/);
    assert.match(err.message, /незакрытый блок кода/);
    return true;
  });
});

test('незакрытый блок квиза: ошибка с номером строки открытия', function () {
  const doc = '# А\n```quiz\n' + VALID_QUIZ + '\n';
  assert.throws(function () { buildPresentation(doc, 'light'); }, function (err) {
    assert.match(err.message, /Строка 2/);
    assert.match(err.message, /квиза/);
    return true;
  });
});

// --- Квизы ---

test('валидный квиз даёт разметку с кнопками «Проверить» и «Сбросить»', function () {
  const built = buildPresentation('# А\n```quiz\n' + VALID_QUIZ + '\n```', 'light');
  assert.equal(built.quizCount, 1);
  assert.ok(built.html.includes('>Проверить</button>'));
  assert.ok(built.html.includes('>Сбросить</button>'));
  assert.ok(built.html.includes('data-quiz="0"'));
  assert.equal((built.html.match(/<input type="radio"/g) || []).length, 3);
});

test('правильный ответ не раскрывается в разметке слайда', function () {
  const built = buildPresentation('```quiz\n' + VALID_QUIZ + '\n```', 'light');
  const area = slideAreaOf(built.html);
  assert.ok(!area.includes('checked'), 'вариант уже отмечен');
  assert.ok(!area.includes('is-correct'), 'правильный вариант уже подсвечен');
  assert.ok(!area.includes('is-wrong'));
});

test('данные квиза попадают в JSON-скрипт с безопасной сериализацией', function () {
  const built = buildPresentation('```quiz\n' + VALID_QUIZ + '\n```', 'light');
  const m = built.html.match(/<script type="application\/json" id="quiz-data">([\s\S]*?)<\/script>/);
  assert.ok(m, 'нет скрипта quiz-data');
  const data = JSON.parse(m[1]);
  assert.deepEqual(data, [
    { correctIndex: 1, options: ['Лондон', 'Париж', 'Берлин'], explanation: 'Париж — столица Франции.' },
  ]);
});

test('квиз: некорректный JSON — ошибка с номером строки', function () {
  const doc = '# А\n```quiz\n{битый json}\n```';
  assert.throws(function () { buildPresentation(doc, 'light'); }, function (err) {
    assert.match(err.message, /Квиз \(строка 2\)/);
    assert.match(err.message, /JSON/);
    return true;
  });
});

test('квиз: один вариант ответа — ошибка валидации', function () {
  const bad = JSON.stringify({ question: 'Q', options: ['один'], correctIndex: 0, explanation: '' });
  assert.throws(function () { buildPresentation('```quiz\n' + bad + '\n```', 'light'); }, /минимум из двух/);
});

test('квиз: correctIndex вне диапазона — ошибка валидации', function () {
  const bad = JSON.stringify({ question: 'Q', options: ['а', 'б'], correctIndex: 2, explanation: '' });
  assert.throws(function () { buildPresentation('```quiz\n' + bad + '\n```', 'light'); }, /correctIndex/);
});

test('квиз: дробный correctIndex — ошибка валидации', function () {
  const bad = JSON.stringify({ question: 'Q', options: ['а', 'б'], correctIndex: 0.5, explanation: '' });
  assert.throws(function () { buildPresentation('```quiz\n' + bad + '\n```', 'light'); }, /correctIndex/);
});

test('квиз: пустой question — ошибка валидации', function () {
  const bad = JSON.stringify({ question: '', options: ['а', 'б'], correctIndex: 0, explanation: '' });
  assert.throws(function () { buildPresentation('```quiz\n' + bad + '\n```', 'light'); }, /question/);
});

test('квиз: explanation не строка — ошибка валидации', function () {
  const bad = JSON.stringify({ question: 'Q', options: ['а', 'б'], correctIndex: 0, explanation: 42 });
  assert.throws(function () { buildPresentation('```quiz\n' + bad + '\n```', 'light'); }, /explanation/);
});

const invalidQuizzes = [
  ['содержимое null', null, /JSON-объектом/],
  ['содержимое массив', [], /JSON-объектом/],
  ['question не строка', { question: 42, options: ['а', 'б'], correctIndex: 0, explanation: '' }, /question/],
  ['options не массив', { question: 'Q', options: 'а,б', correctIndex: 0, explanation: '' }, /options/],
  ['пустой вариант ответа', { question: 'Q', options: ['', 'б'], correctIndex: 0, explanation: '' }, /options/],
  ['вариант ответа не строка', { question: 'Q', options: ['а', 42], correctIndex: 0, explanation: '' }, /options/],
  ['отрицательный correctIndex', { question: 'Q', options: ['а', 'б'], correctIndex: -1, explanation: '' }, /correctIndex/],
  ['поле explanation отсутствует', { question: 'Q', options: ['а', 'б'], correctIndex: 0 }, /explanation/],
];

invalidQuizzes.forEach(function (item) {
  test('квиз: ' + item[0] + ' — ошибка валидации', function () {
    const bad = JSON.stringify(item[1]);
    assert.throws(function () { buildPresentation('```quiz\n' + bad + '\n```', 'light'); }, item[2]);
  });
});

test('два квиза получают независимые группы ответов и сохраняют порядок данных', function () {
  const first = JSON.stringify({ question: 'Первый?', options: ['а', 'б'], correctIndex: 0, explanation: 'А' });
  const second = JSON.stringify({ question: 'Второй?', options: ['в', 'г'], correctIndex: 1, explanation: 'Г' });
  const built = buildPresentation('```quiz\n' + first + '\n```\n---\n```quiz\n' + second + '\n```', 'light');
  assert.equal(built.quizCount, 2);
  assert.ok(built.html.includes('name="quiz-0"'));
  assert.ok(built.html.includes('name="quiz-1"'));
  const m = built.html.match(/<script type="application\/json" id="quiz-data">([\s\S]*?)<\/script>/);
  const data = JSON.parse(m[1]);
  assert.deepEqual(data.map(function (quiz) { return quiz.correctIndex; }), [0, 1]);
});

test('«</script>» в данных квиза не разрывает JSON-скрипт, а в разметке экранируется', function () {
  const tricky = JSON.stringify({
    question: '</script><script>alert(1)</script>',
    options: ['</script><script>alert(2)</script>', 'б'],
    correctIndex: 0,
    explanation: 'x',
  });
  const built = buildPresentation('```quiz\n' + tricky + '\n```', 'light');
  // В quiz-data попадают options/correctIndex/explanation; «<» заменяется
  // на \u003c, поэтому последовательность «</script>» в скрипте не возникает.
  assert.ok(built.html.includes('\\u003c/script>'), 'сериализация не экранирует «<»');
  const m = built.html.match(/<script type="application\/json" id="quiz-data">([\s\S]*?)<\/script>/);
  const data = JSON.parse(m[1]);
  assert.equal(data.length, 1, 'JSON-данные должны читаться без потерь');
  assert.equal(data[0].options[0], '</script><script>alert(2)</script>');
  // В разметке слайда вопрос показывается как экранированный текст, не как элемент.
  const area = slideAreaOf(built.html);
  assert.ok(area.includes('&lt;/script&gt;'));
  assert.ok(!area.includes('<script>alert'), 'вопрос исполнился как скрипт');
});

// --- Оформление и границы входа ---

test('тема попадает в data-theme; недопустимая тема и нестроковый текст — ошибки', function () {
  assert.ok(buildPresentation('# А', 'dark').html.includes('<html lang="ru" data-theme="dark">'));
  assert.throws(function () { buildPresentation('# А', 'blue'); }, BuildError);
  assert.throws(function () { buildPresentation(42, 'light'); }, BuildError);
});

test('готовый файл содержит обязательные элементы оболочки', function () {
  const built = buildPresentation('# Тема\nТекст\n---\n# Второй', 'light');
  [
    '<!DOCTYPE html>',
    '<html lang="ru"',
    '<meta charset="utf-8">',
    'name="viewport"',
    '<style>',
    '<script>',
    'id="btn-prev"', '>Назад<',
    'id="btn-next"', '>Далее<',
    'id="counter"',
  ].forEach(function (marker) {
    assert.ok(built.html.includes(marker), 'нет маркера: ' + marker);
  });
  assert.equal(built.slideCount, 2);
});

test('заголовок документа берётся из первого h1', function () {
  const built = buildPresentation('# Моя тема\nтекст', 'light');
  assert.ok(built.html.includes('<title>Моя тема</title>'));
});

test('без h1 документ получает безопасный заголовок по умолчанию', function () {
  const built = buildPresentation('Обычный текст', 'light');
  assert.ok(built.html.includes('<title>Презентация</title>'));
});

test('спецсимволы первого h1 экранируются и в заголовке документа', function () {
  const built = buildPresentation('# A&B <C>', 'light');
  assert.ok(built.html.includes('<title>A&amp;B &lt;C&gt;</title>'));
});

test('HTML и JS из конспекта не исполняются: текст экранируется', function () {
  const built = buildPresentation(
    '# А\n<script>window.__xss=1</script>\n<img src=x onerror=window.__img=1>', 'light');
  const area = slideAreaOf(built.html);
  assert.ok(area.includes('&lt;script&gt;window.__xss=1&lt;/script&gt;'));
  assert.ok(!area.includes('<script>window.__xss'));
  assert.ok(!area.includes('<img'));
});

test('число section.slide совпадает со счётчиком слайдов', function () {
  const built = buildPresentation('# А\n---\nБ\n---\nВ\n---\nГ', 'light');
  const sections = built.html.match(/<section class="slide"/g).length;
  assert.equal(sections, built.slideCount);
  assert.equal(sections, 4);
});
