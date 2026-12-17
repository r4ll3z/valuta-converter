// Сквозная проверка PWA в реальном браузере (Edge/Chromium через playwright-core).
// Запуск: npm start (в отдельном окне) и затем node tests/e2e.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CURRENCIES, CODES, BY_CODE } from '../app/js/currencies.js';
import { convert, pairRate, isValidCache } from '../app/js/rates.js';
import { formatResult, formatRate, formatRateDate, formatDateTime, toPlainNumber } from '../app/js/format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'tests', 'screenshots');
const URL = process.env.VALUTA_URL || 'http://localhost:4173/';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const API_RE = /api\.frankfurter\.dev|open\.er-api\.com/;

let passed = 0;
const failures = [];
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✖ ${name}\n      ${String(err.message || err).split('\n').join('\n      ')}`);
  }
}

function watch(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  return errors;
}

const getCache = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('valuta.rates.v1') || 'null'));
const getSettings = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null'));
const getHistory = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('valuta.history.v1') || '[]'));
const text = (page, sel) => page.locator(sel).textContent();
const plain = (s) => s.replace(/[\u00a0\u202f]/g, ' ');
const expectedResult = (cache, amount, from, to) => plain(formatResult(convert(amount, from, to, cache.rates)));
const expectedRate = (cache, from, to) => plain(`1 ${from} = ${formatRate(pairRate(from, to, cache.rates))} ${to}`);

async function waitReady(page) {
  await page.waitForFunction(() => {
    const u = document.getElementById('updatedAt')?.textContent || '';
    const r = document.getElementById('refreshBtn');
    return u && !u.startsWith('Загрузка') && r && !r.classList.contains('is-loading');
  }, null, { timeout: 20000 });
}

async function waitFresh(page, timeout = 20000) {
  await page.waitForFunction(() => {
    try {
      const c = JSON.parse(localStorage.getItem('valuta.rates.v1') || 'null');
      const r = document.getElementById('refreshBtn');
      return c && Date.now() - c.fetchedAt < 60000 && r && !r.classList.contains('is-loading');
    } catch { return false; }
  }, null, { timeout });
}

async function waitSwControl(page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((resolve) => {
    if (navigator.serviceWorker.controller) return resolve();
    const t = setTimeout(resolve, 4000);
    navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); resolve(); }, { once: true });
  })));
}

async function openPickerAndChoose(page, side, query, code) {
  await page.click(side === 'from' ? '#fromBtn' : '#toBtn');
  await page.waitForFunction(() => document.getElementById('picker').open);
  await page.fill('#pickerSearch', query);
  await page.locator(`.cur-pick[data-pick="${code}"]`).click();
  await page.waitForFunction(() => !document.getElementById('picker').open);
}

async function newDesktop({ colorScheme = 'light', permissions = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ru-RU', colorScheme });
  if (permissions) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new globalThis.URL(URL).origin });
  const page = await ctx.newPage();
  const errors = watch(page);
  return { ctx, page, errors };
}

// =====================================================================
console.log('\n[1] Основной сценарий: загрузка, курсы, точность, ввод, копирование');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  let apiHits = 0;
  page.on('request', (r) => { if (API_RE.test(r.url())) apiHits++; });

  await step('страница загружается, оба API отвечают, курсы отрисованы', async () => {
    await page.goto(URL);
    await waitReady(page);
    assert.equal(apiHits >= 2, true, 'должны быть запросы к обоим API');
    const cache = await getCache(page);
    assert.ok(isValidCache(cache), 'кэш валиден');
    assert.equal(cache.primary, 'frankfurter');
    assert.ok(cache.supplementDate, 'дополнение из open.er-api');
    assert.equal(CODES.filter((c) => !(c in cache.rates)).length, 0, 'все валюты покрыты');
    for (const code of CODES) assert.ok(cache.rates[code] > 0, `курс ${code}`);
    assert.equal(await page.locator('#fromCode').textContent(), 'USD');
    assert.equal(await page.locator('#toCode').textContent(), 'UZS');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
    assert.equal(await plain(await text(page, '#rateLine')), expectedRate(cache, 'USD', 'UZS'));
    assert.ok((await text(page, '#rateSub')).includes('1 UZS ='));
    assert.ok((await text(page, '#updatedAt')).startsWith('Обновлено:'));
    const src = await text(page, '#statusSource');
    assert.ok(src.includes(`ЕЦБ (Frankfurter) на ${formatRateDate(cache.date)}`), src);
    assert.ok(src.includes(`open.er-api.com на ${formatRateDate(cache.supplementDate)}`), src);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    assert.equal(await page.locator('#statusDot').evaluate((d) => d.classList.contains('is-ok')), true);
    assert.equal(await page.locator('#copyBtn').isDisabled(), false);
    assert.equal(await page.locator('#fromFlag').getAttribute('src'), 'flags/us.svg');
    assert.equal(await page.locator('#toFlag').getAttribute('src'), 'flags/uz.svg');
    // Обновлено — время получения, а не дата курса
    assert.equal(await text(page, '#updatedAt'), `Обновлено: ${formatDateTime(cache.fetchedAt)}`);
  });

  await step('ввод суммы пересчитывает локально и не дёргает API', async () => {
    const cache = await getCache(page);
    const before = apiHits;
    await page.locator('#amount').fill('');
    await page.locator('#amount').pressSequentially('250,75', { delay: 40 });
    assert.equal(await page.locator('#amount').inputValue(), '250,75');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 250.75, 'USD', 'UZS'));
    assert.equal(await plain(await text(page, '#rateLine')), expectedRate(cache, 'USD', 'UZS'));
    await page.waitForTimeout(500);
    assert.equal(apiHits - before, 0, 'нажатия клавиш не должны вызывать запросы к API');
    assert.ok(!(await page.locator('#clearBtn').evaluate((b) => b.hidden)), 'кнопка «Очистить» видна');
  });

  await step('история: запись после паузы, без дублей, сохраняется в localStorage', async () => {
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('valuta.history.v1') || '[]').length > 0, null, { timeout: 4000 });
    const hist = await getHistory(page);
    const cache = await getCache(page);
    assert.equal(hist[0].a, 250.75);
    assert.equal(hist[0].f, 'USD');
    assert.equal(hist[0].t, 'UZS');
    assert.ok(Math.abs(hist[0].r - convert(250.75, 'USD', 'UZS', cache.rates)) < 1e-6);
    await page.waitForTimeout(1700);
    assert.equal((await getHistory(page)).length, 1, 'без дублей после паузы');
  });

  await step('форматирование ввода: запятая/точка, пробелы, фильтрация символов', async () => {
    const cache = await getCache(page);
    const input = page.locator('#amount');
    await input.fill('12.5');
    assert.equal(await input.inputValue(), '12,5');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 12.5, 'USD', 'UZS'));
    await input.fill('1 234,56');
    assert.equal(await input.inputValue(), '1234,56');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 1234.56, 'USD', 'UZS'));
    await input.fill('1,234.56');
    assert.equal(await input.inputValue(), '1234,56');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 1234.56, 'USD', 'UZS'));
    await input.fill('1.234,56');
    assert.equal(await input.inputValue(), '1234,56');
    await input.fill('12abc.-5');
    assert.equal(await input.inputValue(), '12,5', 'посторонние символы отбрасываются');
    await input.fill('123456789012345');
    assert.equal(await input.inputValue(), '123456789012');
    await input.fill('1,123456789');
    assert.equal(await input.inputValue(), '1,12345678');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 1.12345678, 'USD', 'UZS'));
    await input.fill('');
    await input.pressSequentially('12,', { delay: 20 });
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 12, 'USD', 'UZS'));
    await input.blur();
    assert.equal(await input.inputValue(), '12', 'потеря фокуса убирает хвостовую запятую');
  });

  await step('малые и большие суммы форматируются корректно', async () => {
    const cache = await getCache(page);
    const input = page.locator('#amount');
    await input.fill('0,00000001');
    const small = await plain(await text(page, '#result'));
    assert.equal(small, expectedResult(cache, 1e-8, 'USD', 'UZS'));
    assert.notEqual(small, '0,00', 'малая сумма не должна обнуляться');
    assert.ok(!(await page.locator('#result').evaluate((r) => r.classList.contains('is-empty'))));
    await input.fill('999999999999');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 999999999999, 'USD', 'UZS'));
    assert.ok((await plain(await text(page, '#result'))).length > 15, 'большое число с разделителями разрядов');
  });

  await step('пустое поле и ноль: без ошибок и деления на ноль', async () => {
    await page.click('#clearBtn');
    assert.equal(await page.locator('#amount').inputValue(), '');
    assert.equal(await plain(await text(page, '#result')), '0,00');
    assert.equal(await page.locator('#copyBtn').isDisabled(), true);
    assert.equal(await page.locator('#clearBtn').evaluate((b) => b.hidden), true);
    await page.locator('#amount').fill('0');
    assert.equal(await plain(await text(page, '#result')), '0,00');
    assert.equal(await page.locator('#copyBtn').isDisabled(), false);
    const histBefore = (await getHistory(page)).length;
    await page.locator('#amount').blur();
    await page.waitForTimeout(1700);
    assert.equal((await getHistory(page)).length, histBefore, 'нулевые суммы не пишутся в историю');
  });

  await step('быстрый выбор суммы', async () => {
    const cache = await getCache(page);
    await page.locator('.quick .chip[data-amount="1000"]').click();
    assert.equal(await page.locator('#amount').inputValue(), '1000');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 1000, 'USD', 'UZS'));
    assert.equal(await page.locator('.quick .chip[data-amount="1000"]').evaluate((c) => c.classList.contains('is-active')), true);
    await page.waitForTimeout(1700);
    assert.equal((await getHistory(page))[0].a, 1000);
  });

  await step('обмен валют местами (кнопка и Alt+S)', async () => {
    const cache = await getCache(page);
    await page.locator('#amount').fill('100');
    await page.locator('#amount').blur();
    await page.click('#swapBtn');
    assert.equal(await text(page, '#fromCode'), 'UZS');
    assert.equal(await text(page, '#toCode'), 'USD');
    assert.equal(await plain(await text(page, '#rateLine')), expectedRate(cache, 'UZS', 'USD'));
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'UZS', 'USD'));
    assert.equal(await page.locator('#fromFlag').getAttribute('src'), 'flags/uz.svg');
    assert.ok(await page.locator('#swapBtn').evaluate((b) => b.classList.contains('is-flipped')));
    await page.keyboard.press('Alt+KeyS');
    assert.equal(await text(page, '#fromCode'), 'USD');
    assert.equal(await text(page, '#toCode'), 'UZS');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
  });

  await step('копирование результата в буфер обмена', async () => {
    const cache = await getCache(page);
    const expected = toPlainNumber(expectedResult(cache, 100, 'USD', 'UZS'));
    await page.click('#copyBtn');
    await page.waitForFunction(() => navigator.clipboard.readText().then((t) => t.length > 0).catch(() => false), null, { timeout: 3000 });
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(clip, expected);
    assert.equal(await text(page, '#copyLabel'), 'Скопировано');
    assert.ok((await text(page, '#toast')).startsWith('Скопировано'));
    // изменение суммы сразу возвращает кнопке исходный вид
    await page.locator('#amount').fill('101');
    assert.equal(await text(page, '#copyLabel'), 'Копировать');
    assert.equal(await page.locator('#copyBtn').evaluate((b) => b.classList.contains('is-copied')), false);
    await page.locator('#amount').fill('100');
    await page.click('#copyBtn');
    await page.waitForFunction(() => document.getElementById('copyLabel').textContent === 'Копировать', null, { timeout: 3000 });
    assert.equal(await page.locator('#copyBtn').evaluate((b) => b.classList.contains('is-copied')), false);
  });

  console.log('  [1] ошибок в консоли:', errors.length ? errors : 'нет');
  await ctx.close();
}

// =====================================================================
console.log('\n[2] Выбор валют: поиск, флаги, избранное, одинаковые валюты');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  await page.goto(URL);
  await waitReady(page);
  const cache = await getCache(page);

  await step('диалог открывается, содержит все валюты и избранные по умолчанию', async () => {
    await page.click('#fromBtn');
    await page.waitForFunction(() => document.getElementById('picker').open);
    assert.equal(await page.locator('#pickerList .cur-row').count(), CURRENCIES.length);
    assert.equal(await page.locator('#pickerList .cur-row.is-disabled').count(), 0);
    const titles = await page.locator('#pickerList .picker-group-title:visible').allTextContents();
    assert.deepEqual(titles, ['Избранные', 'Все валюты']);
    const favCodes = await page.locator('#pickerList .cur-row:not([hidden])').evaluateAll((rows) => rows.slice(0, 4).map((r) => r.dataset.code));
    assert.deepEqual(favCodes, ['EUR', 'RUB', 'USD', 'UZS']);
    assert.equal(await page.locator('#pickerList .cur-row[data-code="USD"] .cur-pick').getAttribute('aria-current'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'pickerSearch', 'фокус сразу в поиске (ПК)');
    // все флаги загружены
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('#pickerList img.flag')];
      return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0);
    }, null, { timeout: 5000 });
    const broken = await page.locator('#pickerList img.flag').evaluateAll((imgs) => imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src')));
    assert.deepEqual(broken, []);
  });

  await step('поиск по коду, русскому и английскому названию', async () => {
    const visibleCodes = () => page.locator('#pickerList .cur-row:not([hidden])').evaluateAll((rows) => rows.map((r) => r.dataset.code));
    await page.fill('#pickerSearch', 'сум');
    assert.deepEqual(await visibleCodes(), ['UZS']);
    await page.fill('#pickerSearch', 'eur');
    assert.deepEqual(await visibleCodes(), ['EUR']);
    await page.fill('#pickerSearch', 'ФРАНК');
    assert.deepEqual(await visibleCodes(), ['CHF']);
    await page.fill('#pickerSearch', 'dollar');
    assert.deepEqual((await visibleCodes()).sort(), ['AUD', 'CAD', 'HKD', 'NZD', 'SGD', 'TWD', 'USD']);
    await page.fill('#pickerSearch', 'тенге');
    assert.deepEqual(await visibleCodes(), ['KZT']);
    await page.fill('#pickerSearch', 'zzzzz');
    assert.deepEqual(await visibleCodes(), []);
    assert.equal(await page.locator('#pickerEmpty').evaluate((p) => p.hidden), false);
    assert.equal(await page.locator('#pickerList .picker-group-title:visible').count(), 0);
    await page.click('#searchClear');
    assert.equal(await page.locator('#pickerSearch').inputValue(), '');
    assert.equal((await visibleCodes()).length, CURRENCIES.length);
    assert.equal(await page.locator('#pickerEmpty').evaluate((p) => p.hidden), true);
  });

  await step('избранные валюты: звёздочка перемещает валюту и сохраняется', async () => {
    await page.locator('.cur-star[data-star="EUR"]').click();
    assert.equal(await page.locator('.cur-star[data-star="EUR"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.star), 'EUR', 'фокус остаётся на звёздочке');
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null'); return s && !s.favCurrencies.includes('EUR'); });
    await page.locator('.cur-star[data-star="EUR"]').click();
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null'); return s && s.favCurrencies.includes('EUR'); });
    const favCodes = await page.locator('#pickerList .cur-row').evaluateAll((rows) => rows.filter((r) => !r.hidden).slice(0, 4).map((r) => r.dataset.code));
    assert.deepEqual(favCodes, ['EUR', 'RUB', 'USD', 'UZS']);
  });

  await step('выбор валюты из списка, закрытие по Esc и возврат фокуса', async () => {
    await page.fill('#pickerSearch', 'euro');
    await page.locator('.cur-pick[data-pick="EUR"]').click();
    await page.waitForFunction(() => !document.getElementById('picker').open);
    assert.equal(await text(page, '#fromCode'), 'EUR');
    assert.equal(await page.locator('#fromFlag').getAttribute('src'), 'flags/eu.svg');
    assert.equal(await text(page, '#fromName'), 'Евро');
    assert.equal(await text(page, '#fromHint'), 'Евро');
    assert.ok((await page.locator('#fromBtn').getAttribute('aria-label')).includes('Евро, EUR'));
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'EUR', 'UZS'));
    assert.equal(await plain(await text(page, '#rateLine')), expectedRate(cache, 'EUR', 'UZS'));
    assert.equal(await page.locator('.pair-chip[data-f="EUR"][data-t="UZS"]').evaluate((c) => c.classList.contains('is-active')), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'fromBtn');
    // Esc
    await page.click('#toBtn');
    await page.waitForFunction(() => document.getElementById('picker').open);
    assert.equal(await page.locator('#pickerList .cur-row[data-code="UZS"] .cur-pick').getAttribute('aria-current'), 'true');
    assert.equal(await page.locator('#pickerList .cur-row[data-code="EUR"] .cur-pick').getAttribute('aria-current'), null);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('picker').open);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'toBtn');
    // клик по подложке
    await page.click('#toBtn');
    await page.waitForFunction(() => document.getElementById('picker').open);
    await page.mouse.click(20, 20);
    await page.waitForFunction(() => !document.getElementById('picker').open);
  });

  await step('выбор целевой валюты и одинаковые валюты (курс 1)', async () => {
    await openPickerAndChoose(page, 'to', 'руб', 'RUB');
    assert.equal(await text(page, '#toCode'), 'RUB');
    assert.equal(await text(page, '#toName'), 'Российский рубль');
    assert.equal(await page.locator('#toFlag').getAttribute('src'), 'flags/ru.svg');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'EUR', 'RUB'));
    await openPickerAndChoose(page, 'to', 'euro', 'EUR');
    assert.equal(await text(page, '#toCode'), 'EUR');
    assert.equal(await plain(await text(page, '#rateLine')), '1 EUR = 1 EUR');
    assert.ok((await text(page, '#rateSub')).includes('одна и та же валюта'));
    assert.equal(await plain(await text(page, '#result')), '100,00');
    await page.locator('.pair-chip[data-f="USD"][data-t="UZS"]').click();
    assert.equal(await text(page, '#fromCode'), 'USD');
    assert.equal(await text(page, '#toCode'), 'UZS');
  });

  await step('проверка всех валют: перебор через поиск и пересчёт', async () => {
    // Для каждой валюты выбираем её в поле «Получаю» и сверяем результат с эталоном.
    const c = await getCache(page);
    await page.locator('#amount').fill('10');
    await page.locator('#amount').blur();
    for (const cur of CURRENCIES) {
      if (cur.code === 'USD') continue;
      await openPickerAndChoose(page, 'to', cur.code, cur.code);
      assert.equal(await text(page, '#toCode'), cur.code, cur.code);
      assert.equal(await page.locator('#toFlag').getAttribute('src'), `flags/${cur.flag}.svg`);
      assert.equal(await plain(await text(page, '#result')), expectedResult(c, 10, 'USD', cur.code), cur.code);
      assert.ok((await text(page, '#rateLine')).startsWith(`1 USD = `), cur.code);
    }
    await page.locator('.pair-chip[data-f="USD"][data-t="UZS"]').click();
  });

  console.log('  [2] ошибок в консоли:', errors.length ? errors : 'нет');
  await ctx.close();
}

// =====================================================================
console.log('\n[3] Избранные пары, история, тема, сохранение настроек');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  await page.goto(URL);
  await waitReady(page);
  const cache = await getCache(page);

  await step('избранные пары: добавление, применение, удаление', async () => {
    await page.click('#favPairBtn');
    assert.equal(await page.locator('#favPairBtn').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#favPairsEmpty').evaluate((p) => p.hidden), true);
    assert.equal(await page.locator('#favPairs .pair-row').count(), 1);
    assert.equal(await page.locator('#favPairs .pair-codes').textContent(), 'USD → UZS');
    assert.equal(await plain(await text(page, '#favPairs .pair-rate')), expectedRate(cache, 'USD', 'UZS'));
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null'); return s && s.favPairs.length === 1 && s.favPairs[0].f === 'USD'; });
    await page.locator('.pair-chip[data-f="EUR"][data-t="USD"]').click();
    assert.equal(await text(page, '#fromCode'), 'EUR');
    assert.equal(await text(page, '#toCode'), 'USD');
    assert.equal(await page.locator('#favPairBtn').getAttribute('aria-pressed'), 'false');
    await page.click('#favPairBtn');
    assert.equal(await page.locator('#favPairs .pair-row').count(), 2);
    await page.waitForTimeout(250);
    let s = await getSettings(page);
    assert.deepEqual(s.favPairs, [{ f: 'USD', t: 'UZS' }, { f: 'EUR', t: 'USD' }]);
    // применяем избранную пару
    await page.locator('#favPairs .pair-apply[data-f="USD"][data-t="UZS"]').click();
    assert.equal(await text(page, '#fromCode'), 'USD');
    assert.equal(await text(page, '#toCode'), 'UZS');
    assert.equal(await page.locator('#favPairBtn').getAttribute('aria-pressed'), 'true');
    // удаляем пару
    await page.locator('#favPairs .pair-star[data-remove-f="EUR"][data-remove-t="USD"]').click();
    assert.equal(await page.locator('#favPairs .pair-row').count(), 1);
    await page.waitForTimeout(250);
    s = await getSettings(page);
    assert.deepEqual(s.favPairs, [{ f: 'USD', t: 'UZS' }]);
  });

  await step('история: накопление, вкладка, восстановление, очистка', async () => {
    await page.locator('#amount').fill('50');
    await page.locator('#amount').blur(); // запись сразу
    await page.locator('.pair-chip[data-f="USD"][data-t="RUB"]').click();
    await page.locator('#amount').fill('75,5');
    await page.locator('#amount').blur();
    await page.waitForTimeout(200);
    const hist = await getHistory(page);
    assert.equal(hist.length >= 2, true);
    assert.equal(hist[0].a, 75.5);
    assert.equal(hist[0].t, 'RUB');
    assert.equal(hist[1].a, 50);
    assert.equal(hist[1].t, 'UZS');
    assert.equal(await page.locator('#histCount').textContent(), String(hist.length));
    await page.click('#tabHistory');
    assert.equal(await page.locator('#panelHistory').evaluate((p) => p.hidden), false);
    assert.equal(await page.locator('#panelPairs').evaluate((p) => p.hidden), true);
    assert.equal(await page.locator('#historyList .history-item').count(), hist.length);
    const firstText = await plain(await page.locator('#historyList .history-item .h-main').first().textContent());
    assert.ok(firstText.includes('75,5 USD → '), firstText);
    assert.ok(firstText.endsWith(' RUB'), firstText);
    // клик по второй записи восстанавливает сумму и валюты
    await page.locator('#historyList .history-item').nth(1).click();
    assert.equal(await page.locator('#amount').inputValue(), '50');
    assert.equal(await text(page, '#fromCode'), 'USD');
    assert.equal(await text(page, '#toCode'), 'UZS');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 50, 'USD', 'UZS'));
    // клавиатура вкладок
    await page.locator('#tabHistory').focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.locator('#tabPairs').getAttribute('aria-selected'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'tabPairs');
    await page.keyboard.press('End');
    assert.equal(await page.locator('#tabHistory').getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Home');
    // очистка
    await page.click('#tabHistory');
    await page.click('#clearHistory');
    assert.equal(await page.locator('#historyList .history-item').count(), 0);
    assert.equal(await page.locator('#historyEmpty').evaluate((p) => p.hidden), false);
    assert.equal(await page.locator('#clearHistory').evaluate((b) => b.hidden), true);
    assert.equal(await page.locator('#histCount').evaluate((c) => c.hidden), true);
    assert.deepEqual(await getHistory(page), []);
    assert.equal(await text(page, '#toast'), 'История очищена');
  });

  await step('тема: переключение, цвета, meta theme-color, сохранение после перезагрузки', async () => {
    const get = () => page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.body).backgroundColor,
      meta: document.querySelector('meta[name="theme-color"]').content,
      sun: getComputedStyle(document.querySelector('.icon-sun')).display,
      moon: getComputedStyle(document.querySelector('.icon-moon')).display,
    }));
    let t = await get();
    assert.equal(t.theme, 'light');
    assert.equal(t.bg, 'rgb(242, 244, 240)');
    assert.equal(t.meta, '#F2F4F0');
    assert.equal(t.sun, 'none');
    assert.notEqual(t.moon, 'none');
    await page.click('#themeBtn');
    t = await get();
    assert.equal(t.theme, 'dark');
    assert.equal(t.bg, 'rgb(11, 16, 14)');
    assert.equal(t.meta, '#0B100E');
    assert.notEqual(t.sun, 'none');
    assert.equal(t.moon, 'none');
    assert.ok((await page.locator('#themeBtn').getAttribute('aria-label')).includes('светлую'));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null')?.theme === 'dark');
    await page.locator('#amount').fill('321,45');
    await page.locator('#amount').blur();
    await page.waitForTimeout(300);
    await page.reload();
    await waitReady(page);
    t = await get();
    assert.equal(t.theme, 'dark', 'тёмная тема сохранилась');
    assert.equal(await page.locator('#amount').inputValue(), '321,45');
    assert.equal(await page.locator('#clearBtn').evaluate((b) => b.hidden), false);
    // настройки применились сразу, ещё до ответа сети
    const persisted = await getSettings(page);
    assert.equal(persisted.favCurrencies.length, 4);
  });

  await step('сохранение пары, избранного и истории между запусками', async () => {
    await page.reload();
    await waitReady(page);
    const s = await getSettings(page);
    assert.equal(s.favPairs.length, 1);
    assert.equal(s.theme, 'dark');
    const hist = await getHistory(page);
    assert.ok(hist.length >= 1);
    assert.equal(await page.locator('.pair-chip.is-active').count() <= 1, true);
  });

  console.log('  [3] ошибок в консоли:', errors.length ? errors : 'нет');
  await ctx.close();
}

// =====================================================================
console.log('\n[4] Офлайн-режим, кэш, устаревание данных, восстановление сети');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  await page.goto(URL);
  await waitReady(page);
  await waitSwControl(page);
  let swInfo;
  await step('Service Worker активен, все ресурсы приложения в кэше', async () => {
    swInfo = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const keys = await caches.keys();
      const cache = await caches.open(keys.find((k) => k.startsWith('valuta-')));
      const reqs = await cache.keys();
      return { active: !!reg.active, controller: !!navigator.serviceWorker.controller, keys, count: reqs.length };
    });
    assert.equal(swInfo.active, true);
    assert.equal(swInfo.controller, true);
    assert.ok(swInfo.keys.some((k) => k.startsWith('valuta-')));
    assert.ok(swInfo.count >= 80, `в кэше ${swInfo.count} ресурсов`);
  });

  await step('офлайн: приложение открывается, показывает кэш и предупреждение', async () => {
    const cache = await getCache(page);
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('updatedAt')?.textContent.startsWith('Обновлено'), null, { timeout: 10000 });
    await page.waitForFunction(() => !document.getElementById('refreshBtn').classList.contains('is-loading'), null, { timeout: 15000 });
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), false);
    const banner = await text(page, '#banner');
    assert.ok(banner.includes('Нет подключения'), banner);
    assert.ok(banner.includes('сохранённые курсы'), banner);
    assert.equal(await page.locator('#statusDot').evaluate((d) => d.classList.contains('is-warn')), true);
    // смена пары и пересчёт работают офлайн
    await page.locator('.pair-chip[data-f="EUR"][data-t="USD"]').click();
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'EUR', 'USD'));
    // ручное обновление офлайн: сообщение, данные не теряются
    await page.click('#refreshBtn');
    assert.equal(await text(page, '#toast'), 'Нет подключения к интернету');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'EUR', 'USD'));
    await page.locator('.pair-chip[data-f="USD"][data-t="UZS"]').click();
  });

  await step('устаревший кэш явно помечается предупреждением', async () => {
    await page.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('valuta.rates.v1'));
      c.fetchedAt = Date.now() - 50 * 3600 * 1000;
      localStorage.setItem('valuta.rates.v1', JSON.stringify(c));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('updatedAt')?.textContent.startsWith('Обновлено'), null, { timeout: 10000 });
    await page.waitForFunction(() => !document.getElementById('refreshBtn').classList.contains('is-loading'), null, { timeout: 15000 });
    const banner = await text(page, '#banner');
    assert.ok(banner.includes('устарели'), banner);
    assert.ok((await text(page, '#updatedAt')).length > 0);
    // дата получения остаётся старой, а не подменяется текущей
    const shown = await text(page, '#updatedAt');
    const old = await getCache(page);
    assert.equal(shown, `Обновлено: ${formatDateTime(old.fetchedAt)}`);
  });

  await step('возвращение сети: автообновление, предупреждение исчезает', async () => {
    await ctx.setOffline(false);
    await waitFresh(page);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    assert.equal(await page.locator('#statusDot').evaluate((d) => d.classList.contains('is-ok')), true);
    const cache = await getCache(page);
    assert.ok(cache.supplementDate);
  });

  await step('офлайн без кэша: честная ошибка вместо выдуманных курсов, затем восстановление', async () => {
    await ctx.setOffline(true);
    await page.evaluate(() => localStorage.removeItem('valuta.rates.v1'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('refreshBtn').classList.contains('is-loading')
      && document.getElementById('updatedAt').textContent === 'Курсы не загружены', null, { timeout: 15000 });
    assert.equal(await text(page, '#result'), '—');
    assert.equal(await text(page, '#rateLine'), 'Нет данных о курсе');
    assert.equal(await text(page, '#statusSource'), 'Нет данных для расчёта');
    assert.equal(await page.locator('#copyBtn').isDisabled(), true);
    const banner = await text(page, '#banner');
    assert.ok(banner.includes('Нет подключения') || banner.includes('Не удалось загрузить курсы'), banner);
    assert.equal(await page.locator('#banner').evaluate((b) => b.classList.contains('is-error')), true);
    assert.equal(await getCache(page), null, 'кэш не заполняется фиктивными данными');
    // включаем сеть — приложение само обновляет курсы
    await ctx.setOffline(false);
    await waitFresh(page);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    const cache = await getCache(page);
    assert.ok(isValidCache(cache));
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
    assert.equal(await page.locator('#copyBtn').isDisabled(), false);
  });

  console.log('  [4] ошибок в консоли:', errors.length ? errors : 'нет');
  await ctx.close();
}

// =====================================================================
console.log('\n[5] Частичные и полные отказы API');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  await ctx.route('**/open.er-api.com/**', (route) => route.abort());
  await step('Frankfurter без open.er-api: работают валюты ЕЦБ, остальные честно помечены «нет курса»', async () => {
    await page.goto(URL);
    await waitReady(page);
    const cache = await getCache(page);
    assert.ok(isValidCache(cache));
    assert.equal(cache.primary, 'frankfurter');
    assert.equal(cache.supplementDate, null);
    assert.ok(cache.rates.EUR > 0);
    assert.equal('UZS' in cache.rates, false);
    const banner = await text(page, '#banner');
    assert.ok(banner.includes('Часть курсов временно недоступна'), banner);
    assert.ok(banner.includes(String(CODES.length - Object.keys(cache.rates).length)), banner);
    assert.equal(await text(page, '#result'), '—');
    assert.equal(await page.locator('#resultNote').evaluate((n) => n.hidden), false);
    assert.equal(await text(page, '#resultNote'), 'курс недоступен');
    assert.ok((await text(page, '#rateLine')).includes('временно недоступен'));
    assert.equal(await page.locator('#copyBtn').isDisabled(), true);
    // в выборе валют UZS недоступен, USD доступен
    await page.click('#fromBtn');
    await page.waitForFunction(() => document.getElementById('picker').open);
    assert.equal(await page.locator('#pickerList .cur-row[data-code="UZS"]').evaluate((r) => r.classList.contains('is-disabled')), true);
    assert.equal(await page.locator('#pickerList .cur-pick[data-pick="UZS"]').isDisabled(), true);
    assert.equal(await page.locator('#pickerList .cur-row[data-code="EUR"]').evaluate((r) => r.classList.contains('is-disabled')), false);
    assert.equal(await page.locator('#pickerList .cur-row[data-code="UZS"] .cur-pick').isDisabled(), true);
    await page.fill('#pickerSearch', 'euro');
    await page.locator('.cur-pick[data-pick="EUR"]').click();
    await page.waitForFunction(() => !document.getElementById('picker').open);
    assert.equal(await text(page, '#fromCode'), 'EUR');
    // USD доступен всегда — переключаем целевую валюту на USD
    await openPickerAndChoose(page, 'to', 'usd', 'USD');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'EUR', 'USD'));
    assert.equal(await page.locator('#copyBtn').isDisabled(), false);
  });

  await step('после восстановления open.er-api кнопка «Обновить» возвращает все валюты', async () => {
    await ctx.unroute('**/open.er-api.com/**');
    await page.click('#refreshBtn');
    await waitFresh(page);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    const cache = await getCache(page);
    assert.ok(cache.supplementDate);
    assert.ok(cache.rates.UZS > 0);
    assert.equal(await text(page, '#toast'), 'Курсы обновлены');
    await page.locator('.pair-chip[data-f="USD"][data-t="UZS"]').click();
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
    assert.equal(await page.locator('#copyBtn').isDisabled(), false);
  });
  console.log('  [5a] ошибок в консоли:', errors.length ? errors.filter((e) => !/Failed to fetch|ERR_FAILED|net::/.test(e)) : 'нет');
  await ctx.close();
}

{
  const { ctx, page, errors } = await newDesktop();
  await ctx.route('**/api.frankfurter.dev/**', (route) => route.abort());
  await step('open.er-api без Frankfurter: все валюты доступны из резервного источника', async () => {
    await page.goto(URL);
    await waitReady(page);
    const cache = await getCache(page);
    assert.equal(cache.primary, 'erapi');
    assert.equal(cache.supplementDate, null);
    assert.equal(CODES.filter((c) => !(c in cache.rates)).length, 0);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    const src = await text(page, '#statusSource');
    assert.ok(src.startsWith('Курсы: open.er-api.com на '), src);
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
    assert.equal(await text(page, '#toast'), '');
  });
  console.log('  [5b] ошибок в консоли:', errors.length ? errors.filter((e) => !/Failed to fetch|ERR_FAILED|net::/.test(e)) : 'нет');
  await ctx.close();
}

{
  const { ctx, page, errors } = await newDesktop();
  await ctx.route(API_RE, (route) => route.abort());
  await step('оба API недоступны при первом запуске: ошибка без фиктивных курсов, ручное обновление работает', async () => {
    await page.goto(URL);
    await page.waitForFunction(() => !document.getElementById('refreshBtn').classList.contains('is-loading')
      && document.getElementById('updatedAt').textContent === 'Курсы не загружены', null, { timeout: 20000 });
    assert.equal(await text(page, '#result'), '—');
    assert.equal(await text(page, '#rateLine'), 'Нет данных о курсе');
    const banner = await text(page, '#banner');
    assert.ok(banner.includes('Не удалось загрузить курсы'), banner);
    assert.equal(await page.locator('#copyBtn').isDisabled(), true);
    assert.equal(await getCache(page), null);
    // выбор валют: все строки недоступны
    await page.click('#fromBtn');
    await page.waitForFunction(() => document.getElementById('picker').open);
    assert.equal(await page.locator('#pickerList .cur-row.is-disabled').count(), CURRENCIES.length);
    await page.keyboard.press('Escape');
    // сеть вернулась — ручное обновление
    await ctx.unroute(API_RE);
    await page.click('#refreshBtn');
    await waitFresh(page);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    const cache = await getCache(page);
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 100, 'USD', 'UZS'));
    assert.equal(await text(page, '#toast'), 'Курсы обновлены');
  });
  console.log('  [5c] ошибок в консоли:', errors.length ? errors.filter((e) => !/Failed to fetch|ERR_FAILED|net::/.test(e)) : 'нет');
  await ctx.close();
}

// =====================================================================
console.log('\n[6] Адаптивность, отсутствие горизонтальной прокрутки, клавиатура');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  await page.goto(URL);
  await waitReady(page);
  await waitSwControl(page);

  await step('на всех ширинах нет горизонтальной прокрутки (обычные и максимальные суммы)', async () => {
    const sizes = [[320, 640], [360, 780], [390, 844], [414, 896], [600, 900], [768, 1024], [820, 1180], [1024, 768], [1280, 800], [1440, 900]];
    for (const [w, h] of sizes) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(60);
      for (const amount of ['100', '999999999999,99999999']) {
        await page.locator('#amount').fill(amount);
        await page.locator('#amount').blur();
        const m = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, iw: window.innerWidth,
        }));
        assert.ok(m.sw <= m.iw && m.bw <= m.iw, `переполнение при ${w}px, сумма ${amount}: ${JSON.stringify(m)}`);
      }
    }
    await page.locator('#amount').fill('100');
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await step('диалог выбора валюты не выходит за пределы экрана на мобильных', async () => {
    for (const [w, h] of [[320, 568], [360, 640], [390, 844], [740, 360]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(80);
      await page.click('#fromBtn');
      await page.waitForFunction(() => document.getElementById('picker').open);
      await page.waitForTimeout(320); // ждём завершения анимации появления
      const m = await page.evaluate(() => {
        const sheet = document.querySelector('.picker-sheet').getBoundingClientRect();
        return { left: sheet.left, right: sheet.right, top: sheet.top, bottom: sheet.bottom, iw: innerWidth, ih: innerHeight };
      });
      assert.ok(m.left >= -0.5 && m.right <= m.iw + 0.5, `ширина диалога при ${w}x${h}: ${JSON.stringify(m)}`);
      assert.ok(m.top >= -0.5 && m.bottom <= m.ih + 0.5, `высота диалога при ${w}x${h}: ${JSON.stringify(m)}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      assert.equal(overflow, true);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('picker').open);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await step('горячие клавиши, фокус и ARIA-атрибуты', async () => {
    for (const id of ['themeBtn', 'refreshBtn', 'swapBtn', 'installBtn']) {
      assert.ok((await page.locator(`#${id}`).getAttribute('aria-label')) || id === 'installBtn');
    }
    assert.equal(await page.locator('#result').getAttribute('aria-live'), 'polite');
    assert.equal(await page.locator('#favPairBtn').getAttribute('aria-pressed'), 'false');
    await page.locator('#amount').focus();
    await page.locator('#amount').fill('100');
    await page.keyboard.press('Alt+KeyS');
    assert.equal(await text(page, '#fromCode'), 'UZS');
    await page.keyboard.press('Alt+KeyS');
    assert.equal(await text(page, '#fromCode'), 'USD');
    await page.keyboard.press('Alt+KeyR');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Курсы обновлены', null, { timeout: 15000 });
    await waitFresh(page);
    // Enter в поле ввода сохраняет в историю и снимает фокус
    await page.locator('#amount').fill('42');
    await page.locator('#amount').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    assert.equal((await getHistory(page))[0].a, 42);
    assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'amount');
  });

  console.log('  [6] ошибок в консоли:', errors.length ? errors : 'нет');
  await ctx.close();
}

