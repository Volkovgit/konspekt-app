'use strict';

// Локальный сервер приложения «Конспект в HTML-презентация».
// Только встроенные модули Node.js, слушает 127.0.0.1, внешних зависимостей нет.

const http = require('http');
const fs = require('fs');
const path = require('path');

const storage = require('./lib/storage');
const { buildPresentation } = require('./lib/builder');

const HOST = '127.0.0.1';
// Порт можно переопределить переменной окружения KONSPEKT_PORT
// (используется автотестами); при обычном запуске — 3000.
const PORT = Number(process.env.KONSPEKT_PORT) || 3000;
// Технический предел размера HTTP-запроса; документирован в README,
// при превышении клиент получает явную ошибку (HTTP 413).
const MAX_BODY_BYTES = 5 * 1024 * 1024;

const PUBLIC_DIR = path.join(__dirname, 'public');

// Белый список статических путей. Произвольные файлы компьютера через HTTP
// недоступны, путь запроса никогда не превращается в путь файловой системы.
const STATIC_FILES = {
  '/': { filePath: path.join(PUBLIC_DIR, 'index.html'), contentType: 'text/html; charset=utf-8' },
  '/index.html': { filePath: path.join(PUBLIC_DIR, 'index.html'), contentType: 'text/html; charset=utf-8' },
  '/styles.css': { filePath: path.join(PUBLIC_DIR, 'styles.css'), contentType: 'text/css; charset=utf-8' },
  '/app.js': { filePath: path.join(PUBLIC_DIR, 'app.js'), contentType: 'text/javascript; charset=utf-8' },
  '/editor.js': { filePath: path.join(PUBLIC_DIR, 'editor.js'), contentType: 'text/javascript; charset=utf-8' },
  '/output/presentation.html': { filePath: storage.OUTPUT_PATH, contentType: 'text/html; charset=utf-8' },
};

storage.ensureDirs();

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, statusCode, message) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(message),
    'Cache-Control': 'no-store',
  });
  res.end(message);
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', function (chunk) {
      if (tooLarge) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (tooLarge) {
        reject(httpError(413, 'Размер запроса превышает технический лимит ' +
          Math.round(MAX_BODY_BYTES / (1024 * 1024)) + ' МБ. Уменьшите конспект или разбейте его на части.'));
        return;
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (err) {
      reject(err);
    });
  });
}

// Разбор и валидация JSON-тела { text, theme }.
function parseDraftBody(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw httpError(400, 'Тело запроса не является корректным JSON.');
  }
  if (
    !parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    typeof parsed.text !== 'string' ||
    (parsed.theme !== 'light' && parsed.theme !== 'dark')
  ) {
    throw httpError(400, 'Ожидается JSON-объект с полями text (строка) и theme ("light" или "dark").');
  }
  return { text: parsed.text, theme: parsed.theme };
}

function serveStatic(res, entry) {
  let content;
  try {
    content = fs.readFileSync(entry.filePath);
  } catch (err) {
    if (entry.filePath === storage.OUTPUT_PATH) {
      sendText(res, 404, 'Собранная презентация ещё не создана. Нажмите «Собрать HTML» в редакторе.');
    } else {
      sendText(res, 404, 'Файл не найден.');
    }
    return;
  }
  res.writeHead(200, {
    'Content-Type': entry.contentType,
    'Content-Length': content.length,
    'Cache-Control': 'no-store',
  });
  res.end(content);
}

function handleGetDraft(res) {
  const result = storage.readDraft();
  sendJson(res, 200, {
    status: result.status, // missing | ok | corrupted | error
    draft: result.draft || null,
    message: result.message || null,
    outputExists: storage.outputExists(),
  });
}

// Сохранение и сборка обрабатываются последовательно: операции с файлами
// синхронные и выполняются до завершения внутри одного обработчика,
// поэтому запросы не накладываются друг на друга и не дают перемешанных данных.
function handlePutDraft(req, res) {
  return readBody(req).then(function (raw) {
    const draft = parseDraftBody(raw);
    try {
      storage.writeDraft(draft.text, draft.theme);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
      return;
    }
    sendJson(res, 200, { ok: true });
  });
}

// Предпросмотр: только вычисление HTML в памяти. Файлы не записываются,
// черновик не сохраняется, последняя сборка не меняется.
function handlePreview(req, res) {
  return readBody(req).then(function (raw) {
    const draft = parseDraftBody(raw);
    try {
      const built = buildPresentation(draft.text, draft.theme);
      sendJson(res, 200, { ok: true, html: built.html });
    } catch (err) {
      sendJson(res, 200, { ok: false, error: err.message });
    }
  });
}

// Сборка читает сохранённый черновик (не текст из редактора). Ошибка
// преобразования не затирает последнюю успешную сборку: файл пишется
// только после полного успешного построения HTML.
function handleBuild(req, res) {
  return readBody(req).then(function () {
    const draftState = storage.readDraft();
    if (draftState.status === 'missing') {
      sendJson(res, 200, {
        ok: false,
        error: 'Черновик ещё не сохранён. Перед сборкой сохраните его кнопкой «Сохранить черновик».',
      });
      return;
    }
    if (draftState.status === 'corrupted' || draftState.status === 'error') {
      sendJson(res, 200, { ok: false, error: draftState.message });
      return;
    }
    try {
      const built = buildPresentation(draftState.draft.text, draftState.draft.theme);
      storage.writeOutput(built.html);
      sendJson(res, 200, { ok: true, path: 'output/presentation.html', slideCount: built.slideCount });
    } catch (err) {
      sendJson(res, 200, { ok: false, error: err.message });
    }
  });
}

const server = http.createServer(function (req, res) {
  const pathname = (req.url || '/').split('?')[0];
  Promise.resolve()
    .then(function () {
      if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(STATIC_FILES, pathname)) {
        serveStatic(res, STATIC_FILES[pathname]);
        return;
      }
      if (pathname === '/api/draft') {
        if (req.method === 'GET') { handleGetDraft(res); return; }
        if (req.method === 'PUT') { return handlePutDraft(req, res); }
        sendJson(res, 405, { error: 'Метод не поддерживается для /api/draft (используйте GET или PUT).' });
        return;
      }
      if (pathname === '/api/preview') {
        if (req.method === 'POST') { return handlePreview(req, res); }
        sendJson(res, 405, { error: 'Для /api/preview используйте метод POST.' });
        return;
      }
      if (pathname === '/api/build') {
        if (req.method === 'POST') { return handleBuild(req, res); }
        sendJson(res, 405, { error: 'Для /api/build используйте метод POST.' });
        return;
      }
      sendText(res, 404, 'Не найдено: ' + pathname);
    })
    .catch(function (err) {
      const statusCode = err && err.statusCode ? err.statusCode : 500;
      const message = err && err.message ? err.message : 'Внутренняя ошибка сервера.';
      if (!res.headersSent) {
        sendJson(res, statusCode, { ok: false, error: message });
      } else {
        res.end();
      }
    });
});

server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.error('Порт ' + PORT + ' занят. Освободите его или измените константу PORT в server.js.');
  } else {
    console.error('Ошибка сервера: ' + (err && err.message ? err.message : String(err)));
  }
  process.exit(1);
});

server.listen(PORT, HOST, function () {
  console.log('Редактор открыт по адресу: http://' + HOST + ':' + PORT);
  console.log('Черновик: data/draft.json, результат сборки: output/presentation.html');
  console.log('Остановка сервера: Ctrl+C');
});
