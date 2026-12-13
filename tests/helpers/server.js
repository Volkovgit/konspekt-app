'use strict';

// Общий помощник для интеграционных, визуальных и E2E-тестов:
// запускает реальный сервер приложения на отдельном порту
// с каталогами данных во временном каталоге.
//
// Изоляция обеспечивается переменными окружения KONSPEKT_PORT,
// KONSPEKT_DATA_DIR и KONSPEKT_OUTPUT_DIR, которые поддерживает
// приложение. Реальные data/ и output/ тесты не затрагивают.

const { spawn } = require('child_process');
const path = require('path');

const APP_ROOT = path.join(__dirname, '..', '..');

function spawnServer(port, dataDir, outputDir) {
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: APP_ROOT,
    env: Object.assign({}, process.env, {
      KONSPEKT_PORT: String(port),
      KONSPEKT_DATA_DIR: dataDir,
      KONSPEKT_OUTPUT_DIR: outputDir,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  proc.stderr.on('data', function (chunk) { stderr += chunk; });
  proc.stdout.on('data', function () { /* вывод сервера не нужен */ });

  const base = 'http://127.0.0.1:' + port;

  function waitReady(timeoutMs) {
    const limit = timeoutMs || 10000;
    const deadline = Date.now() + limit;
    function poll() {
      if (proc.exitCode !== null) {
        return Promise.reject(new Error('Сервер завершился до готовности. stderr: ' + stderr));
      }
      if (Date.now() > deadline) {
        return Promise.reject(new Error('Сервер не ответил за ' + limit + ' мс. stderr: ' + stderr));
      }
      return fetch(base + '/api/draft')
        .then(function (res) {
          if (res.ok) return;
          throw new Error('сервер ответил ' + res.status);
        })
        .catch(function () {
          return new Promise(function (resolve) { setTimeout(resolve, 100); }).then(poll);
        });
    }
    return poll();
  }

  function stop() {
    return new Promise(function (resolve) {
      if (proc.exitCode !== null || proc.signalCode) { resolve(); return; }
      proc.once('exit', resolve);
      proc.kill('SIGTERM');
      setTimeout(function () {
        try { proc.kill('SIGKILL'); } catch (err) { /* уже завершился */ }
      }, 2000);
    });
  }

  return { proc: proc, base: base, waitReady: waitReady, stop: stop, stderr: stderr };
}

module.exports = { spawnServer, APP_ROOT };