// =====================================================================
console.log('\n[7] Установка PWA: manifest, иконки, метрики загрузки');
// =====================================================================
{
  const { ctx, page, errors } = await newDesktop();
  await page.goto(URL);
  await waitReady(page);
  await waitSwControl(page);
  await step('manifest и иконки корректны', async () => {
    const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
    assert.equal(manifest.short_name, 'Valuta');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, './');
    const sizes = manifest.icons.map((i) => `${i.sizes}:${i.purpose || 'any'}`);
    assert.ok(sizes.includes('192x192:any') && sizes.includes('512x512:any') && sizes.includes('512x512:maskable'));
    for (const icon of manifest.icons) {
      const res = await page.request.get(new globalThis.URL(icon.src, URL).href);
      assert.equal(res.status(), 200, icon.src);
      assert.ok((await res.body()).length > 1000, icon.src);
    }
    const linkChecks = await page.evaluate(() => ({
      manifest: !!document.querySelector('link[rel="manifest"]').href,
      touch: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
      favicon: document.querySelector('link[rel="icon"]')?.getAttribute('href'),
      theme: document.querySelector('meta[name="theme-color"]')?.content,
      viewport: document.querySelector('meta[name="viewport"]')?.content,
    }));
    assert.equal(linkChecks.touch, 'icons/apple-touch-icon.png');
    assert.ok(linkChecks.viewport.includes('viewport-fit=cover'));
    assert.ok(linkChecks.theme);
  });

  await step('метрики загрузки и размер ресурсов', async () => {
    const perf = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const res = performance.getEntriesByType('resource');
      const local = res.filter((r) => r.name.startsWith(location.origin));
      return {
        dcl: Math.round(nav.domContentLoadedEventEnd),
        load: Math.round(nav.loadEventEnd),
        fcp: Math.round((performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime || 0),
        requests: local.length,
        transferKB: Math.round(local.reduce((s, r) => s + (r.transferSize || 0), 0) / 1024),
        decodedKB: Math.round(local.reduce((s, r) => s + (r.decodedBodySize || 0), 0) / 1024),
        scripts: local.filter((r) => /\.js$/.test(r.name)).map((r) => ({ name: r.name.split('/').pop(), decodedKB: Math.round(r.decodedBodySize / 1024) })),
      };
    });
    console.log('      метрики (локальный сервер, headless):', JSON.stringify(perf));
    assert.ok(perf.dcl < 1500, `DOMContentLoaded ${perf.dcl} мс`);
    assert.ok(perf.scripts.reduce((s, x) => s + x.decodedKB, 0) < 120, 'JS должен быть компактным');
  });
  await step('нет ошибок JavaScript за время тестов установки', async () => {
    assert.deepEqual(errors, []);
  });
  await ctx.close();
}

