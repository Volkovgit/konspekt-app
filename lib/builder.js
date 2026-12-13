'use strict';

// Сборка автономной HTML-презентации из текста конспекта.
// Один и тот же сборщик используется и для предпросмотра, и для выходного файла:
// две расходящиеся реализации не допускаются.

const { renderB, escapeHtml } = require('./renderB');

class BuildError extends Error {}

function splitLines(text) {
  return text.split(/\r\n|\n/);
}

// Разбор документа на последовательные блоки: текст, разделитель «---»
// (строка ровно из трёх дефисов), ограждённые блоки кода и квиза.
// Номера строк — 1-based по всему документу.
function parseBlocks(text) {
  const lines = splitLines(text);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      const label = trimmed.slice(3).trim();
      const openLine = i + 1;
      const contentLines = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (lines[j].trim() === '```') {
          closed = true;
          break;
        }
        contentLines.push(lines[j]);
        j += 1;
      }
      if (!closed) {
        throw new BuildError(
          'Строка ' + openLine + ': незакрытый блок ' + (label === 'quiz' ? 'квиза' : 'кода') +
          ' — нет закрывающей строки «```».'
        );
      }
      if (label === 'quiz') {
        blocks.push({ type: 'quiz', openLine: openLine, content: contentLines.join('\n') });
      } else {
        blocks.push({ type: 'code', openLine: openLine, lang: label, content: contentLines.join('\n') });
      }
      i = j + 1;
      continue;
    }

    if (line === '---') {
      blocks.push({ type: 'sep' });
      i += 1;
      continue;
    }

    blocks.push({ type: 'text', line: line });
    i += 1;
  }
  return blocks;
}

// Валидация JSON квиза. Все ошибки — с номером строки открытия блока.
function validateQuiz(jsonText, openLine) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (err) {
    throw new BuildError('Квиз (строка ' + openLine + '): содержимое не является корректным JSON — ' + err.message);
  }
  const prefix = 'Квиз (строка ' + openLine + '): ';
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new BuildError(prefix + 'содержимое должно быть JSON-объектом с полями question, options, correctIndex, explanation.');
  }
  if (typeof data.question !== 'string' || data.question.length === 0) {
    throw new BuildError(prefix + 'поле question должно быть непустой строкой.');
  }
  const optionsOk = Array.isArray(data.options) && data.options.length >= 2 &&
    data.options.every(function (option) { return typeof option === 'string' && option.length > 0; });
  if (!optionsOk) {
    throw new BuildError(prefix + 'поле options должно быть массивом минимум из двух непустых строк.');
  }
  if (!Number.isInteger(data.correctIndex) || data.correctIndex < 0 || data.correctIndex >= data.options.length) {
    throw new BuildError(prefix + 'поле correctIndex должно быть целым числом от 0 до ' + (data.options.length - 1) + '.');
  }
  if (typeof data.explanation !== 'string') {
    throw new BuildError(prefix + 'поле explanation должно быть строкой.');
  }
  return {
    question: data.question,
    options: data.options,
    correctIndex: data.correctIndex,
    explanation: data.explanation,
  };
}

// Разметка квиза. Правильный ответ в HTML не раскрывается:
// он хранится только в JSON-данных для скрипта.
function quizMarkup(quiz, index) {
  const options = quiz.options.map(function (option, i) {
    return '      <label class="quiz-option"><input type="radio" name="quiz-' + index + '" value="' + i + '"> <span>' + escapeHtml(option) + '</span></label>';
  }).join('\n');
  return [
    '    <div class="quiz" data-quiz="' + index + '">',
    '      <p class="quiz-question">' + escapeHtml(quiz.question) + '</p>',
    options,
    '      <div class="quiz-actions">',
    '        <button type="button" class="quiz-check">Проверить</button>',
    '        <button type="button" class="quiz-reset" hidden>Сбросить</button>',
    '      </div>',
    '      <p class="quiz-result" hidden></p>',
    '    </div>',
  ].join('\n');
}

