import { startEditor } from './editor.js';

const outputUrl = '/output/presentation.html';

async function requestJson(url, method, data) {
  const options = { method };
  if (data !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(url, options);
  const result = await response.json().catch(() => {
    throw new Error('Сервер вернул ответ без JSON (HTTP ' + response.status + ').');
  });
  if (result === null || typeof result !== 'object') {
    throw new Error('Сервер вернул неожиданный ответ.');
  }
  return result;
}

function requireSuccess(result, message) {
  if (!result.ok) throw new Error(result.error || message);
  return result;
}

startEditor({
  description: 'Черновик: data/draft.json · Результат: output/presentation.html',
  savedMessage: 'Черновик сохранён: data/draft.json',
  builtMessage: 'Собран сохранённый черновик: output/presentation.html',
  async load() {
    const { status, draft, message, outputExists } = await requestJson('/api/draft', 'GET');
    return { status, draft, message, url: outputExists ? outputUrl : undefined };
  },
  async save(draft) {
    const result = await requestJson('/api/draft', 'PUT', draft);
    return result.ok ? { status: 'ok' } : { status: 'error', message: result.error || 'Не удалось сохранить черновик.' };
  },
  async preview(draft) {
    const result = await requestJson('/api/preview', 'POST', draft);
    return requireSuccess(result, 'Неизвестная ошибка предпросмотра.').html;
  },
  async build() {
    const result = await requestJson('/api/build', 'POST', {});
    requireSuccess(result, 'Не удалось собрать HTML.');
    return outputUrl;
  },
});
