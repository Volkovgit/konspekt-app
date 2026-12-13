'use strict';

// Работа с локальными файлами данных: черновик и собранная презентация.
// Пути вычисляются относительно каталога приложения. Запись атомарная:
// сначала временный файл в том же каталоге, затем замена целевого файла.

const fs = require('fs');
const path = require('path');

const APP_ROOT = path.join(__dirname, '..');
// Каталоги данных можно переопределить переменными окружения
// KONSPEKT_DATA_DIR и KONSPEKT_OUTPUT_DIR (используют автотесты,
// чтобы работать во временных каталогах). При обычном запуске
// пути совпадают с прежними: <каталог приложения>/data и /output.
const DATA_DIR = process.env.KONSPEKT_DATA_DIR
  ? path.resolve(process.env.KONSPEKT_DATA_DIR)
  : path.join(APP_ROOT, 'data');
const OUTPUT_DIR = process.env.KONSPEKT_OUTPUT_DIR
  ? path.resolve(process.env.KONSPEKT_OUTPUT_DIR)
  : path.join(APP_ROOT, 'output');
const DRAFT_PATH = path.join(DATA_DIR, 'draft.json');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'presentation.html');

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

// Чтение черновика. Статусы строго различаются:
// missing  — файла черновика ещё нет;
// ok       — черновик прочитан и валиден (пустой текст — допустимый черновик);
// corrupted — JSON повреждён или имеет неверную структуру (файл не перезаписываем);
// error    — ошибка чтения (не подменяется «отсутствием черновика»).
function readDraft() {
  let raw;
  try {
    raw = fs.readFileSync(DRAFT_PATH, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { status: 'missing' };
    }
    return {
      status: 'error',
      message: 'Не удалось прочитать data/draft.json: ' + (err && err.message ? err.message : String(err)),
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      status: 'corrupted',
      message: 'Файл data/draft.json повреждён: содержимое не является корректным JSON. Черновик не перезаписан.',
    };
  }

  if (
    !parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    typeof parsed.text !== 'string' ||
    (parsed.theme !== 'light' && parsed.theme !== 'dark')
  ) {
    return {
      status: 'corrupted',
      message: 'Файл data/draft.json повреждён: ожидаются поля text (строка) и theme ("light" или "dark"). Черновик не перезаписан.',
    };
  }

  return { status: 'ok', draft: { text: parsed.text, theme: parsed.theme } };
}

function atomicWrite(targetPath, content) {
  const tmpPath = targetPath + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch (ignored) { /* временного файла может не быть */ }
    throw err;
  }
}

function writeDraft(text, theme) {
  // UTF-8, без нормализации: JSON.stringify сохраняет строку text точно,
  // включая пробелы и переводы строк LF/CRLF.
  const payload = JSON.stringify({ text: text, theme: theme }) + '\n';
  try {
    atomicWrite(DRAFT_PATH, payload);
  } catch (err) {
    throw new Error('Не удалось сохранить data/draft.json: ' + (err && err.message ? err.message : String(err)));
  }
}

function writeOutput(html) {
  try {
    atomicWrite(OUTPUT_PATH, html);
  } catch (err) {
    throw new Error('Не удалось записать output/presentation.html: ' + (err && err.message ? err.message : String(err)));
  }
}

function outputExists() {
  try {
    return fs.statSync(OUTPUT_PATH).isFile();
  } catch (err) {
    return false;
  }
}

module.exports = {
  DRAFT_PATH,
  OUTPUT_PATH,
  ensureDirs,
  readDraft,
  writeDraft,
  writeOutput,
  outputExists,
};