// Рендер одного сегмента (будущего слайда). Текстовые строки обрабатываются
// renderB (правила раздела 4), код-блоки выводятся как <pre><code>,
// квизы — интерактивной разметкой. Порядок блоков сохраняется.
function renderSegment(segment, collector) {
  const parts = [];
  let textLines = [];
  const flushText = function () {
    if (textLines.length > 0) {
      parts.push(renderB(textLines.join('\n')));
      textLines = [];
    }
  };
  segment.forEach(function (block) {
    if (block.type === 'text') {
      textLines.push(block.line);
      return;
    }
    flushText();
    if (block.type === 'code') {
      parts.push('<pre><code>' + escapeHtml(block.content) + '</code></pre>');
      return;
    }
    if (block.type === 'quiz') {
      const quiz = validateQuiz(block.content, block.openLine);
      parts.push(quizMarkup(quiz, collector.quizCount));
      collector.quizzes.push({
        correctIndex: quiz.correctIndex,
        options: quiz.options,
        explanation: quiz.explanation,
      });
      collector.quizCount += 1;
    }
  });
  flushText();
  return parts.join('\n');
}

const PRESENTATION_CSS = [
  ':root {',
  '  color-scheme: light;',
  '  --bg: #f2f4f7; --panel: #ffffff; --text: #1c2430; --muted: #5b6675;',
  '  --border: #d7dce3; --accent: #2f6fed; --accent-contrast: #ffffff; --code-bg: #eef1f5;',
  '  --ok-bg: #e6f6e9; --ok-border: #2e9e57; --ok-text: #1d6e3b;',
  '  --err-bg: #fdeaea; --err-border: #cf4b43; --err-text: #a03a34;',
  '}',
  'html[data-theme="dark"] {',
  '  color-scheme: dark;',
  '  --bg: #12161d; --panel: #1a2029; --text: #e8ecf2; --muted: #9aa5b4;',
  '  --border: #2b333f; --accent: #5c9bff; --accent-contrast: #0d1420; --code-bg: #232a35;',
  '  --ok-bg: #17301f; --ok-border: #3ba763; --ok-text: #8fd6a4;',
  '  --err-bg: #341c1c; --err-border: #c25850; --err-text: #eba9a4;',
  '}',
  '* { box-sizing: border-box; }',
  '[hidden] { display: none !important; }',
  'html, body { height: 100%; }',
  'body {',
  '  margin: 0; background: var(--bg); color: var(--text);',
  '  font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;',
  '  display: flex; flex-direction: column;',
  '}',
  '.topbar {',
  '  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;',
  '  padding: 10px 16px; background: var(--panel); border-bottom: 1px solid var(--border);',
  '}',
  '.topbar .spacer { flex: 1; }',
  '.topbar .hint { color: var(--muted); font-size: 0.9em; }',
  'button {',
  '  font: inherit; padding: 8px 16px; border-radius: 8px;',
  '  border: 1px solid var(--border); background: var(--panel); color: var(--text); cursor: pointer;',
  '}',
  'button:disabled { opacity: 0.45; cursor: default; }',
  'button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }',
  'input[type="radio"] { accent-color: var(--accent); }',
  '#counter { color: var(--muted); font-variant-numeric: tabular-nums; }',
  '#slide-area { flex: 1; overflow: auto; padding: 24px; }',
  '.slide {',
  '  max-width: 960px; margin: 0 auto; background: var(--panel);',
  '  border: 1px solid var(--border); border-radius: 12px; padding: 28px 32px; min-height: 60vh;',
  '}',
  '.slide:focus { outline: none; }',
  '.slide h1 { margin: 0 0 16px; font-size: 1.7em; line-height: 1.3; }',
  '.slide p { margin: 0 0 12px; white-space: pre-wrap; overflow-wrap: break-word; }',
  '.slide pre {',
  '  margin: 0 0 12px; padding: 12px 14px; background: var(--code-bg);',
  '  border: 1px solid var(--border); border-radius: 8px; overflow: auto;',
  '}',
  '.slide pre code {',
  '  font-family: ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace;',
  '  font-size: 0.95em; white-space: pre;',
  '}',
  '.quiz {',
  '  border: 1px solid var(--border); border-radius: 10px; background: var(--bg);',
  '  padding: 14px 16px; margin: 0 0 12px;',
  '}',
  '.quiz-question { font-weight: 600; margin: 0 0 8px; }',
  '.quiz-option {',
  '  display: flex; align-items: flex-start; gap: 8px;',
  '  padding: 6px 8px; border-radius: 6px; cursor: pointer;',
  '}',
  '.quiz-option.is-correct { background: var(--ok-bg); outline: 1px solid var(--ok-border); }',
  '.quiz-option.is-wrong { background: var(--err-bg); outline: 1px solid var(--err-border); }',
  '.quiz-actions { display: flex; gap: 8px; margin-top: 10px; }',
  '.quiz-result { margin: 10px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--code-bg); }',
  '.quiz-result.hint { color: var(--muted); }',
  '.quiz-result.correct { background: var(--ok-bg); border: 1px solid var(--ok-border); color: var(--ok-text); }',
  '.quiz-result.wrong { background: var(--err-bg); border: 1px solid var(--err-border); color: var(--err-text); }',
  '.no-slides { text-align: center; color: var(--muted); margin-top: 40px; }',
  '@media (max-width: 640px) {',
  '  #slide-area { padding: 12px; }',
  '  .slide { padding: 18px 16px; border-radius: 10px; min-height: 40vh; }',
  '  .topbar { padding: 8px 10px; gap: 8px; }',
  '  .topbar .hint { display: none; }',
  '  button { padding: 7px 12px; }',
  '}',
].join('\n');

