// Курсы, их слияние, проверка и кэш. Все курсы приведены к базе 1 USD.
// Frankfurter (справочные курсы ЕЦБ) — основной источник; open.er-api.com
// дополняет его валютами, которых нет у Frankfurter (UZS, RUB, KZT и др.).
import { CODES } from './currencies.js';

export const API = {
  frankfurter: 'https://api.frankfurter.dev/v1/latest?base=USD',
  erapi: 'https://open.er-api.com/v6/latest/USD',
};

export const CACHE_VERSION = 1;
export const STALE_MS = 24 * 60 * 60 * 1000; // данные старше суток считаются устаревшими
export const TIMEOUT_MS = 10000;
export const MAX_INT_DIGITS = 12;
export const MAX_FRAC_DIGITS = 8;

const isRate = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

// ---------- Разбор ответов API ----------

export function parseFrankfurter(data, allowed = CODES) {
  if (!data || data.base !== 'USD' || !data.rates || typeof data.rates !== 'object') {
    throw new Error('Некорректный ответ Frankfurter');
  }
  if (typeof data.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
    throw new Error('Frankfurter не вернул дату курса');
  }
  const rates = { USD: 1 };
  for (const code of allowed) {
    if (code !== 'USD' && isRate(data.rates[code])) rates[code] = data.rates[code];
  }
  if (Object.keys(rates).length < 2) throw new Error('Frankfurter не вернул курсы');
  return { rates, date: data.date };
}

export function parseErApi(data, allowed = CODES) {
  if (!data || data.result !== 'success' || data.base_code !== 'USD' || !data.rates || typeof data.rates !== 'object') {
    throw new Error('Некорректный ответ open.er-api.com');
  }
  const rates = { USD: 1 };
  for (const code of allowed) {
    if (code !== 'USD' && isRate(data.rates[code])) rates[code] = data.rates[code];
  }
  if (Object.keys(rates).length < 20) throw new Error('open.er-api.com не вернул курсы');

  let date = null;
  const unix = Number(data.time_last_update_unix);
  if (Number.isFinite(unix) && unix > 0) {
    date = new Date(unix * 1000).toISOString().slice(0, 10);
  } else {
    const parsed = Date.parse(data.time_last_update_utc);
    if (Number.isFinite(parsed)) date = new Date(parsed).toISOString().slice(0, 10);
  }
  return { rates, date };
}

// ---------- Слияние и кэш ----------

// frankfurter / erapi — результаты parse* или null, если источник недоступен.
export function buildCache({ frankfurter = null, erapi = null }, fetchedAt = Date.now()) {
  if (!frankfurter && !erapi) throw new Error('Нет данных о курсах');

  if (frankfurter && erapi) {
    const extra = Object.keys(erapi.rates).filter((c) => !(c in frankfurter.rates));
    return {
      v: CACHE_VERSION,
      fetchedAt,
      primary: 'frankfurter',
      date: frankfurter.date,
      supplementDate: extra.length ? erapi.date : null,
      rates: { ...erapi.rates, ...frankfurter.rates, USD: 1 },
    };
  }
  const src = frankfurter || erapi;
  return {
    v: CACHE_VERSION,
    fetchedAt,
    primary: frankfurter ? 'frankfurter' : 'erapi',
    date: src.date,
    supplementDate: null,
    rates: { ...src.rates, USD: 1 },
  };
}

export function isValidCache(c) {
  if (!c || typeof c !== 'object' || c.v !== CACHE_VERSION) return false;
  if (!Number.isFinite(c.fetchedAt) || c.fetchedAt <= 0) return false;
  if (c.primary !== 'frankfurter' && c.primary !== 'erapi') return false;
  if (c.primary === 'frankfurter' && (typeof c.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.date))) return false;
  if (!c.rates || typeof c.rates !== 'object' || c.rates.USD !== 1) return false;
  let count = 0;
  for (const code of CODES) {
    if (isRate(c.rates[code])) count++;
  }
  return count >= 2;
}

export function isStale(cache, now = Date.now()) {
  return !cache || now - cache.fetchedAt > STALE_MS;
}

export function rateOf(cache, code) {
  const r = cache && cache.rates ? cache.rates[code] : undefined;
  return isRate(r) ? r : null;
}

// ---------- Расчёт ----------

export function convert(amount, from, to, rates) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  const rf = rates ? rates[from] : undefined;
  const rt = rates ? rates[to] : undefined;
  if (!isRate(rf) || !isRate(rt)) return null;
  if (from === to) return amount;
  const result = (amount / rf) * rt;
  return Number.isFinite(result) ? result : null;
}

