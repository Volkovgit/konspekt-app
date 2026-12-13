const VERSION = 1;
const corrupted = {
  status: 'corrupted',
  message: 'Черновик повреждён или его версия не поддерживается. Новые данные запишутся только по команде «Сохранить черновик».',
};

export function createDraftStore(pathname) {
  const basePath = pathname.replace(/\/index\.html$/, '/');
  const key = `konspekt-app:${basePath}:draft`;

  return {
    read() {
      let raw;
      try {
        raw = window.localStorage.getItem(key);
      } catch (error) {
        return { status: 'error', message: `Не удалось прочитать черновик из хранилища браузера (${error.name}).` };
      }
      if (raw === null) return { status: 'missing' };

      let draft;
      try {
        draft = JSON.parse(raw);
      } catch {
        return corrupted;
      }
      if (draft?.version !== VERSION || typeof draft.text !== 'string' ||
          (draft.theme !== 'light' && draft.theme !== 'dark')) {
        return corrupted;
      }
      return { status: 'ok', draft };
    },
    write({ text, theme }) {
      try {
        window.localStorage.setItem(key, JSON.stringify({ version: VERSION, text, theme }));
      } catch (error) {
        const reason = error.name === 'QuotaExceededError' ? 'нет места или браузер ограничил запись' : error.name;
        return { status: 'error', message: `Не удалось сохранить черновик в хранилище браузера (${reason}). Изменения не сохранены.` };
      }
      return { status: 'ok' };
    },
  };
}