// Скрипт оболочки презентации: навигация и квизы. Это код приложения,
// текст конспекта в него не встраивается (только через безопасные данные).
const SHELL_JS = [
  "(function () {",
  "  'use strict';",
  "  var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));",
  "  var area = document.getElementById('slide-area');",
  "  var counter = document.getElementById('counter');",
  "  var prevBtn = document.getElementById('btn-prev');",
  "  var nextBtn = document.getElementById('btn-next');",
  "  var nav = document.getElementById('nav');",
  "  var current = 0;",
  "",
  "  function show(i) {",
  "    if (slides.length === 0) { return; }",
  "    current = Math.max(0, Math.min(slides.length - 1, i));",
  "    slides.forEach(function (s, idx) { s.hidden = idx !== current; });",
  "    counter.textContent = (current + 1) + ' / ' + slides.length;",
  "    prevBtn.disabled = current === 0;",
  "    nextBtn.disabled = current === slides.length - 1;",
  "    if (area) { area.scrollTop = 0; }",
  "  }",
  "",
  "  prevBtn.addEventListener('click', function () { show(current - 1); slides[current].focus({ preventScroll: true }); });",
  "  nextBtn.addEventListener('click', function () { show(current + 1); slides[current].focus({ preventScroll: true }); });",
  "",
  "  // Стрелки переключают слайды, но не перехватывают ввод в полях, кнопках и квизах.",
  "  document.addEventListener('keydown', function (e) {",
  "    if (e.altKey || e.ctrlKey || e.metaKey) { return; }",
  "    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') { return; }",
  "    var t = e.target;",
  "    if (t && typeof t.closest === 'function' && t.closest('input, textarea, select, button, .quiz')) { return; }",
  "    e.preventDefault();",
  "    show(e.key === 'ArrowLeft' ? current - 1 : current + 1);",
  "  });",
  "",
  "  var quizDataEl = document.getElementById('quiz-data');",
  "  var quizzes = [];",
  "  if (quizDataEl) {",
  "    try { quizzes = JSON.parse(quizDataEl.textContent) || []; } catch (err) { quizzes = []; }",
  "  }",
  "  quizzes.forEach(function (q, qi) {",
  "    var root = document.querySelector('[data-quiz=\"' + qi + '\"]');",
  "    if (!root) { return; }",
  "    var radios = Array.prototype.slice.call(root.querySelectorAll('input[type=\"radio\"]'));",
  "    var labels = Array.prototype.slice.call(root.querySelectorAll('.quiz-option'));",
  "    var checkBtn = root.querySelector('.quiz-check');",
  "    var resetBtn = root.querySelector('.quiz-reset');",
  "    var result = root.querySelector('.quiz-result');",
  "    if (!checkBtn || !resetBtn || !result || radios.length === 0) { return; }",
  "    checkBtn.addEventListener('click', function () {",
  "      var chosen = -1;",
  "      for (var i = 0; i < radios.length; i += 1) { if (radios[i].checked) { chosen = i; break; } }",
  "      result.className = 'quiz-result';",
  "      result.hidden = false;",
  "      if (chosen === -1) {",
  "        result.classList.add('hint');",
  "        result.textContent = 'Выберите вариант и нажмите «Проверить».';",
  "        return;",
  "      }",
  "      radios.forEach(function (r) { r.disabled = true; });",
  "      labels[q.correctIndex].classList.add('is-correct');",
  "      var ok = chosen === q.correctIndex;",
  "      if (!ok) { labels[chosen].classList.add('is-wrong'); }",
  "      result.classList.add(ok ? 'correct' : 'wrong');",
  "      result.textContent = (ok ? 'Верно. ' : 'Неверно. ') + 'Правильный ответ: ' + q.options[q.correctIndex] + (q.explanation ? ' — ' + q.explanation : '');",
  "      checkBtn.disabled = true;",
  "      resetBtn.hidden = false;",
  "    });",
  "    resetBtn.addEventListener('click', function () {",
  "      radios.forEach(function (r) { r.checked = false; r.disabled = false; });",
  "      labels.forEach(function (l) { l.classList.remove('is-correct'); l.classList.remove('is-wrong'); });",
  "      result.className = 'quiz-result';",
  "      result.hidden = true;",
  "      result.textContent = '';",
  "      checkBtn.disabled = false;",
  "      resetBtn.hidden = true;",
  "    });",
  "  });",
  "",
  "  if (slides.length === 0) {",
  "    nav.hidden = true;",
  "    var msg = document.createElement('p');",
  "    msg.className = 'no-slides';",
  "    msg.textContent = 'Нет слайдов';",
  "    if (area) { area.appendChild(msg); }",
  "  } else {",
  "    show(0);",
  "  }",
  "})();",
].join('\n');