// =====================================================================
console.log('\n[8] Языки интерфейса: русский и английский');
// =====================================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', colorScheme: 'light' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new globalThis.URL(URL).origin });
  const page = await ctx.newPage();
  const errors = watch(page);
  const noCyrillic = async () => assert.equal(/[А-Яа-яЁё]/.test(await page.locator('body').innerText()), false, 'в английском интерфейсе не должно быть кириллицы');

  await step('en-US браузер: английский по умолчанию, все статические и динамические тексты, формат чисел', async () => {
    await page.goto(URL);
    await waitReady(page);
    const cache = await getCache(page);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.equal(await page.title(), 'Valuta — currency converter');
    assert.equal(await text(page, 'label[for="amount"]'), 'You give');
    assert.equal(await text(page, '#toLabel'), 'You get');
    assert.equal(await text(page, '#clearBtn'), 'Clear');
    assert.equal(await text(page, '.quick-label'), 'Amount');
    assert.equal(await text(page, '#tabPairs'), 'Pairs');
    assert.ok((await plain(await text(page, '#tabHistory'))).startsWith('History'));
    assert.ok((await text(page, '#favPairsEmpty')).startsWith('Tap the star'));
    assert.ok((await text(page, '.footer-note')).startsWith('Rates are for reference only'));
    assert.equal(await page.locator('.watermark').getAttribute('title'), 'Author: r4ll3z');
    assert.equal(await text(page, '#fromName'), 'US Dollar');
    assert.equal(await text(page, '#toName'), 'Uzbekistani Som');
    assert.equal(await text(page, '#fromHint'), 'US Dollar');
    assert.equal(await text(page, '#toHint'), 'Uzbekistani Som');
    assert.equal(await page.locator('#fromBtn').getAttribute('aria-label'), 'Source currency: US Dollar, USD. Change');
    assert.equal(await page.locator('#toBtn').getAttribute('aria-label'), 'Target currency: Uzbekistani Som, UZS. Change');
    assert.equal(await page.locator('#swapBtn').getAttribute('aria-label'), 'Swap currencies');
    assert.equal(await page.locator('#swapBtn').getAttribute('title'), 'Swap currencies (Alt+S)');
    assert.equal(await page.locator('#refreshBtn').getAttribute('aria-label'), 'Refresh rates');
    assert.equal(await page.locator('#refreshBtn').getAttribute('title'), 'Refresh rates (Alt+R)');
    assert.equal(await page.locator('#copyBtn').getAttribute('title'), 'Copy result');
    assert.equal(await page.locator('#themeBtn').getAttribute('aria-label'), 'Switch to dark theme');
    assert.equal(await page.locator('.lang-btn[data-lang="en"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.lang-btn[data-lang="ru"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.lang-btn[data-lang="en"]').evaluate((b) => b.classList.contains('is-active')), true);

    const expected = plain(formatResult(convert(100, 'USD', 'UZS', cache.rates), 'en-US'));
    assert.equal(expected, '1,224,316.46');
    assert.equal(await text(page, '#result'), expected);
    assert.equal(await text(page, '#rateLine'), `1 USD = ${formatRate(pairRate('USD', 'UZS', cache.rates), 'en-US')} UZS`);
    assert.equal(await text(page, '#rateLine'), '1 USD = 12,243.16 UZS');
    assert.equal(await text(page, '#updatedAt'), `Updated: ${formatDateTime(cache.fetchedAt, 'en-US')}`);
    assert.equal(await text(page, '#statusSource'),
      `Rates: ECB (Frankfurter) as of ${formatRateDate(cache.date, 'en-US')} · open.er-api.com as of ${formatRateDate(cache.supplementDate, 'en-US')}`);
    assert.equal(await page.locator('#banner').evaluate((b) => b.hidden), true);
    assert.equal(await page.locator('.lang-btn[data-lang="en"]').isVisible(), true);
    await noCyrillic();
  });

  await step('английский ввод и история: точка как разделитель, запятая как группировка', async () => {
    const cache = await getCache(page);
    const input = page.locator('#amount');
    await input.fill('');
    await input.pressSequentially('1234.56', { delay: 25 });
    assert.equal(await input.inputValue(), '1234.56');
    assert.equal(await text(page, '#result'), plain(formatResult(convert(1234.56, 'USD', 'UZS', cache.rates), 'en-US')));
    await input.fill('12,5');
    assert.equal(await input.inputValue(), '12.5');
    assert.equal(await text(page, '#result'), plain(formatResult(convert(12.5, 'USD', 'UZS', cache.rates), 'en-US')));
    await input.fill('1,234.56');
    assert.equal(await input.inputValue(), '1234.56');
    await input.fill('12,');
    assert.equal(await input.inputValue(), '12.');
    await input.blur();
    assert.equal(await input.inputValue(), '12');
    await page.locator('.quick .chip[data-amount="1000"]').click();
    assert.equal(await input.inputValue(), '1000');
    await page.waitForTimeout(1650);
    const hist = await getHistory(page);
    assert.equal(hist[0].a, 1000);
    await page.click('#tabHistory');
    const mainText = await page.locator('#historyList .history-item .h-main').first().textContent();
    assert.ok(mainText.includes('1,000 USD → '), mainText);
    const timeText = await page.locator('#historyList .history-item .h-time').first().textContent();
    assert.match(timeText, /^today, \d{2}:\d{2}$/);
    assert.equal(await page.locator('#clearHistory').textContent(), 'Clear');
    await page.click('#tabPairs');
  });

  await step('выбор валюты на английском: поиск по русским и английским названиям, звёздочки, подписи', async () => {
    const cache = await getCache(page);
    await page.click('#fromBtn');
    await page.waitForFunction(() => document.getElementById('picker').open);
    assert.equal(await text(page, '#pickerTitle'), 'Choose a currency');
    assert.equal(await page.locator('#pickerClose').getAttribute('aria-label'), 'Close');
    assert.equal(await page.locator('#pickerSearch').getAttribute('placeholder'), 'Search by code or name');
    assert.equal(await page.locator('#pickerSearch').getAttribute('aria-label'), 'Search currency');
    assert.deepEqual(await page.locator('#pickerList .picker-group-title:visible').allTextContents(), ['Favourites', 'All currencies']);
    const favCodes = await page.locator('#pickerList .cur-row:not([hidden])').evaluateAll((rows) => rows.slice(0, 4).map((r) => r.dataset.code));
    assert.deepEqual(favCodes, ['EUR', 'RUB', 'USD', 'UZS']);
    assert.equal(await text(page, '#pickerList .cur-row[data-code="USD"] .cur-pick-name'), 'US Dollar');
    assert.equal(await text(page, '#pickerList .cur-row[data-code="EUR"] .cur-pick-name'), 'Euro');
    assert.equal(await text(page, '#pickerList .cur-row[data-code="RUB"] .cur-pick-name'), 'Russian Ruble');
    assert.equal(await page.locator('.cur-star[data-star="EUR"]').getAttribute('aria-label'), 'Remove Euro from favourite currencies');
    assert.equal(await page.locator('.cur-star[data-star="EUR"]').getAttribute('title'), 'Remove from favourites');
    const visibleCodes = () => page.locator('#pickerList .cur-row:not([hidden])').evaluateAll((rows) => rows.map((r) => r.dataset.code));
    await page.fill('#pickerSearch', 'евро');
    assert.deepEqual(await visibleCodes(), ['EUR'], 'поиск по русскому названию работает и в английском интерфейсе');
    assert.equal(await page.locator('#pickerEmpty').evaluate((p) => p.hidden), true);
    await page.fill('#pickerSearch', 'франк');
    assert.deepEqual(await visibleCodes(), ['CHF']);
    await page.fill('#pickerSearch', 'zzzz');
    assert.deepEqual(await visibleCodes(), []);
    assert.equal(await page.locator('#pickerEmpty').evaluate((p) => p.hidden), false);
    assert.equal(await text(page, '#pickerEmpty'), 'Nothing found. Try another query.');
    await page.locator('#searchClear').click();
    assert.equal((await visibleCodes()).length, CURRENCIES.length);
    await page.locator('.cur-star[data-star="EUR"]').click();
    assert.equal(await page.locator('.cur-star[data-star="EUR"]').getAttribute('aria-label'), 'Add Euro to favourite currencies');
    assert.equal(await page.locator('.cur-star[data-star="EUR"]').getAttribute('title'), 'Add to favourites');
    await page.locator('.cur-star[data-star="EUR"]').click();
    await page.fill('#pickerSearch', 'euro');
    await page.locator('.cur-pick[data-pick="EUR"]').click();
    await page.waitForFunction(() => !document.getElementById('picker').open);
    await page.locator('.quick .chip[data-amount="1000"]').click();
    assert.equal(await text(page, '#fromName'), 'Euro');
    assert.equal(await page.locator('#fromBtn').getAttribute('aria-label'), 'Source currency: Euro, EUR. Change');
    assert.equal(await page.locator('.pair-chip[data-f="EUR"][data-t="UZS"]').getAttribute('aria-label'), 'Pair Euro — Uzbekistani Som');
    assert.equal(await text(page, '#result'), plain(formatResult(convert(1000, 'EUR', 'UZS', cache.rates), 'en-US')));
    await page.fill('#amount', '12.5');
    await noCyrillic();
  });

  await step('переключение на русский: тексты, названия валют, разделитель в поле и формат чисел', async () => {
    const cache = await getCache(page);
    await page.click('.lang-btn[data-lang="ru"]');
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ru');
    assert.equal(await page.title(), 'Valuta — конвертер валют');
    assert.equal(await page.locator('#amount').inputValue(), '12,5', 'точка превращается в запятую без потери числа');
    assert.equal(await text(page, 'label[for="amount"]'), 'Отдаю');
    assert.equal(await text(page, '#toLabel'), 'Получаю');
    assert.equal(await text(page, '#fromName'), 'Евро');
    assert.equal(await text(page, '#toName'), 'Узбекский сум');
    assert.equal(await text(page, '.quick-label'), 'Сумма');
    assert.equal(await plain(await text(page, '#tabPairs')), 'Пары');
    assert.ok((await plain(await text(page, '#tabHistory'))).startsWith('История'));
    assert.ok((await text(page, '.footer-note')).startsWith('Курсы носят справочный характер'));
    assert.equal(await page.locator('#themeBtn').getAttribute('aria-label'), 'Включить тёмную тему');
    assert.equal(await page.locator('#refreshBtn').getAttribute('aria-label'), 'Обновить курсы');
    assert.equal(await page.locator('.lang-btn[data-lang="ru"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.lang-btn[data-lang="en"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await plain(await text(page, '#result')), expectedResult(cache, 12.5, 'EUR', 'UZS'));
    assert.equal(await plain(await text(page, '#rateLine')), expectedRate(cache, 'EUR', 'UZS'));
    assert.ok((await text(page, '#updatedAt')).startsWith('Обновлено: '));
    assert.ok((await text(page, '#statusSource')).includes('ЕЦБ (Frankfurter) на'));
    assert.ok((await page.locator('#fromBtn').getAttribute('aria-label')).startsWith('Исходная валюта: Евро, EUR'));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null')?.lang === 'ru');
    await page.click('#favPairBtn');
    assert.equal(await page.locator('#favPairBtn').getAttribute('aria-label'), 'Убрать пару EUR → UZS из избранного');
    assert.equal(await text(page, '#toast'), 'Пара добавлена в избранное');
    await page.click('#favPairBtn');
    assert.equal(await text(page, '#toast'), 'Пара удалена из избранного');
    await page.waitForTimeout(250);
    await page.reload();
    await waitReady(page);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ru');
    assert.equal(await text(page, '#fromName'), 'Евро');
    assert.equal(await page.locator('#amount').inputValue(), '12,5');
  });

  await step('выбор языка сохраняется; обратное переключение на EN и мобильная шапка', async () => {
    const cache = await getCache(page);
    await page.click('.lang-btn[data-lang="en"]');
    assert.equal(await page.locator('#amount').inputValue(), '12.5');
    assert.equal(await text(page, '#fromName'), 'Euro');
    assert.equal(await text(page, '#result'), plain(formatResult(convert(12.5, 'EUR', 'UZS', cache.rates), 'en-US')));
    await page.click('#themeBtn');
    assert.equal(await page.locator('#themeBtn').getAttribute('aria-label'), 'Switch to light theme');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null')?.lang === 'en');
    await page.reload();
    await waitReady(page);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.locator('#themeBtn').getAttribute('aria-label'), 'Switch to light theme');
    assert.equal(await text(page, '#fromName'), 'Euro');
    assert.equal(await page.locator('#amount').inputValue(), '12.5');
    for (const [w, h] of [[360, 780], [320, 640], [740, 360]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(80);
      const m = await page.evaluate(() => {
        const sw = document.querySelector('.lang-switch').getBoundingClientRect();
        return { overflow: document.documentElement.scrollWidth <= innerWidth, left: sw.left, right: sw.right, top: sw.top, bottom: sw.bottom, w: innerWidth, h: innerHeight };
      });
      assert.equal(m.overflow, true, `горизонтальная прокрутка при ${w}x${h}`);
      assert.ok(m.left >= 0 && m.right <= m.w && m.top >= 0 && m.bottom <= m.h, `переключатель языка вне экрана при ${w}x${h}: ${JSON.stringify(m)}`);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('.lang-btn[data-lang="en"]').click();
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.deepEqual(errors, [], 'ошибок JS нет');
  });

  console.log('  [8] ошибок в консоли:', errors.length ? errors : 'нет');
  await ctx.close();
}

// =====================================================================
console.log(`\nИтого: ${passed} проверок пройдено, ${failures.length} провалено.`);
if (failures.length) {
  for (const f of failures) console.log(`\nFAILED: ${f.name}\n${f.err.stack || f.err}`);
  await browser.close();
  process.exit(1);
}
await browser.close();
