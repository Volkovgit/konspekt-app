'use strict';

// Визуальные автотесты собранной презентации. Файлы собираются сборщиком
// приложения и открываются напрямую через file:// — сервер во время
// этих тестов не запущен, что заодно проверяет автономность файла.

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (err) {
  console.warn('[presentation.visual] Playwright не установлен — тесты пропущены. ' +
    'Установите: npm i -D playwright && npx playwright install chromium');
}

const { buildPresentation } = require('../../lib/builder');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'konspekt-pres-visual-'));
const SCREEN_DIR = path.join(tmpRoot, 'screenshots');

const NAV_DOC = [
  '# Слайд один',
  'Текст первого слайда',
  '---',
  '# Слайд два',
  'Текст второго слайда',
  '---',
  '# Слайд три',
  'Текст третьего слайда',
].join('\n');

const QUIZ_DOC = [
  '# Квиз',
  'Вопрос внутри слайда.',
  '```quiz',
  JSON.stringify({
    question: 'Какой модуль Node.js создаёт HTTP-сервер?',
    options: ['fs', 'http', 'path'],
    correctIndex: 1,
    explanation: 'Модуль http.',
  }),
  '```',
].join('\n');

const QUIZ_NAV_DOC = QUIZ_DOC + '\n---\n# Следующий слайд';

const LONG_DOC = '# Длинный слайд\n' +
  Array.from({ length: 40 }, function (_, i) { return 'Строка ' + (i + 1); }).join('\n');

const XSS_DOC = [
  '# Заголовок',
  '<script>window.__xss=1</script>',
  '---',
  'Текст <img src=x onerror="window.__img=1">',
].join('\n');

const FILES = {
  navLight: path.join(tmpRoot, 'nav-light.html'),
  navDark: path.join(tmpRoot, 'nav-dark.html'),
  quiz: path.join(tmpRoot, 'quiz.html'),
  quizNav: path.join(tmpRoot, 'quiz-nav.html'),
  long: path.join(tmpRoot, 'long.html'),
  xss: path.join(tmpRoot, 'xss.html'),
};

fs.writeFileSync(FILES.navLight, buildPresentation(NAV_DOC, 'light').html, 'utf8');
fs.writeFileSync(FILES.navDark, buildPresentation(NAV_DOC, 'dark').html, 'utf8');
fs.writeFileSync(FILES.quiz, buildPresentation(QUIZ_DOC, 'light').html, 'utf8');
fs.writeFileSync(FILES.quizNav, buildPresentation(QUIZ_NAV_DOC, 'light').html, 'utf8');
fs.writeFileSync(FILES.long, buildPresentation(LONG_DOC, 'light').html, 'utf8');
fs.writeFileSync(FILES.xss, buildPresentation(XSS_DOC, 'light').html, 'utf8');

let browser;
let page;

const skipAll = !chromium;

before(async function () {
  if (chromium) {
    try {
      browser = await chromium.launch({ headless: !process.env.HEADFUL, slowMo: Number(process.env.SLOWMO || 0) });
    } catch (err) {
      throw new Error('Не удалось запустить Chromium: ' + err.message.split('\n')[0] +
        '. Выполните: npx playwright install chromium');
    }
  }
});

after(async function () {
  if (browser) await browser.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

afterEach(async function () {
  if (page) {
    await page.close();
    page = null;
  }
});

// Открывает собранный файл по file:// (сервер не используется).
async function open(file, viewport) {
  const context = await browser.newContext({ viewport: viewport || { width: 1280, height: 800 } });
  page = await context.newPage();
  await page.goto('file://' + file);
  await page.waitForSelector('.slide');
  return page;
}

async function counterText() {
  return page.textContent('#counter');
}

async function visibleSlideTitle() {
  return page.evaluate(function () {
    var visible = document.querySelector('.slide:not([hidden]) h1');
    return visible ? visible.textContent : null;
  });
}

test('файл открыт по file://, счётчик «1 / 3», кнопки в граничных состояниях', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  assert.ok(page.url().startsWith('file://'), 'страница открыта не через file://');
  assert.equal(await counterText(), '1 / 3');
  assert.equal(await page.evaluate(function () { return document.getElementById('btn-prev').disabled; }), true);
  assert.equal(await page.evaluate(function () { return document.getElementById('btn-next').disabled; }), false);
  assert.equal(await page.locator('.slide:visible').count(), 1);
  assert.equal(await visibleSlideTitle(), 'Слайд один');
});

test('кнопки «Далее» и «Назад» переключают слайды и останавливаются на краях', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  await page.click('#btn-next');
  assert.equal(await counterText(), '2 / 3');
  await page.click('#btn-next');
  assert.equal(await counterText(), '3 / 3');
  assert.equal(await page.evaluate(function () { return document.getElementById('btn-next').disabled; }), true);

  // Отключённая кнопка не даёт перейти дальше — цикла нет.
  await page.evaluate(function () { document.getElementById('btn-next').click(); });
  assert.equal(await counterText(), '3 / 3');

  await page.click('#btn-prev');
  assert.equal(await counterText(), '2 / 3');
  assert.equal(await visibleSlideTitle(), 'Слайд два');
});