function renderDocument(slideHtmls, quizzes, theme) {
  const allHtml = slideHtmls.join('\n');
  const titleMatch = allHtml.match(/<h1>([\s\S]*?)<\/h1>/);
  const title = titleMatch ? titleMatch[1] : 'Презентация';
  const sections = slideHtmls.map(function (content) {
    return '  <section class="slide" tabindex="-1">\n' + content + '\n  </section>';
  }).join('\n');
  // Безопасная сериализация: "<" экранируется, чтобы содержимое не могло
  // закрыть тег script или открыть комментарий.
  const quizJson = JSON.stringify(quizzes).replace(/</g, '\\u003c');
  return [
    '<!DOCTYPE html>',
    '<html lang="ru" data-theme="' + theme + '">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + title + '</title>',
    '<style>',
    PRESENTATION_CSS,
    '</style>',
    '</head>',
    '<body>',
    '<header class="topbar" id="nav">',
    '  <button type="button" id="btn-prev">Назад</button>',
    '  <button type="button" id="btn-next">Далее</button>',
    '  <span id="counter"></span>',
    '  <span class="spacer"></span>',
    '  <span class="hint">Стрелки ← → переключают слайды</span>',
    '</header>',
    '<main id="slide-area">',
    sections,
    '</main>',
    '<script type="application/json" id="quiz-data">' + quizJson + '</script>',
    '<script>',
    SHELL_JS,
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
}

// Основная точка входа сборщика. Ошибки (незакрытые блоки, некорректный квиз,
// отсутствие слайдов) выбрасываются как BuildError с понятным сообщением;
// при ошибке вызывающий код не записывает выходной файл, поэтому последняя
// успешная сборка не затирается.
function buildPresentation(text, theme) {
  if (typeof text !== 'string') {
    throw new BuildError('Текст конспекта должен быть строкой.');
  }
  if (theme !== 'light' && theme !== 'dark') {
    throw new BuildError('Тема должна быть "light" или "dark".');
  }

  const blocks = parseBlocks(text);

  // Разбиение на сегменты по разделителям.
  const segments = [];
  let current = [];
  blocks.forEach(function (block) {
    if (block.type === 'sep') {
      segments.push(current);
      current = [];
    } else {
      current.push(block);
    }
  });
  segments.push(current);

  // Сегмент создаёт слайд, только если в нём есть непробельное содержимое.
  const hasContent = function (seg) {
    return seg.some(function (block) {
      return block.type !== 'text' || block.line.trim() !== '';
    });
  };
  const slideSegments = segments.filter(hasContent);
  if (slideSegments.length === 0) {
    throw new BuildError('Нет слайдов');
  }

  const collector = { quizCount: 0, quizzes: [] };
  const slideHtmls = slideSegments.map(function (seg) {
    return renderSegment(seg, collector);
  });

  const html = renderDocument(slideHtmls, collector.quizzes, theme);
  return { html: html, slideCount: slideHtmls.length, quizCount: collector.quizCount };
}

module.exports = { buildPresentation, BuildError };
