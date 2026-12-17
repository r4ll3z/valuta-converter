// Форматирование чисел и дат. Форматтеры Intl кэшируются: создание новых
// объектов Intl.NumberFormat на каждый пересчёт заметно дороже самого расчёта.
const nfCache = new Map();
const dtfCache = new Map();
const dateCache = new Map();
const NBSP = /[  ]/g;

function formatter(min, max, locale) {
  const key = `${locale}:${min}:${max}`;
  let f = nfCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, { minimumFractionDigits: min, maximumFractionDigits: max });
    nfCache.set(key, f);
  }
  return f;
}

// Сколько знаков после запятой показывать для результата конвертации:
// обычные суммы — 2 знака, малые доли — до 4 значащих цифр (не больше 14).
export function resultFractionDigits(value) {
  const abs = Math.abs(value);
  if (!Number.isFinite(abs)) return 2;
  if (abs === 0 || abs >= 1) return 2;
  if (abs >= 0.01) return 4;
  return Math.min(14, Math.max(2, 3 - Math.floor(Math.log10(abs))));
}

export function formatMoney(value, min = 2, max = 2, locale = 'ru-RU') {
  if (!Number.isFinite(value)) return '—';
  return formatter(min, max, locale).format(value);
}

// Результат конвертации: минимум 2 знака, для очень малых чисел — больше.
export function formatResult(value, locale = 'ru-RU') {
  return formatMoney(value, 2, resultFractionDigits(value), locale);
}

// Курс: 1 USD = 12 243,16 UZS (ru) / 1 USD = 12,243.16 UZS (en).
export function formatRate(rate, locale = 'ru-RU') {
  if (!Number.isFinite(rate) || rate <= 0) return '—';
  if (rate >= 1000) return formatMoney(rate, 2, 2, locale);
  if (rate >= 1) return formatMoney(rate, 0, 4, locale);
  return formatMoney(rate, 0, 8, locale);
}

// Строка для буфера обмена: без неразрывных пробелов, чтобы её удобно было
// вставлять в калькуляторы и таблицы.
export function toPlainNumber(formatted) {
  return formatted.replace(NBSP, ' ').trim();
}

const pad = (n) => String(n).padStart(2, '0');

function dateTimeFormatter(locale) {
  let f = dtfCache.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    dtfCache.set(locale, f);
  }
  return f;
}

// 17.12.2026, 13:05 (ru) / 12/17/2026, 13:05 (en) — локальное время устройства.
export function formatDateTime(ts, locale = 'ru-RU') {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return dateTimeFormatter(locale).format(d).replace(NBSP, ' ');
}

function rateDateFormatter(locale) {
  let f = dateCache.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    dateCache.set(locale, f);
  }
  return f;
}

// ISO-дата курса (YYYY-MM-DD) -> 16.12.2026 (ru) / Dec 16, 2026 (en).
export function formatRateDate(iso, locale = 'ru-RU') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '—';
  if (locale === 'ru-RU') return `${m[3]}.${m[2]}.${m[1]}`;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return rateDateFormatter(locale).format(d).replace(/\.$/, '');
}

const HOUR = 3600000;
const DAY = 24 * HOUR;

export function formatAge(ms, lang = 'ru') {
  const en = lang === 'en';
  if (ms < HOUR) return en ? `${Math.max(1, Math.floor(ms / 60000))} min ago` : `${Math.max(1, Math.floor(ms / 60000))} мин назад`;
  if (ms < DAY) return en ? `${Math.floor(ms / HOUR)} h ago` : `${Math.floor(ms / HOUR)} ч назад`;
  return en ? `${Math.floor(ms / DAY)} d ago` : `${Math.floor(ms / DAY)} дн. назад`;
}

// Время для истории: сегодня / вчера / дата.
export function formatHistoryTime(ts, now = Date.now(), locale = 'ru-RU', lang = 'ru') {
  const d = new Date(ts);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (lang === 'en') {
    if (ts >= startOfToday) return `today, ${time}`;
    if (ts >= startOfToday - DAY) return `yesterday, ${time}`;
    const md = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(d).replace(/\.$/, '');
    return `${md}, ${time}`;
  }
  if (ts >= startOfToday) return `сегодня, ${time}`;
  if (ts >= startOfToday - DAY) return `вчера, ${time}`;
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}, ${time}`;
}