test('стрелки клавиатуры переключают слайды и не зацикливаются', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await counterText(), '3 / 3');
  await page.keyboard.press('ArrowRight');
  assert.equal(await counterText(), '3 / 3', 'стрелка ушла за последний слайд');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await counterText(), '1 / 3');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await counterText(), '1 / 3', 'стрелка ушла за первый слайд');
});

test('скрытые слайды не попадают в обход по Tab, Tab ведёт в панель навигации', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  const hiddenStates = await page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.slide'), function (s) { return s.hidden; });
  });
  assert.deepEqual(hiddenStates, [false, true, true]);

  // btn-prev на первом слайде выключен (edge-stop), поэтому первый
  // доступный для Tab элемент — btn-next; скрытые слайды пропускаются.
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(function () { return document.activeElement.id; }), 'btn-next');
});

test('после нажатия «Далее» фокус перенесён на текущий слайд', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  await page.click('#btn-next');
  assert.equal(await page.evaluate(function () {
    return document.activeElement.classList.contains('slide');
  }), true);
});

test('клавиатурный фокус на кнопке виден (контур :focus-visible)', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(function () {
    var style = getComputedStyle(document.activeElement);
    return style.outlineStyle + ' ' + style.outlineWidth;
  });
  assert.match(outline, /solid/);
  assert.doesNotMatch(outline, /none/);
});

test('квиз: до проверки правильный ответ не раскрывается, после — показывается', { skip: skipAll }, async function () {
  await open(FILES.quiz);
  assert.equal(await counterText(), '1 / 1');
  assert.equal(await page.isVisible('.quiz-result'), false, 'поле результата видно до проверки');
  assert.equal(await page.locator('.quiz-option.is-correct').count(), 0, 'правильный вариант подсвечен до проверки');

  await page.locator('.quiz-option input').nth(0).check();
  assert.equal(await page.locator('.quiz-option.is-correct').count(), 0, 'подсветка появилась до нажатия «Проверить»');

  await page.click('.quiz-check');
  await page.waitForSelector('.quiz-result:not([hidden])');
  const result = await page.textContent('.quiz-result');
  assert.match(result, /Неверно/);
  assert.match(result, /Модуль http/, 'объяснение не показано');

  const classes = await page.evaluate(function () {
    return Array.prototype.map.call(document.querySelectorAll('.quiz-option'), function (l) { return l.className; });
  });
  assert.match(classes[1], /is-correct/, 'правильный вариант не подсвечен после проверки');
  assert.match(classes[0], /is-wrong/, 'выбранный неверный вариант не подсвечен');
  assert.equal(await page.evaluate(function () { return document.querySelectorAll('.quiz-option input')[0].disabled; }), true);
  assert.equal(await page.evaluate(function () { return document.querySelector('.quiz-check').disabled; }), true);
  assert.equal(await page.isVisible('.quiz-reset'), true);
});

test('квиз: подсказка без выбора ответа и «Сбросить» возвращает исходное состояние', { skip: skipAll }, async function () {
  await open(FILES.quiz);
  await page.click('.quiz-check');
  await page.waitForSelector('.quiz-result:not([hidden])');
  assert.match(await page.textContent('.quiz-result'), /Выберите вариант/);
  assert.equal(await page.evaluate(function () { return document.querySelector('.quiz-reset').hidden; }), true);

  await page.locator('.quiz-option input').nth(1).check();
  await page.click('.quiz-check');
  await page.waitForSelector('.quiz-result.correct');
  assert.match(await page.textContent('.quiz-result'), /Верно/);

  await page.click('.quiz-reset');
  assert.equal(await page.isVisible('.quiz-result'), false);
  assert.equal(await page.locator('.quiz-option input:checked').count(), 0);
  assert.equal(await page.locator('.quiz-option.is-correct').count(), 0);
  assert.equal(await page.locator('.quiz-option.is-wrong').count(), 0);
  assert.equal(await page.evaluate(function () { return document.querySelector('.quiz-check').disabled; }), false);
  assert.equal(await page.evaluate(function () { return document.querySelector('.quiz-reset').hidden; }), true);
});

