'use strict';

// Логика интерфейса редактора: черновик, предпросмотр, сохранение, сборка.

export const missingDraftMessage = 'Черновик ещё не сохранён. Перед сборкой сохраните его кнопкой «Сохранить черновик».';

export function startEditor(client) {
  const element = id => document.getElementById(id);
  const note = element('note');
  const flag = element('dirty-flag');
  const messages = element('messages');
  const radios = document.querySelectorAll('input[name="theme"]');
  const fileInput = element('file-input');
  const frame = element('preview-frame');
  const open = element('link-open');
  const download = element('link-download');
  let theme = 'light';
  let dirty = false;        // признак несохранённых изменений
  let draftSaved = false;   // существует сохранённый черновик (пустой текст — тоже черновик)
  let output;

  function showMessage(text, kind) {
    messages.textContent = text;
    messages.className = 'messages ' + kind;
  }

  function renderFlag() {
    if (dirty) {
      flag.textContent = 'Есть несохранённые изменения';
      flag.className = 'flag dirty';
    } else if (draftSaved) {
      flag.textContent = 'Изменения сохранены';
      flag.className = 'flag clean';
    } else {
      flag.textContent = 'Черновик ещё не сохранён';
      flag.className = 'flag';
    }
  }

  function markDirty() {
    dirty = true;
    renderFlag();
  }

  function applyTheme(value) {
    theme = value;
    document.documentElement.dataset.theme = theme;
    for (const radio of radios) radio.checked = radio.value === theme;
  }

  function setOutput(url) {
    if (output?.startsWith('blob:')) URL.revokeObjectURL(output);
    output = url;
    open.href = url;
    download.href = url;
    element('output-box').hidden = false;
  }

  function bindAction(id, errorPrefix, action) {
    const button = element(id);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await action();
      } catch (error) {
        showMessage(errorPrefix + error.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  element('store-description').textContent = client.description;
  applyTheme(theme);
  renderFlag();
  note.addEventListener('input', markDirty);
  for (const radio of radios) {
    radio.addEventListener('change', () => {
      if (radio.checked) {
        applyTheme(radio.value);
        markDirty();
      }
    });
  }

  // Загрузка .md/.txt заменяет текст в редакторе, но не сохраняет черновик
  // и не пересобирает презентацию. Имя файла на сервере никак не используется.
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (!/\.(md|txt)$/i.test(file.name)) {
      showMessage('Можно загрузить файл только с расширением .md или .txt.', 'error');
      return;
    }
    try {
      note.value = await file.text();
      markDirty();
      showMessage('Файл «' + file.name + '» загружен в редактор. Текст пока не сохранён в черновик.', 'info');
    } catch (error) {
      showMessage('Не удалось прочитать файл: ' + error.message, 'error');
    }
  });

  // При открытии страницы черновик загружается в редактор. Повреждённый файл
  // распознаётся отдельно и не перезаписывается пустыми данными.
  const ready = (async () => {
    try {
      const { status, draft, message, url } = await client.load();
      draftSaved = status === 'ok';
      if (draftSaved && !dirty) {
        note.value = draft.text;
        applyTheme(draft.theme);
      }
      if (url) setOutput(url);
      if (status === 'corrupted' || status === 'error') showMessage(message, 'error');
      renderFlag();
    } catch (error) {
      showMessage('Не удалось получить черновик: ' + error.message, 'error');
    }
  })();

  // Предпросмотр строится из текущего текста и выбранной темы; файлы не пишутся.
  bindAction('btn-preview', 'Ошибка предпросмотра: ', async () => {
    const html = await client.preview({ text: note.value, theme });
    element('preview-empty').hidden = true;
    frame.hidden = false;
    frame.srcdoc = html;
    element('html-source').hidden = false;
    element('html-text').value = html;
    showMessage('Предпросмотр построен из текущего текста. Файлы не записывались.', 'info');
  });

  bindAction('btn-save', 'Ошибка сохранения: ', async () => {
    await ready;
    const draft = { text: note.value, theme };
    const result = await client.save(draft);
    if (result.status === 'error') {
      markDirty();
      showMessage(result.message, 'error');
      return;
    }
    dirty = note.value !== draft.text || theme !== draft.theme;
    draftSaved = true;
    renderFlag();
    showMessage(client.savedMessage, 'ok');
  });

  bindAction('btn-build', 'Ошибка сборки: ', async () => {
    await ready;
    // Сборка всегда использует последнюю сохранённую версию черновика.
    setOutput(await client.build());
    showMessage(dirty
      ? 'Собран сохранённый черновик. В редакторе есть несохранённые изменения'
      : client.builtMessage, 'ok');
  });
}