// Курс одной единицы from в to (сколько to дают за 1 from).
export function pairRate(from, to, rates) {
  return convert(1, from, to, rates);
}

// ---------- Ввод суммы ----------

// Приводит строку из поля ввода к допустимому виду: только цифры и один
// десятичный разделитель (decimal: ',' для русского, '.' для английского),
// не больше 12 цифр в целой и 8 в дробной части.
export function sanitizeAmountInput(raw, decimal = ',') {
  let s = String(raw ?? '').replace(/[\s  ]/g, '');
  s = s.replace(/[^\d.,]/g, '');

  const commas = (s.match(/,/g) || []).length;
  const dots = (s.match(/\./g) || []).length;
  const keepFirst = (ch) => {
    const i = s.indexOf(ch);
    s = s.slice(0, i + 1) + s.slice(i + 1).replaceAll(ch, '');
  };
  if (commas && dots) {
    // Оба разделителя: десятичный — последний из встретившихся, второй — группировка разрядов.
    const dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
    s = dec === ',' ? s.replaceAll('.', '') : s.replaceAll(',', '');
    keepFirst(dec);
  } else if (commas > 1) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replaceAll(',', '') : s;
    if (s.includes(',')) keepFirst(',');
  } else if (dots > 1) {
    s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replaceAll('.', '') : s;
    if (s.includes('.')) keepFirst('.');
  }

  // Оставляем единственный разделитель и приводим его к десятичному символу языка.
  const sep = s.includes(',') ? ',' : (s.includes('.') ? '.' : '');
  if (sep) {
    const i = s.indexOf(sep);
    s = s.slice(0, i) + '\u0001' + s.slice(i + 1);
  }
  s = s.replaceAll('.', '').replaceAll(',', '').replace('\u0001', decimal);
  if (s.startsWith(decimal)) s = '0' + s;

  let [int, frac] = s.split(decimal);
  int = int.replace(/^0+(?=\d)/, '');
  if (int.length > MAX_INT_DIGITS) int = int.slice(0, MAX_INT_DIGITS);
  return frac === undefined ? int : int + decimal + frac.slice(0, MAX_FRAC_DIGITS);
}

// Убирает хвостовой разделитель и лишние нули (вызывается при потере фокуса).
export function tidyAmount(value, decimal = ',') {
  let s = String(value ?? '').trim();
  if (!s) return '';
  while (s.endsWith(decimal)) s = s.slice(0, -decimal.length);
  if (s.startsWith(decimal)) s = '0' + s;
  const [int, frac] = s.split(decimal);
  const cleanInt = (int || '0').replace(/^0+(?=\d)/, '') || '0';
  const cleanFrac = frac === undefined ? undefined : frac.replace(/0+$/, '');
  return cleanFrac ? cleanInt + decimal + cleanFrac : cleanInt;
}

// Возвращает { value } для числа, { value: null, empty: true } для пустой
// строки или { value: null, error: 'invalid' | 'overflow' } для некорректного ввода.
export function parseAmount(raw, decimal = ',') {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { value: null, empty: true };
  const norm = tidyAmount(sanitizeAmountInput(trimmed, decimal), decimal);
  const valid = decimal === '.' ? /^\d+(\.\d+)?$/.test(norm) : /^\d+(,\d+)?$/.test(norm);
  if (!valid) return { value: null, error: 'invalid' };
  const value = Number(decimal === '.' ? norm : norm.replace(',', '.'));
  if (!Number.isFinite(value) || value >= 1e12) return { value: null, error: 'overflow' };
  return { value };
}

// ---------- Загрузка из сети ----------

async function getJSON(url, fetchImpl, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseSafe(fn, data) {
  try {
    return fn(data);
  } catch {
    return null;
  }
}

// Загружает оба источника параллельно. Возвращает { cache, partial } или
// бросает ошибку, если ни один источник не ответил корректно.
export async function fetchRates({ fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS, now = Date.now } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch недоступен');
  const [f, e] = await Promise.allSettled([
    getJSON(API.frankfurter, fetchImpl, timeoutMs),
    getJSON(API.erapi, fetchImpl, timeoutMs),
  ]);
  const frankfurter = f.status === 'fulfilled' ? parseSafe(parseFrankfurter, f.value) : null;
  const erapi = e.status === 'fulfilled' ? parseSafe(parseErApi, e.value) : null;
  if (!frankfurter && !erapi) throw new Error('Не удалось получить курсы');
  return { cache: buildCache({ frankfurter, erapi }, now()), partial: !frankfurter || !erapi };
}