test('стрелки не переключают слайды, пока фокус внутри квиза', { skip: skipAll }, async function () {
  await open(FILES.quizNav);
  assert.equal(await counterText(), '1 / 2');
  await page.locator('.quiz-option input').nth(0).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await counterText(), '1 / 2');
  assert.equal(await visibleSlideTitle(), 'Квиз');
});

test('длинное содержимое доступно прокруткой, текст не обрезан', { skip: skipAll }, async function () {
  await open(FILES.long, { width: 800, height: 600 });
  const area = await page.evaluate(function () {
    var el = document.getElementById('slide-area');
    return { scroll: el.scrollHeight, client: el.clientHeight, top: el.scrollTop };
  });
  assert.ok(area.scroll > area.client, 'содержимое не прокручивается');
  await page.evaluate(function () { document.getElementById('slide-area').scrollTop = 300; });
  const top = await page.evaluate(function () { return document.getElementById('slide-area').scrollTop; });
  assert.ok(top > 0, 'прокрутка не работает');
  assert.ok(await page.locator('.slide p').nth(35).isVisible());
});

test('на узком экране нет горизонтального переполнения, навигация доступна', { skip: skipAll }, async function () {
  await open(FILES.navLight, { width: 390, height: 844 });
  const dimensions = await page.evaluate(function () {
    return { pageWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth };
  });
  assert.ok(dimensions.pageWidth <= dimensions.viewportWidth, 'страница шире окна');
  assert.equal(await page.isVisible('#btn-next'), true);
  await page.click('#btn-next');
  assert.equal(await counterText(), '2 / 3');
});

test('темы меняют только оформление: текст и поведение одинаковы', { skip: skipAll }, async function () {
  await open(FILES.navLight);
  const lightBg = await page.evaluate(function () { return getComputedStyle(document.body).backgroundColor; });
  const lightTitle = await visibleSlideTitle();
  await page.click('#btn-next');
  const lightCounter = await counterText();
  await page.close();
  page = null;

  await open(FILES.navDark);
  const darkBg = await page.evaluate(function () { return getComputedStyle(document.body).backgroundColor; });
  const darkTitle = await visibleSlideTitle();
  await page.click('#btn-next');
  const darkCounter = await counterText();

  assert.notEqual(lightBg, darkBg, 'фон тем не отличается');
  assert.equal(lightTitle, darkTitle);
  assert.equal(lightCounter, darkCounter);
});

test('скрипты и HTML из конспекта не исполняются, а видны как текст', { skip: skipAll }, async function () {
  await open(FILES.xss);
  assert.equal(await page.evaluate(function () { return window.__xss; }), undefined);
  assert.equal(await page.evaluate(function () { return window.__img; }), undefined);
  assert.equal(await page.locator('.slide img').count(), 0, 'тег img из конспекта стал элементом');
  const slideText = await page.evaluate(function () {
    return document.querySelector('.slide:not([hidden])').textContent;
  });
  assert.ok(slideText.includes('<script>window.__xss=1</script>'), 'текст скрипта не показан как текст');
});

test('скриншоты обеих тем снимаются и не пустые', { skip: skipAll }, async function () {
  fs.mkdirSync(SCREEN_DIR, { recursive: true });
  await open(FILES.navLight);
  const shotLight = path.join(SCREEN_DIR, 'presentation-light.png');
  const shotDark = path.join(SCREEN_DIR, 'presentation-dark.png');
  await page.screenshot({ path: shotLight });
  await page.close();
  page = null;
  await open(FILES.navDark);
  await page.screenshot({ path: shotDark });
  assert.ok(fs.statSync(shotLight).size > 5000, 'скриншот светлой темы пустой');
  assert.ok(fs.statSync(shotDark).size > 5000, 'скриншот тёмной темы пустой');
});
