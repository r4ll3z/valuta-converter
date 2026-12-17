// Форматирование чисел и дат. Форматтеры Intl кэшируются: создание новых
// объектов Intl.NumberFormat на каждый пересчёт заметно дороже самого расчёта.
const nfCache = new Map();
const LOCALE = 'ru-RU';
const NBSP = /[  ]/g;

function formatter(min, max) {
  const key = min + ':' + max;
  let f = nfCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: min, maximumFractionDigits: max });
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

export function formatMoney(value, min = 2, max = 2) {
  if (!Number.isFinite(value)) return '—';
  return formatter(min, max).format(value);
}

// Результат конвертации: минимум 2 знака, для очень малых чисел — больше.
export function formatResult(value) {
  return formatMoney(value, 2, resultFractionDigits(value));
}

// Курс: 1 USD = 12 243,16 UZS; 1 UZS = 0,00008168 USD.
export function formatRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return '—';
  if (rate >= 1000) return formatMoney(rate, 2, 2);
  if (rate >= 1) return formatMoney(rate, 0, 4);
  return formatMoney(rate, 0, 8);
}

// Строка для буфера обмена: без неразрывных пробелов, чтобы её удобно было
// вставлять в калькуляторы и таблицы.
export function toPlainNumber(formatted) {
  return formatted.replace(NBSP, ' ').trim();
}

const pad = (n) => String(n).padStart(2, '0');

// 17.12.2026, 13:05 (локальное время устройства).
export function formatDateTime(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ISO-дата курса (YYYY-MM-DD) -> 16.12.2026.
export function formatRateDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '—';
}

const HOUR = 3600000;
const DAY = 24 * HOUR;

export function formatAge(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / 60000))} мин назад`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} ч назад`;
  return `${Math.floor(ms / DAY)} дн. назад`;
}

// Время для истории: сегодня / вчера / дата.
export function formatHistoryTime(ts, now = Date.now()) {
  const d = new Date(ts);
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (ts >= startOfToday) return `сегодня, ${time}`;
  if (ts >= startOfToday - DAY) return `вчера, ${time}`;
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}, ${time}`;
}
