import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CURRENCIES, BY_CODE, CODES } from '../app/js/currencies.js';
import {
  parseFrankfurter, parseErApi, buildCache, isValidCache, isStale, convert, pairRate,
  sanitizeAmountInput, tidyAmount, parseAmount, fetchRates, API, CACHE_VERSION, STALE_MS,
} from '../app/js/rates.js';
import {
  resultFractionDigits, formatMoney, formatResult, formatRate, toPlainNumber,
  formatDateTime, formatRateDate, formatAge, formatHistoryTime,
} from '../app/js/format.js';
import { LANGS, detectLang, isLang, translate, localeOf, dictKeys } from '../app/js/i18n.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plain = (s) => s.replace(/[  ]/g, ' ');

// ---------- Справочник валют ----------

test('справочник: коды уникальны, поля заполнены, флаги существуют', () => {
  assert.ok(CURRENCIES.length >= 60, 'должно быть не меньше 60 валют');
  const seen = new Set();
  for (const c of CURRENCIES) {
    assert.match(c.code, /^[A-Z]{3}$/);
    assert.ok(!seen.has(c.code), `дубликат ${c.code}`);
    seen.add(c.code);
    assert.ok(c.ru.length > 2 && c.en.length > 2 && c.flag.length === 2);
    assert.ok(existsSync(path.join(root, 'app', 'flags', `${c.flag}.svg`)), `нет флага ${c.flag}.svg для ${c.code}`);
    assert.equal(BY_CODE.get(c.code), c);
  }
  for (const required of ['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'UZS', 'RUB', 'KZT', 'TRY', 'CHF', 'CAD', 'AUD', 'INR']) {
    assert.ok(BY_CODE.has(required), `нет обязательной валюты ${required}`);
  }
  assert.deepEqual(CODES, CURRENCIES.map((c) => c.code));
});

// ---------- Разбор ответов API ----------

const FRANKFURTER_SAMPLE = {
  amount: 1.0, base: 'USD', date: '2026-12-16',
  rates: { EUR: 0.93423, GBP: 0.78368, JPY: 162.01, CNY: 6.7118, AUD: 1.5623, USD: 999, BAD: -1 },
};
const ER_SAMPLE = {
  result: 'success', base_code: 'USD', time_last_update_unix: 1797465752,
  time_last_update_utc: 'Thu, 17 Dec 2026 00:02:32 +0000',
  rates: {
    EUR: 0.935267, UZS: 12243.164617, RUB: 83.30844, KZT: 520.1, TRY: 42.6,
    AUD: 1.5623, CAD: 1.4444, CHF: 0.87126, CNY: 6.7118, CZK: 22.906, DKK: 6.9841,
    HKD: 7.8343, HUF: 343.31, IDR: 18412, ILS: 3.3787, INR: 92.1, JPY: 162.01,
    KRW: 1351.5, MXN: 19.8645, MYR: 4.181, NOK: 10.1238, NZD: 1.8739, PHP: 64.036,
    PLN: 4.1744, SEK: 10.6208, SGD: 1.3027, THB: 33.99, ZAR: 17.6734, GBP: 0.7841,
    'bad': 'x', NEG: -5,
  },
};

test('parseFrankfurter: берёт только поддерживаемые валюты и требует базу USD', () => {
  const p = parseFrankfurter(FRANKFURTER_SAMPLE);
  assert.equal(p.date, '2026-12-16');
  assert.equal(p.rates.USD, 1);
  assert.equal(p.rates.EUR, 0.93423);
  assert.ok(!('BAD' in p.rates) && !('XYZ' in p.rates));
  assert.ok(!('UZS' in p.rates));
  assert.throws(() => parseFrankfurter({ ...FRANKFURTER_SAMPLE, base: 'EUR' }));
  assert.throws(() => parseFrankfurter({ ...FRANKFURTER_SAMPLE, date: '16.12.2026' }));
  assert.throws(() => parseFrankfurter(null));
  assert.throws(() => parseFrankfurter({ base: 'USD', date: '2026-12-16', rates: { EUR: -1 } }));
});

test('parseErApi: проверяет успех, базу, дату и отбрасывает мусорные значения', () => {
  const p = parseErApi(ER_SAMPLE);
  assert.equal(p.date, '2026-12-17'); // unix -> UTC дата
  assert.equal(p.rates.UZS, 12243.164617);
  assert.equal(p.rates.USD, 1);
  assert.ok(!('bad' in p.rates) && !('NEG' in p.rates));
  assert.throws(() => parseErApi({ ...ER_SAMPLE, result: 'error' }));
  assert.throws(() => parseErApi({ ...ER_SAMPLE, base_code: 'EUR' }));
  assert.throws(() => parseErApi({ ...ER_SAMPLE, rates: { USD: 1 } }));
  const noDate = parseErApi({ result: 'success', base_code: 'USD', rates: ER_SAMPLE.rates });
  assert.equal(noDate.date, null);
});

// ---------- Слияние и кэш ----------

test('buildCache: Frankfurter основной, open.er-api дополняет отсутствующие валюты', () => {
  const f = parseFrankfurter(FRANKFURTER_SAMPLE);
  const e = parseErApi(ER_SAMPLE);
  const cache = buildCache({ frankfurter: f, erapi: e }, 1000);
  assert.equal(cache.v, CACHE_VERSION);
  assert.equal(cache.primary, 'frankfurter');
  assert.equal(cache.date, '2026-12-16');
  assert.equal(cache.supplementDate, '2026-12-17');
  assert.equal(cache.fetchedAt, 1000);
  assert.equal(cache.rates.EUR, 0.93423, 'приоритет у Frankfurter');
  assert.equal(cache.rates.UZS, 12243.164617, 'UZS берётся из open.er-api');
  assert.equal(cache.rates.RUB, 83.30844);
  assert.equal(cache.rates.USD, 1);
  assert.ok(isValidCache(cache));
});

test('buildCache: только один источник и ошибка при отсутствии обоих', () => {
  const onlyEr = buildCache({ erapi: parseErApi(ER_SAMPLE) }, 5);
  assert.equal(onlyEr.primary, 'erapi');
  assert.equal(onlyEr.supplementDate, null);
  assert.equal(onlyEr.date, '2026-12-17');

  const onlyF = buildCache({ frankfurter: parseFrankfurter(FRANKFURTER_SAMPLE) }, 6);
  assert.equal(onlyF.primary, 'frankfurter');
  assert.equal(onlyF.supplementDate, null);
  assert.equal(onlyF.rates.UZS, undefined);

  assert.throws(() => buildCache({}, 7));
});

test('isValidCache и isStale отсекают повреждённые и устаревшие данные', () => {
  const f = parseFrankfurter(FRANKFURTER_SAMPLE);
  const cache = buildCache({ frankfurter: f }, 10_000);
  assert.equal(isValidCache(cache), true);
  assert.equal(isValidCache(null), false);
  assert.equal(isValidCache({ ...cache, v: 99 }), false);
  assert.equal(isValidCache({ ...cache, fetchedAt: 'x' }), false);
  assert.equal(isValidCache({ ...cache, rates: { USD: 2, EUR: 1 } }), false);
  assert.equal(isValidCache({ ...cache, rates: { USD: 1, EUR: Infinity } }), false);
  assert.equal(isValidCache({ ...cache, primary: 'other' }), false);
  assert.equal(isValidCache({ ...cache, date: 'nope' }), false);

  assert.equal(isStale(cache, 10_000 + STALE_MS), false);
  assert.equal(isStale(cache, 10_000 + STALE_MS + 1), true);
  assert.equal(isStale(null), true);
});

// ---------- Расчёты ----------

test('convert: точность, кросс-курсы, одинаковые валюты и защита от плохих данных', () => {
  const rates = { USD: 1, EUR: 0.93423, UZS: 12243.164617, JPY: 162.01, KWD: 0.3067 };
  assert.equal(convert(100, 'USD', 'UZS', rates), 1_224_316.4617);
  assert.equal(convert(0, 'USD', 'EUR', rates), 0);
  assert.equal(convert(250, 'EUR', 'EUR', rates), 250);

  // Кросс-курс EUR -> UZS через доллар.
  const expected = (100 / rates.EUR) * rates.UZS;
  assert.ok(Math.abs(convert(100, 'EUR', 'UZS', rates) - expected) < 1e-9);
  // Обратный курс возвращает исходную сумму.
  const back = convert(convert(123.45, 'EUR', 'JPY', rates), 'JPY', 'EUR', rates);
  assert.ok(Math.abs(back - 123.45) < 1e-9);
  assert.ok(Math.abs(pairRate('USD', 'UZS', rates) - 12243.164617) < 1e-12);
  assert.ok(Math.abs(pairRate('UZS', 'USD', rates) - 1 / 12243.164617) < 1e-18);

  // Малые суммы не превращаются в ноль.
  assert.ok(convert(0.00000001, 'USD', 'UZS', rates) > 0);

  // Защита от деления на ноль, отсутствующих курсов и некорректных сумм.
  assert.equal(convert(10, 'USD', 'XXX', rates), null);
  assert.equal(convert(10, 'USD', 'EUR', { USD: 0, EUR: 1 }), null);
  assert.equal(convert(10, 'USD', 'EUR', null), null);
  assert.equal(convert(NaN, 'USD', 'EUR', rates), null);
  assert.equal(convert(-5, 'USD', 'EUR', rates), null);
  assert.equal(convert('10', 'USD', 'EUR', rates), null);
});

// ---------- Ввод суммы ----------

test('sanitizeAmountInput: фильтрация, разделители, лимиты', () => {
  const cases = [
    ['', ''], ['12,5', '12,5'], ['12.5', '12,5'], ['12,50', '12,50'], ['abc', ''],
    ['1 234,56', '1234,56'], ['1,234.56', '1234,56'], ['1.234,56', '1234,56'],
    ['1,234,567', '1234567'], ['1.234.567', '1234567'], ['1,234,56.7', '123456,7'],
    ['00012', '12'], ['00', '0'], ['0,5', '0,5'], [',5', '0,5'], ['.5', '0,5'],
    ['12,,3', '12,3'], ['12.3.4', '12,34'], ['.', '0,'], ['-42', '42'],
    ['12,123456789', '12,12345678'], ['1234567890123', '123456789012'],
    ['999999999999,999999999', '999999999999,99999999'], ['1e5', '15'], ['  7 ', '7'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(sanitizeAmountInput(input), expected, `вход: ${JSON.stringify(input)}`);
  }
});

test('tidyAmount и parseAmount: дробные, пустые и некорректные значения', () => {
  assert.equal(tidyAmount('12,'), '12');
  assert.equal(tidyAmount('12,500'), '12,5');
  assert.equal(tidyAmount('0,000'), '0');
  assert.equal(tidyAmount('00012,30'), '12,3');
  assert.equal(tidyAmount(''), '');
  assert.equal(tidyAmount(',5'), '0,5');

  assert.deepEqual(parseAmount(''), { value: null, empty: true });
  assert.deepEqual(parseAmount('   '), { value: null, empty: true });
  assert.equal(parseAmount('100').value, 100);
  assert.equal(parseAmount('12,5').value, 12.5);
  assert.equal(parseAmount('12.5').value, 12.5);
  assert.equal(parseAmount('1 234,56').value, 1234.56);
  assert.equal(parseAmount('1,234.56').value, 1234.56);
  assert.equal(parseAmount('1.234,56').value, 1234.56);
  assert.equal(parseAmount('0,00000001').value, 1e-8);
  assert.equal(parseAmount(',').value, 0);
  assert.equal(parseAmount('.').value, 0);
  assert.equal(parseAmount('12,').value, 12);
  assert.ok(parseAmount('abc').error);
  assert.ok(parseAmount('999999999999,99999999').error, 'переполнение должно отклоняться');
  assert.equal(parseAmount('999999999999').value, 999999999999, '12 цифр допустимы');
  assert.equal(parseAmount('999999999999,99').value, 999999999999.99);
  assert.equal(parseAmount('1000000000000').value, 100000000000, 'лишние цифры отсекаются санитайзером');
});

// ---------- Форматирование ----------

test('resultFractionDigits: обычные суммы — 2 знака, малые — до 4 значащих цифр', () => {
  assert.equal(resultFractionDigits(0), 2);
  assert.equal(resultFractionDigits(1234.567), 2);
  assert.equal(resultFractionDigits(1.2345), 2);
  assert.equal(resultFractionDigits(0.9342), 4);
  assert.equal(resultFractionDigits(0.01), 4);
  assert.equal(resultFractionDigits(0.0057), 6);
  assert.equal(resultFractionDigits(0.000123), 7);
  assert.equal(resultFractionDigits(2.5e-13), 14);
  assert.equal(resultFractionDigits(Infinity), 2);
});

test('formatResult / formatRate / formatMoney: локализованный вывод', () => {
  assert.equal(plain(formatResult(0)), '0,00');
  assert.equal(plain(formatResult(1224316.4617)), '1 224 316,46');
  assert.equal(plain(formatResult(0.9342)), '0,9342');
  assert.equal(plain(formatResult(0.0057)), '0,0057');
  assert.equal(plain(formatResult(0.000123)), '0,000123');
  assert.equal(plain(formatResult(0.0500)), '0,05');
  assert.equal(plain(formatResult(2.5123e-13)), '0,00000000000025');
  assert.equal(formatResult(NaN), '—');
  assert.equal(formatResult(Infinity), '—');

  assert.equal(plain(formatRate(12243.164617)), '12 243,16');
  assert.equal(plain(formatRate(0.93423)), '0,93423');
  assert.equal(plain(formatRate(0.00008168)), '0,00008168');
  assert.equal(plain(formatRate(162.01)), '162,01');
  assert.equal(formatRate(0), '—');
  assert.equal(formatRate(-1), '—');

  assert.equal(plain(formatMoney(1234567.891)), '1 234 567,89');
  assert.equal(plain(formatMoney(1234.5, 0, 8)), '1 234,5');
  assert.equal(formatMoney(Infinity), '—');
});

test('toPlainNumber и форматирование дат', () => {
  assert.equal(toPlainNumber(formatResult(1224316.4617)), '1 224 316,46');
  assert.equal(formatRateDate('2026-12-16'), '16.12.2026');
  assert.equal(formatRateDate(null), '—');
  assert.equal(formatRateDate('16.12.2026'), '—');

  const ts = new Date(2026, 11, 17, 9, 5).getTime();
  assert.equal(formatDateTime(ts), '17.12.2026, 09:05');
  assert.equal(formatDateTime('bad'), '—');

  const now = Date.now();
  assert.equal(formatAge(30 * 60 * 1000), '30 мин назад');
  assert.equal(formatAge(5 * 3600 * 1000), '5 ч назад');
  assert.equal(formatAge(3 * 24 * 3600 * 1000), '3 дн. назад');

  const d = new Date(2026, 11, 17, 12, 0, 0);
  const today = new Date(2026, 11, 17, 13, 5, 0).getTime();
  assert.equal(formatHistoryTime(d.getTime(), today), 'сегодня, 12:00');
  assert.equal(formatHistoryTime(d.getTime() - 24 * 3600 * 1000, today), 'вчера, 12:00');
  assert.equal(formatHistoryTime(new Date(2026, 11, 10, 8, 7).getTime(), today), '10.12, 08:07');
});

// ---------- Сетевой слой (без реальной сети, через подменённый fetch) ----------

test('fetchRates: оба источника, частичный сбой и полный отказ', async () => {
  const okJson = (data) => async () => ({ ok: true, status: 200, json: async () => data });
  const fail = async () => { throw new Error('network down'); };

  const both = await fetchRates({
    fetchImpl: async (url) => (await okJson(url === API.frankfurter ? FRANKFURTER_SAMPLE : ER_SAMPLE)()),
    now: () => 4242,
  });
  assert.equal(both.partial, false);
  assert.equal(both.cache.fetchedAt, 4242);
  assert.equal(both.cache.rates.UZS, 12243.164617);
  assert.equal(both.cache.rates.EUR, 0.93423);

  const onlyEr = await fetchRates({
    fetchImpl: async (url) => (url === API.frankfurter ? fail() : okJson(ER_SAMPLE)()),
    now: () => 1,
  });
  assert.equal(onlyEr.partial, true);
  assert.equal(onlyEr.cache.primary, 'erapi');
  assert.equal(onlyEr.cache.rates.UZS, 12243.164617);

  const http500 = async (url) => (url === API.frankfurter ? { ok: false, status: 500, json: async () => ({}) } : okJson(ER_SAMPLE)());
  const partial = await fetchRates({ fetchImpl: http500, now: () => 1 });
  assert.equal(partial.partial, true);
  assert.equal(partial.cache.primary, 'erapi');

  await assert.rejects(fetchRates({ fetchImpl: fail }));
  await assert.rejects(fetchRates({
    fetchImpl: async (url) => okJson(url === API.frankfurter ? { base: 'USD', date: '2026-12-16', rates: {} } : { result: 'error' })(),
  }));
});

// ---------- Локализация (RU / EN) ----------

test('i18n: одинаковый набор ключей и подстановок в ru и en, нет пустых строк', () => {
  assert.deepEqual([...LANGS].sort(), ['en', 'ru']);
  const ru = dictKeys('ru').sort();
  const en = dictKeys('en').sort();
  assert.deepEqual(en, ru, 'наборы ключей должны совпадать');
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const key of ru) {
    const r = translate('ru', key);
    const e = translate('en', key);
    assert.ok(r.trim().length > 0 && e.trim().length > 0, `пустой перевод ${key}`);
    assert.equal(vars(e), vars(r), `подстановки не совпадают для ${key}`);
    assert.notEqual(r, e, `перевод не должен совпадать с оригиналом: ${key}`);
  }
  assert.equal(translate('ru', 'favpair.added'), 'Пара добавлена в избранное');
  assert.equal(translate('en', 'favpair.added'), 'Pair added to favourites');
  assert.equal(translate('en', 'copy.done', { text: '1,234.56' }), 'Copied: 1,234.56');
  assert.equal(translate('ru', 'banner.missing', { n: 4 }), 'Часть курсов временно недоступна (4 валют). Попробуйте обновить позже.');
  assert.equal(translate('de', 'clear'), 'Очистить', 'неизвестный язык откатывается на ru');
  assert.equal(translate('en', 'no.such.key'), 'no.such.key');
});

test('i18n: определение языка и локаль', () => {
  assert.equal(detectLang('ru-RU'), 'ru');
  assert.equal(detectLang('ru'), 'ru');
  assert.equal(detectLang('en-US'), 'en');
  assert.equal(detectLang('de-DE'), 'en');
  assert.equal(detectLang(''), 'en');
  assert.equal(isLang('ru'), true);
  assert.equal(isLang('en'), true);
  assert.equal(isLang('fr'), false);
  assert.equal(localeOf('ru'), 'ru-RU');
  assert.equal(localeOf('en'), 'en-US');
});

test('английское форматирование чисел, курсов, дат и возраста', () => {
  assert.equal(formatResult(1224316.4617, 'en-US'), '1,224,316.46');
  assert.equal(formatResult(0, 'en-US'), '0.00');
  assert.equal(formatResult(0.9342, 'en-US'), '0.9342');
  assert.equal(formatResult(0.0057, 'en-US'), '0.0057');
  assert.equal(formatResult(0.000123, 'en-US'), '0.000123');
  assert.equal(formatRate(12243.164617, 'en-US'), '12,243.16');
  assert.equal(formatRate(0.93423, 'en-US'), '0.93423');
  assert.equal(formatRate(0.00008168, 'en-US'), '0.00008168');
  assert.equal(formatMoney(1234.5, 0, 8, 'en-US'), '1,234.5');
  assert.equal(toPlainNumber(formatResult(1224316.4617, 'ru-RU')), '1 224 316,46');
  assert.equal(toPlainNumber(formatResult(1224316.4617, 'en-US')), '1,224,316.46');

  assert.equal(formatRateDate('2026-12-16', 'en-US'), 'Dec 16, 2026');
  assert.equal(formatRateDate('2026-12-16', 'ru-RU'), '16.12.2026');
  const ts = new Date(2026, 11, 17, 9, 5).getTime();
  assert.equal(formatDateTime(ts, 'en-US'), '12/17/2026, 09:05');
  assert.equal(formatDateTime(ts, 'ru-RU'), '17.12.2026, 09:05');

  assert.equal(formatAge(30 * 60 * 1000, 'en'), '30 min ago');
  assert.equal(formatAge(5 * 3600 * 1000, 'en'), '5 h ago');
  assert.equal(formatAge(3 * 24 * 3600 * 1000, 'en'), '3 d ago');
  assert.equal(formatAge(5 * 3600 * 1000, 'ru'), '5 ч назад');

  const now = new Date(2026, 11, 17, 13, 5, 0).getTime();
  const d = new Date(2026, 11, 17, 12, 0, 0).getTime();
  assert.equal(formatHistoryTime(d, now, 'en-US', 'en'), 'today, 12:00');
  assert.equal(formatHistoryTime(d - 24 * 3600 * 1000, now, 'en-US', 'en'), 'yesterday, 12:00');
  assert.equal(formatHistoryTime(new Date(2026, 11, 10, 8, 7).getTime(), now, 'en-US', 'en'), 'Dec 10, 08:07');
  assert.equal(formatHistoryTime(d, now, 'ru-RU', 'ru'), 'сегодня, 12:00');
});

test('английский ввод суммы: точка как десятичный разделитель, запятая как группировка', () => {
  assert.equal(sanitizeAmountInput('12.5', '.'), '12.5');
  assert.equal(sanitizeAmountInput('12,5', '.'), '12.5');
  assert.equal(sanitizeAmountInput('1,234.56', '.'), '1234.56');
  assert.equal(sanitizeAmountInput('1.234,56', '.'), '1234.56');
  assert.equal(sanitizeAmountInput('1,234,567', '.'), '1234567');
  assert.equal(sanitizeAmountInput('1.234.567', '.'), '1234567');
  assert.equal(sanitizeAmountInput('1 234.56', '.'), '1234.56');
  assert.equal(sanitizeAmountInput('.5', '.'), '0.5');
  assert.equal(sanitizeAmountInput('00012.50', '.'), '12.50');
  assert.equal(sanitizeAmountInput('1.123456789', '.'), '1.12345678');
  assert.equal(sanitizeAmountInput('1234567890123', '.'), '123456789012');
  assert.equal(sanitizeAmountInput('abc', '.'), '');
  assert.equal(sanitizeAmountInput('12,5', ','), '12,5', 'русский режим не изменился');

  assert.equal(tidyAmount('12.', '.'), '12');
  assert.equal(tidyAmount('12.500', '.'), '12.5');
  assert.equal(tidyAmount('0.000', '.'), '0');
  assert.equal(tidyAmount('.5', '.'), '0.5');
  assert.equal(tidyAmount('12,5', ','), '12,5');

  assert.deepEqual(parseAmount('12.5', '.'), { value: 12.5 });
  assert.deepEqual(parseAmount('12,5', '.'), { value: 12.5 });
  assert.deepEqual(parseAmount('1,234.56', '.'), { value: 1234.56 });
  assert.deepEqual(parseAmount('1.234,56', '.'), { value: 1234.56 });
  assert.deepEqual(parseAmount('0.00000001', '.'), { value: 1e-8 });
  assert.deepEqual(parseAmount('', '.'), { value: null, empty: true });
  assert.equal(parseAmount('abc', '.').error, 'invalid');
  assert.equal(parseAmount('999999999999.99999999', '.').error, 'overflow');
  assert.equal(parseAmount('999999999999,99999999', ',').error, 'overflow');
  assert.equal(parseAmount('abc', ',').error, 'invalid');
});
