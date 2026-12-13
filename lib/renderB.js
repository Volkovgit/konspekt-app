'use strict';

// renderB — чистое преобразование обычного текста в HTML-фрагмент (правила R1–R6).
// Функция не обращается к файлам, DOM, сети и изменяемому глобальному состоянию:
// одинаковый вход всегда даёт одинаковый результат.

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function describeType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Правила:
// R1 — только строка с точным началом "# " превращается в <h1>, удаляется только префикс;
// R2 — остальные строки превращаются в <p>, порядок, пробелы и символы сохраняются;
// R3 — поддерживаются LF и CRLF, пустой документ даёт "", пустая строка даёт <p></p>;
// R4 — "&", "<", ">" остаются текстом (экранируются), а не разметкой;
// R5 — чистая функция без побочных эффектов;
// R6 — нестроковый вход вызывает TypeError без неявного приведения.
function renderB(text) {
  if (typeof text !== 'string') {
    throw new TypeError('renderB: вход должен быть строкой, получено: ' + describeType(text));
  }
  if (text === '') {
    return '';
  }
  const lines = text.split(/\r\n|\n/);
  const elements = lines.map(function (line) {
    if (line.startsWith('# ')) {
      return '<h1>' + escapeHtml(line.slice(2)) + '</h1>';
    }
    return '<p>' + escapeHtml(line) + '</p>';
  });
  return elements.join('\n');
}

module.exports = { renderB, escapeHtml };
