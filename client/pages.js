import { startEditor, missingDraftMessage } from '../public/editor.js';
import { buildPresentation } from '../lib/builder.js';
import { createDraftStore } from './browser-draft.js';

const drafts = createDraftStore(location.pathname);

function render({ text, theme }) {
  return buildPresentation(text, theme).html;
}

startEditor({
  description: 'Черновик хранится в этом браузере. Результат можно скачать как presentation.html.',
  savedMessage: 'Черновик сохранён в этом браузере.',
  builtMessage: 'Собран сохранённый черновик. Откройте или скачайте presentation.html.',
  load: drafts.read,
  save: drafts.write,
  preview: render,
  build() {
    const result = drafts.read();
    if (result.status === 'missing') throw new Error(missingDraftMessage);
    if (result.status !== 'ok') throw new Error(result.message);
    return URL.createObjectURL(new Blob([render(result.draft)], { type: 'text/html;charset=utf-8' }));
  },
});
