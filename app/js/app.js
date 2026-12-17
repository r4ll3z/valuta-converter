// Valuta — логика интерфейса. Пересчёт всегда локальный, по уже загруженным курсам.
import { CURRENCIES, BY_CODE, CODES } from './currencies.js';
import {
  convert, pairRate, rateOf, isValidCache, isStale, parseAmount,
  sanitizeAmountInput, tidyAmount, fetchRates,
} from './rates.js';
import {
  formatMoney, formatResult, formatRate, formatDateTime, formatRateDate,
  formatAge, formatHistoryTime, toPlainNumber,
} from './format.js';

const KEYS = { settings: 'valuta.settings.v1', rates: 'valuta.rates.v1', history: 'valuta.history.v1' };
const HISTORY_LIMIT = 20;
const HISTORY_DELAY = 1500; // запись в историю после паузы в наборе
const POPULAR_PAIRS = [
  ['USD', 'UZS'], ['EUR', 'UZS'], ['USD', 'RUB'], ['EUR', 'RUB'],
  ['USD', 'KZT'], ['USD', 'TRY'], ['EUR', 'USD'], ['USD', 'CNY'],
];
const SORTED = [...CURRENCIES].sort((a, b) => a.code.localeCompare(b.code));
const $ = (id) => document.getElementById(id);
const el = {};
const state = {
  from: 'USD', to: 'UZS', amountRaw: '', amount: null, amountError: '',
  cache: null, loading: false, lastError: null,
  settings: null, history: [],
  pickerTarget: null, pickerQuery: '', pickerEntries: [], pickerGroups: [],
  deferredPrompt: null, updateWorker: null, reloading: false, swLastCheck: 0,
  copiedText: '', timers: { save: null, history: null, copy: null, toast: null },
  bannerKey: '',
};
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(pointer: fine)');

// ---------- Хранилище ----------

function readJSON(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function loadSettings() {
  const s = readJSON(KEYS.settings);
  const src = s && typeof s === 'object' ? s : {};
  const favCurrencies = Array.isArray(src.favCurrencies)
    ? [...new Set(src.favCurrencies.filter((c) => BY_CODE.has(c)))]
    : ['USD', 'EUR', 'UZS', 'RUB'];
  const seen = new Set();
  const favPairs = [];
  if (Array.isArray(src.favPairs)) {
    for (const p of src.favPairs) {
      if (!p || !BY_CODE.has(p.f) || !BY_CODE.has(p.t) || p.f === p.t) continue;
      const key = p.f + p.t;
      if (seen.has(key) || favPairs.length >= 12) continue;
      seen.add(key);
      favPairs.push({ f: p.f, t: p.t });
    }
  }
  return {
    from: BY_CODE.has(src.from) ? src.from : 'USD',
    to: BY_CODE.has(src.to) ? src.to : 'UZS',
    amount: typeof src.amount === 'string' ? sanitizeAmountInput(src.amount) : '100',
    theme: src.theme === 'light' || src.theme === 'dark' ? src.theme : null,
    favCurrencies,
    favPairs,
  };
}

function loadHistory() {
  const list = readJSON(KEYS.history);
  if (!Array.isArray(list)) return [];
  return list
    .filter((h) => h && BY_CODE.has(h.f) && BY_CODE.has(h.t) && Number.isFinite(h.a) && h.a > 0
      && Number.isFinite(h.r) && h.r >= 0 && Number.isFinite(h.at))
    .slice(0, HISTORY_LIMIT)
    .map((h) => ({ a: h.a, f: h.f, t: h.t, r: h.r, at: h.at }));
}

function scheduleSave() {
  if (state.timers.save) return;
  state.timers.save = setTimeout(() => { state.timers.save = null; saveSettingsNow(); }, 180);
}

function saveSettingsNow() {
  state.settings.from = state.from;
  state.settings.to = state.to;
  state.settings.amount = state.amountRaw;
  writeJSON(KEYS.settings, state.settings);
}

function flushPending() {
  if (state.timers.save) { clearTimeout(state.timers.save); state.timers.save = null; saveSettingsNow(); }
  if (state.timers.history) { clearTimeout(state.timers.history); state.timers.history = null; recordHistory(); }
}

// ---------- Тема ----------

const themeMeta = () => document.querySelector('meta[name="theme-color"]');

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const bg = theme === 'dark' ? '#0B100E' : '#F2F4F0';
  const meta = themeMeta();
  if (meta) meta.setAttribute('content', bg);
  const label = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
  el.themeBtn.setAttribute('aria-label', label);
  el.themeBtn.title = label;
  syncNativeStatusBar(theme, bg);
}

// В Android-приложении (Capacitor) системная строка состояния следует теме.
// В браузере и Tauri плагина нет — вызов молча пропускается.
function syncNativeStatusBar(theme, bg) {
  const statusBar = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.StatusBar;
  if (!statusBar) return;
  try {
    const isDark = theme === 'dark';
    Promise.resolve(statusBar.setOverlaysWebView({ overlay: false })).catch(() => {});
    Promise.resolve(statusBar.setBackgroundColor({ color: bg })).catch(() => {});
    // Style.Dark — светлые значки для тёмного фона, Style.Light — тёмные для светлого.
    Promise.resolve(statusBar.setStyle({ style: isDark ? 'DARK' : 'LIGHT' })).catch(() => {});
  } catch { /* нативная часть недоступна — не критично */ }
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  state.settings.theme = next;
  applyTheme(next);
  scheduleSave();
}

// ---------- Сумма ----------

function setAmountState(raw) {
  state.amountRaw = raw;
  const parsed = parseAmount(raw);
  state.amount = parsed.value;
  state.amountError = parsed.error || '';
}

function setAmount(raw, { save = true, recordLater = true } = {}) {
  const clean = sanitizeAmountInput(raw);
  if (el.amount.value !== clean) el.amount.value = clean;
  setAmountState(clean);
  renderConversion();
  if (save) scheduleSave();
  if (recordLater) scheduleHistoryRecord();
}

function onAmountInput(e) {
  if (e.isComposing) return;
  const input = el.amount;
  const raw = input.value;
  const caret = input.selectionStart ?? raw.length;
  const clean = sanitizeAmountInput(raw);
  if (clean !== raw) {
    input.value = clean;
    if (document.activeElement === input) {
      if (caret >= raw.length) {
        const end = clean.length;
        try { input.setSelectionRange(end, end); } catch { /* некоторые клавиатуры не поддерживают */ }
      } else {
        // Переносим курсор по количеству цифр слева от него.
        const digitsBefore = (raw.slice(0, caret).match(/\d/g) || []).length;
        let pos = 0;
        let seen = 0;
        while (pos < clean.length && seen < digitsBefore) {
          if (/\d/.test(clean[pos])) seen++;
          pos++;
        }
        try { input.setSelectionRange(pos, pos); } catch { /* ignore */ }
      }
    }
  }
  setAmountState(clean);
  renderConversion();
  scheduleSave();
  scheduleHistoryRecord();
}

function tidyInput() {
  const tidy = tidyAmount(el.amount.value);
  if (tidy !== el.amount.value) {
    el.amount.value = tidy;
    setAmountState(tidy);
    renderConversion();
    scheduleSave();
  }
}

function clearAmount() {
  setAmount('', { recordLater: false });
  if (finePointer.matches) el.amount.focus();
}

function numberToInput(n) {
  // toFixed не даёт экспоненциальной записи для очень малых чисел (1e-8).
  let s = n.toFixed(8).replace(/\.?0+$/, '');
  if (!s) s = '0';
  if (s.split('.')[0].length > 12) s = '999999999999';
  return s.replace('.', ',');
}

// ---------- Пересчёт и отображение ----------

function computeResult() {
  if (state.amount === null || !state.cache) return null;
  return convert(state.amount, state.from, state.to, state.cache.rates);
}

function renderCurrencies() {
  for (const side of ['from', 'to']) {
    const c = BY_CODE.get(state[side]);
    el[side + 'Flag'].src = `flags/${c.flag}.svg`;
    el[side + 'Code'].textContent = c.code;
    el[side + 'Name'].textContent = c.ru;
    el[side + 'Hint'].textContent = c.ru;
    el[side + 'Btn'].setAttribute('aria-label',
      `${side === 'from' ? 'Исходная' : 'Целевая'} валюта: ${c.ru}, ${c.code}. Изменить`);
  }
}

function renderConversion() {
  const hasError = !!state.amountError;
  el.amountError.hidden = !hasError;
  el.amountError.textContent = state.amountError;
  el.fromHint.hidden = hasError;
  el.clearBtn.hidden = state.amountRaw === '';

  const empty = state.amount === null && !hasError;
  const rates = state.cache ? state.cache.rates : null;
  const result = computeResult();

  if (result !== null) {
    el.result.textContent = formatResult(result);
    el.result.classList.remove('is-empty');
  } else {
    el.result.textContent = empty ? formatMoney(0) : '—';
    el.result.classList.add('is-empty');
  }

  const missingRate = state.amount !== null && !!rates && result === null;
  el.resultNote.hidden = !missingRate;
  el.resultNote.textContent = missingRate ? 'курс недоступен' : '';

  // Если после копирования результат изменился, возвращаем кнопке исходный вид.
  if (state.timers.copy && (result === null || toPlainNumber(formatResult(result)) !== state.copiedText)) resetCopyButton();
  if (result === null) resetCopyButton();
  el.copyBtn.disabled = result === null;

  const rate = rates ? pairRate(state.from, state.to, rates) : null;
  if (rate === null) {
    el.rateLine.textContent = rates
      ? `Курс ${state.from} → ${state.to} временно недоступен`
      : state.loading ? 'Загрузка курсов…' : 'Нет данных о курсе';
    el.rateSub.textContent = '';
  } else {
    el.rateLine.textContent = `1 ${state.from} = ${formatRate(rate)} ${state.to}`;
    if (state.from === state.to) {
      el.rateSub.textContent = 'Выбрана одна и та же валюта';
    } else {
      const inverse = pairRate(state.to, state.from, rates);
      el.rateSub.textContent = inverse !== null ? `1 ${state.to} = ${formatRate(inverse)} ${state.from}` : '';
    }
  }

  for (const chip of el.quickChips) {
    chip.classList.toggle('is-active', state.amount !== null && Number(chip.dataset.amount) === state.amount);
  }
  for (const chip of el.popularChips) {
    chip.classList.toggle('is-active', chip.dataset.f === state.from && chip.dataset.t === state.to);
  }
  updateFavPairBtn();
}

function setBanner(text, type = 'warn') {
  const key = text ? `${type}:${text}` : '';
  if (key === state.bannerKey) return;
  state.bannerKey = key;
  el.banner.hidden = !text;
  el.banner.textContent = text;
  el.banner.classList.toggle('is-error', type === 'error');
}

function missingCount() {
  if (!state.cache) return CODES.length;
  let n = 0;
  for (const code of CODES) if (rateOf(state.cache, code) === null) n++;
  return n;
}

function sourcesText(cache) {
  if (cache.primary === 'erapi') {
    return cache.date ? `Курсы: open.er-api.com на ${formatRateDate(cache.date)}` : 'Курсы: open.er-api.com';
  }
  let text = `Курсы: ЕЦБ (Frankfurter) на ${formatRateDate(cache.date)}`;
  if (cache.supplementDate) text += ` · open.er-api.com на ${formatRateDate(cache.supplementDate)}`;
  return text;
}

function renderStatus() {
  const cache = state.cache;
  const loading = state.loading;
  const now = Date.now();
  const offline = navigator.onLine === false;
  const age = cache ? Math.max(0, now - cache.fetchedAt) : 0;
  const stale = cache ? isStale(cache, now) : false;

  el.refreshBtn.classList.toggle('is-loading', loading);
  el.refreshBtn.disabled = loading;
  el.refreshBtn.setAttribute('aria-busy', String(loading));

  el.dot.classList.remove('is-ok', 'is-warn');
  let banner = '';
  let bannerType = 'warn';

  if (!cache) {
    el.updatedAt.textContent = loading ? 'Загрузка курсов…' : 'Курсы не загружены';
    el.statusSource.textContent = loading ? 'Frankfurter (ЕЦБ) · open.er-api.com' : 'Нет данных для расчёта';
    el.dot.classList.add('is-warn');
    if (!loading) {
      banner = state.lastError === 'offline'
        ? 'Нет подключения к интернету. Загрузите курсы, когда появится сеть.'
        : 'Не удалось загрузить курсы. Проверьте подключение и попробуйте обновить ещё раз.';
      bannerType = 'error';
    }
  } else {
    el.updatedAt.textContent = `Обновлено: ${formatDateTime(cache.fetchedAt)}`;
    el.statusSource.textContent = sourcesText(cache);
    const missing = missingCount();

    if (offline) {
      el.dot.classList.add('is-warn');
      banner = stale
        ? `Нет подключения. Сохранённые курсы устарели (обновлены ${formatAge(age)}).`
        : `Нет подключения — используются сохранённые курсы (обновлены ${formatAge(age)}).`;
    } else if (state.lastError && !loading) {
      el.dot.classList.add('is-warn');
      banner = stale
        ? `Не удалось обновить курсы. Показаны устаревшие данные (обновлены ${formatAge(age)}).`
        : `Не удалось обновить курсы — показаны сохранённые данные (обновлены ${formatAge(age)}).`;
    } else if (stale) {
      el.dot.classList.add('is-warn');
      if (!loading) banner = `Курсы устарели: последнее обновление было ${formatAge(age)}. Нажмите «Обновить».`;
    } else {
      el.dot.classList.add('is-ok');
    }

    if (!banner && !loading && missing > 0) {
      banner = `Часть курсов временно недоступна (${missing} валют). Попробуйте обновить позже.`;
      bannerType = 'warn';
    }
  }
  setBanner(banner, bannerType);
}

// ---------- Избранные пары и популярные ----------

const isFavPair = (f, t) => state.settings.favPairs.some((p) => p.f === f && p.t === t);
const flagImg = (flag) => {
  const img = document.createElement('img');
  img.className = 'flag';
  img.src = `flags/${flag}.svg`;
  img.width = 24;
  img.height = 18;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  return img;
};
const starSvg = () => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '19');
  svg.setAttribute('height', '19');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'm12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.6Z');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.9');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
};

function updateFavPairBtn() {
  const active = isFavPair(state.from, state.to);
  el.favPairBtn.setAttribute('aria-pressed', String(active));
  el.favPairBtn.setAttribute('aria-label', active
    ? `Убрать пару ${state.from} → ${state.to} из избранного`
    : `Добавить пару ${state.from} → ${state.to} в избранное`);
  el.favPairBtn.title = active ? 'Убрать из избранных пар' : 'В избранные пары';
}

function renderFavPairs() {
  const pairs = state.settings.favPairs;
  el.favPairsEmpty.hidden = pairs.length > 0;
  const frag = document.createDocumentFragment();
  for (const { f, t } of pairs) {
    const a = BY_CODE.get(f);
    const b = BY_CODE.get(t);
    const row = document.createElement('div');
    row.className = 'pair-row';

    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'pair-apply';
    apply.dataset.f = f;
    apply.dataset.t = t;
    apply.setAttribute('aria-label', `Выбрать пару ${a.ru} — ${b.ru}`);

    const flags = document.createElement('span');
    flags.className = 'pair-flags';
    flags.append(flagImg(a.flag), flagImg(b.flag));

    const info = document.createElement('span');
    info.className = 'pair-info';
    const codes = document.createElement('span');
    codes.className = 'pair-codes';
    codes.textContent = `${f} → ${t}`;
    const rate = document.createElement('span');
    rate.className = 'pair-rate';
    const r = state.cache ? pairRate(f, t, state.cache.rates) : null;
    rate.textContent = r !== null ? `1 ${f} = ${formatRate(r)} ${t}` : 'курс пока недоступен';
    info.append(codes, rate);
    apply.append(flags, info);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'pair-star';
    remove.dataset.removeF = f;
    remove.dataset.removeT = t;
    remove.setAttribute('aria-label', `Убрать пару ${f} → ${t} из избранного`);
    remove.append(starSvg());

    row.append(apply, remove);
    frag.append(row);
  }
  el.favPairs.replaceChildren(frag);
}

function renderPopularPairs() {
  const frag = document.createDocumentFragment();
  for (const [f, t] of POPULAR_PAIRS) {
    const a = BY_CODE.get(f);
    const b = BY_CODE.get(t);
    if (!a || !b) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pair-chip';
    btn.dataset.f = f;
    btn.dataset.t = t;
    btn.setAttribute('aria-label', `Пара ${a.ru} — ${b.ru}`);
    const arrow = document.createElement('span');
    arrow.className = 'arrow';
    arrow.textContent = '→';
    arrow.setAttribute('aria-hidden', 'true');
    btn.append(flagImg(a.flag), document.createTextNode(f), arrow, flagImg(b.flag), document.createTextNode(t));
    frag.append(btn);
  }
  el.popularPairs.replaceChildren(frag);
  el.popularChips = [...el.popularPairs.querySelectorAll('.pair-chip')];
}

function toggleFavPair() {
  const { favPairs } = state.settings;
  const i = favPairs.findIndex((p) => p.f === state.from && p.t === state.to);
  if (i !== -1) {
    favPairs.splice(i, 1);
    showToast('Пара удалена из избранного');
  } else {
    if (favPairs.length >= 12) {
      showToast('Достигнут лимит: 12 избранных пар');
      return;
    }
    favPairs.push({ f: state.from, t: state.to });
    showToast('Пара добавлена в избранное');
  }
  scheduleSave();
  renderFavPairs();
  updateFavPairBtn();
}

// ---------- Смена валют ----------

function updatePairUI({ save = true, record = true, scroll = false } = {}) {
  renderCurrencies();
  renderConversion();
  if (save) scheduleSave();
  if (record) scheduleHistoryRecord();
  if (scroll) scrollToConverter();
}

function swapCurrencies() {
  [state.from, state.to] = [state.to, state.from];
  el.swapBtn.classList.toggle('is-flipped');
  updatePairUI({ record: true });
}

function applyPair(f, t) {
  if (!BY_CODE.has(f) || !BY_CODE.has(t)) return;
  if (state.from === f && state.to === t) { scrollToConverter(); return; }
  state.from = f;
  state.to = t;
  updatePairUI({ record: true, scroll: true });
}

function scrollToConverter() {
  if (!window.matchMedia('(max-width: 899px)').matches) return;
  el.converter.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

// ---------- История ----------

function scheduleHistoryRecord() {
  if (state.timers.history) clearTimeout(state.timers.history);
  state.timers.history = setTimeout(() => { state.timers.history = null; recordHistory(); }, HISTORY_DELAY);
}

function recordHistory() {
  if (state.timers.history) { clearTimeout(state.timers.history); state.timers.history = null; }
  const result = computeResult();
  if (state.amount === null || state.amount <= 0 || result === null) return;
  const entry = { a: state.amount, f: state.from, t: state.to, r: result, at: Date.now() };
  const list = state.history;
  const same = (h) => h.f === entry.f && h.t === entry.t && h.a === entry.a;
  if (list.length && same(list[0]) && list[0].r === entry.r) {
    list[0].at = entry.at; // просто освежаем время, порядок не меняем
  } else {
    const idx = list.findIndex(same);
    if (idx !== -1) list.splice(idx, 1);
    list.unshift(entry);
    if (list.length > HISTORY_LIMIT) list.length = HISTORY_LIMIT;
  }
  writeJSON(KEYS.history, list);
  renderHistory();
}

function renderHistory() {
  const frag = document.createDocumentFragment();
  state.history.forEach((h, index) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item';
    btn.dataset.index = String(index);
    const main = document.createElement('span');
    main.className = 'h-main';
    main.textContent = `${formatMoney(h.a, 0, 8)} ${h.f} → ${formatResult(h.r)} ${h.t}`;
    const time = document.createElement('span');
    time.className = 'h-time';
    time.textContent = formatHistoryTime(h.at);
    btn.append(main, time);
    li.append(btn);
    frag.append(li);
  });
  el.historyList.replaceChildren(frag);
  const count = state.history.length;
  el.historyEmpty.hidden = count > 0;
  el.clearHistory.hidden = count === 0;
  el.histCount.hidden = count === 0;
  el.histCount.textContent = String(count);
}

function restoreFromHistory(index) {
  const h = state.history[index];
  if (!h) return;
  if (state.timers.history) { clearTimeout(state.timers.history); state.timers.history = null; }
  state.from = h.f;
  state.to = h.t;
  const raw = numberToInput(h.a);
  el.amount.value = raw;
  setAmountState(raw);
  renderCurrencies();
  renderConversion();
  scheduleSave();
  scrollToConverter();
}

function clearHistory() {
  state.history = [];
  writeJSON(KEYS.history, state.history);
  renderHistory();
  showToast('История очищена');
}

// ---------- Выбор валюты ----------

function openPicker(target) {
  state.pickerTarget = target;
  state.pickerQuery = '';
  el.pickerSearch.value = '';
  el.searchClear.hidden = true;
  renderPicker();
  filterPicker();
  document.documentElement.classList.add('is-modal-open');
  el.picker.showModal();
  el.pickerList.scrollTop = 0;
  if (finePointer.matches) el.pickerSearch.focus();
}

function buildCurrencyRow(c, { fav, selected, available }) {
  const row = document.createElement('div');
  row.className = 'cur-row' + (available ? '' : ' is-disabled');
  row.dataset.code = c.code;
  row.dataset.search = `${c.code} ${c.ru} ${c.en}`.toLowerCase().replace(/ё/g, 'е');

  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'cur-pick';
  pick.dataset.pick = c.code;
  pick.disabled = !available;
  if (!available) pick.title = 'Курс этой валюты сейчас недоступен';

  const f = flagImg(c.flag);
  f.loading = 'eager';
  const text = document.createElement('span');
  text.className = 'cur-pick-text';
  const code = document.createElement('span');
  code.className = 'cur-pick-code';
  code.textContent = c.code;
  const name = document.createElement('span');
  name.className = 'cur-pick-name';
  name.textContent = available ? c.ru : `${c.ru} · нет курса`;
  text.append(code, name);
  pick.append(f, text);

  if (selected) {
    const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    check.setAttribute('class', 'cur-check');
    check.setAttribute('viewBox', '0 0 24 24');
    check.setAttribute('width', '18');
    check.setAttribute('height', '18');
    check.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'm5 12.5 4.5 4.5L19 7.5');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '2.4');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    check.append(p);
    pick.append(check);
    pick.setAttribute('aria-current', 'true');
  }

  const star = document.createElement('button');
  star.type = 'button';
  star.className = 'cur-star';
  star.dataset.star = c.code;
  star.setAttribute('aria-pressed', String(fav));
  star.setAttribute('aria-label', fav ? `Убрать ${c.ru} из избранных валют` : `Добавить ${c.ru} в избранные валюты`);
  star.title = fav ? 'Убрать из избранных' : 'В избранные валюты';
  star.append(starSvg());

  row.append(pick, star);
  return row;
}

function renderPicker() {
  const favSet = new Set(state.settings.favCurrencies);
  const selected = state[state.pickerTarget || 'from'];
  const available = (code) => !!state.cache && rateOf(state.cache, code) !== null;
  const favs = SORTED.filter((c) => favSet.has(c.code));
  const others = SORTED.filter((c) => !favSet.has(c.code));

  const frag = document.createDocumentFragment();
  state.pickerEntries = [];
  state.pickerGroups = [];

  const addGroup = (title, items) => {
    if (!items.length) return;
    const h = document.createElement('h3');
    h.className = 'picker-group-title';
    h.textContent = title;
    frag.append(h);
    const group = { titleEl: h, rows: [] };
    for (const c of items) {
      const row = buildCurrencyRow(c, { fav: favSet.has(c.code), selected: selected === c.code, available: available(c.code) });
      frag.append(row);
      const entry = { el: row, search: row.dataset.search };
      state.pickerEntries.push(entry);
      group.rows.push(row);
    }
    state.pickerGroups.push(group);
  };

  addGroup('Избранные', favs);
  addGroup(favs.length ? 'Все валюты' : 'Валюты', others);
  el.pickerList.replaceChildren(frag);
}

function normalizeQuery(q) {
  return q.trim().toLowerCase().replace(/ё/g, 'е');
}

function filterPicker() {
  const q = normalizeQuery(state.pickerQuery);
  let visible = 0;
  for (const entry of state.pickerEntries) {
    const show = !q || entry.search.includes(q);
    entry.el.hidden = !show;
    if (show) visible++;
  }
  for (const group of state.pickerGroups) {
    group.titleEl.hidden = !group.rows.some((r) => !r.hidden);
  }
  el.pickerEmpty.hidden = visible > 0;
}

function chooseCurrency(code) {
  if (!BY_CODE.has(code)) return;
  const target = state.pickerTarget;
  if (!target) return;
  const available = state.cache && rateOf(state.cache, code) !== null;
  if (!available) return;
  if (state[target] !== code) {
    state[target] = code;
    updatePairUI({ record: true });
  }
  el.picker.close();
}

function toggleFavCurrency(code) {
  const list = state.settings.favCurrencies;
  const i = list.indexOf(code);
  if (i === -1) list.push(code); else list.splice(i, 1);
  scheduleSave();
  renderPicker();
  filterPicker();
  const star = el.pickerList.querySelector(`[data-star="${code}"]`);
  if (star) star.focus();
}

function closePicker() {
  if (el.picker.open) el.picker.close();
}

// ---------- Буфер обмена и уведомления ----------

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('is-visible');
  if (state.timers.toast) clearTimeout(state.timers.toast);
  state.timers.toast = setTimeout(() => {
    state.timers.toast = null;
    el.toast.classList.remove('is-visible');
  }, 1900);
}

function resetCopyButton() {
  if (state.timers.copy) { clearTimeout(state.timers.copy); state.timers.copy = null; }
  state.copiedText = '';
  if (el.copyBtn.classList.contains('is-copied')) {
    el.copyBtn.classList.remove('is-copied');
    el.copyLabel.textContent = 'Копировать';
  }
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* пробуем запасной способ */ }
  try {
    const ta = document.createElement('textarea');
    ta.className = 'clip-helper';
    ta.value = text;
    ta.setAttribute('readonly', '');
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

async function copyResult() {
  const result = computeResult();
  if (result === null) return;
  const text = toPlainNumber(formatResult(result));
  const ok = await copyText(text);
  if (!ok) { showToast('Не удалось скопировать'); return; }
  recordHistory();
  state.copiedText = text;
  el.copyBtn.classList.add('is-copied');
  el.copyLabel.textContent = 'Скопировано';
  if (state.timers.copy) clearTimeout(state.timers.copy);
  state.timers.copy = setTimeout(() => {
    state.timers.copy = null;
    state.copiedText = '';
    el.copyBtn.classList.remove('is-copied');
    el.copyLabel.textContent = 'Копировать';
  }, 1500);
  showToast(`Скопировано: ${text}`);
}

// ---------- Курсы ----------

async function refresh({ manual = false } = {}) {
  if (state.loading) return;
  if (navigator.onLine === false) {
    state.lastError = 'offline';
    renderStatus();
    if (manual) showToast('Нет подключения к интернету');
    return;
  }
  state.loading = true;
  renderStatus();

  let outcome = null;
  try {
    outcome = await fetchRates();
  } catch {
    state.lastError = navigator.onLine === false ? 'offline' : 'api';
  }
  state.loading = false;

  if (outcome) {
    state.cache = outcome.cache;
    state.lastError = null;
    writeJSON(KEYS.rates, state.cache);
    renderConversion();
    renderFavPairs();
    if (manual) {
      const missing = missingCount();
      showToast(missing > 0 ? 'Курсы обновлены, но часть валют недоступна' : 'Курсы обновлены');
    }
  } else if (manual) {
    showToast(state.lastError === 'offline' ? 'Нет подключения к интернету' : 'Не удалось обновить курсы');
  }
  renderStatus();
}

// ---------- Вкладки ----------

function selectTab(name, { focus = false } = {}) {
  const isPairs = name !== 'history';
  el.tabPairs.classList.toggle('is-active', isPairs);
  el.tabHistory.classList.toggle('is-active', !isPairs);
  el.tabPairs.setAttribute('aria-selected', String(isPairs));
  el.tabHistory.setAttribute('aria-selected', String(!isPairs));
  el.tabPairs.tabIndex = isPairs ? 0 : -1;
  el.tabHistory.tabIndex = isPairs ? -1 : 0;
  el.panelPairs.hidden = !isPairs;
  el.panelHistory.hidden = isPairs;
  if (focus) (isPairs ? el.tabPairs : el.tabHistory).focus();
}

// ---------- PWA: установка и обновления ----------

function setupInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    el.installBtn.hidden = false;
  });
  el.installBtn.addEventListener('click', async () => {
    const prompt = state.deferredPrompt;
    if (!prompt) return;
    state.deferredPrompt = null;
    el.installBtn.hidden = true;
    prompt.prompt();
    try { await prompt.userChoice; } catch { /* пользователь закрыл окно */ }
  });
  window.addEventListener('appinstalled', () => {
    state.deferredPrompt = null;
    el.installBtn.hidden = true;
    showToast('Valuta установлена');
  });
  if (window.matchMedia('(display-mode: standalone)').matches) el.installBtn.hidden = true;
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  const isNative = (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform())
    || '__TAURI_INTERNALS__' in window;
  if (isNative) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!state.reloading) return;
    state.reloading = false;
    location.reload();
  });

  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
    const offerUpdate = (worker) => {
      if (!worker || !navigator.serviceWorker.controller) return;
      state.updateWorker = worker;
      el.updateBar.hidden = false;
    };
    if (reg.waiting) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') offerUpdate(worker);
      });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const now = Date.now();
      if (now - state.swLastCheck < 30 * 60 * 1000) return;
      state.swLastCheck = now;
      reg.update().catch(() => {});
    });
  }).catch(() => { /* приложение продолжает работать без Service Worker */ });

  el.updateBtn.addEventListener('click', () => {
    el.updateBar.hidden = true;
    const worker = state.updateWorker;
    if (worker && worker.state === 'installed') {
      state.reloading = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
      // Страховка: если воркер не активировался за 2 секунды, просто перезагружаем страницу.
      setTimeout(() => {
        if (state.reloading) { state.reloading = false; location.reload(); }
      }, 2000);
    } else {
      location.reload();
    }
  });
}

// ---------- События ----------

function bindEvents() {
  el.amount.addEventListener('input', onAmountInput);
  el.amount.addEventListener('compositionend', onAmountInput);
  el.amount.addEventListener('blur', () => { tidyInput(); recordHistory(); });
  el.amount.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      tidyInput();
      recordHistory();
      el.amount.blur();
    }
  });
  el.clearBtn.addEventListener('click', clearAmount);
  el.fromBtn.addEventListener('click', () => openPicker('from'));
  el.toBtn.addEventListener('click', () => openPicker('to'));
  el.swapBtn.addEventListener('click', swapCurrencies);
  el.copyBtn.addEventListener('click', copyResult);
  el.favPairBtn.addEventListener('click', toggleFavPair);
  el.refreshBtn.addEventListener('click', () => refresh({ manual: true }));
  el.themeBtn.addEventListener('click', toggleTheme);

  el.quick.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    setAmount(chip.dataset.amount, { recordLater: false });
    recordHistory();
    el.amount.blur();
  });

  // Вкладки
  el.tabPairs.addEventListener('click', () => selectTab('pairs'));
  el.tabHistory.addEventListener('click', () => selectTab('history'));
  el.tabs.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      selectTab(el.tabPairs.classList.contains('is-active') ? 'history' : 'pairs', { focus: true });
    }
  });

  // Пары
  el.popularPairs.addEventListener('click', (e) => {
    const chip = e.target.closest('.pair-chip');
    if (chip) applyPair(chip.dataset.f, chip.dataset.t);
  });
  el.favPairs.addEventListener('click', (e) => {
    const remove = e.target.closest('.pair-star');
    if (remove) {
      const { removeF: f, removeT: t } = remove.dataset;
      const list = state.settings.favPairs;
      const i = list.findIndex((p) => p.f === f && p.t === t);
      if (i !== -1) list.splice(i, 1);
      scheduleSave();
      renderFavPairs();
      updateFavPairBtn();
      showToast('Пара удалена из избранного');
      return;
    }
    const apply = e.target.closest('.pair-apply');
    if (apply) applyPair(apply.dataset.f, apply.dataset.t);
  });

  // История
  el.historyList.addEventListener('click', (e) => {
    const item = e.target.closest('.history-item');
    if (item) restoreFromHistory(Number(item.dataset.index));
  });
  el.clearHistory.addEventListener('click', clearHistory);

  // Диалог выбора валюты
  el.pickerClose.addEventListener('click', closePicker);
  el.picker.addEventListener('click', (e) => { if (e.target === el.picker) closePicker(); });
  el.picker.addEventListener('close', () => {
    document.documentElement.classList.remove('is-modal-open');
    state.pickerTarget = null;
    state.pickerEntries = [];
    state.pickerGroups = [];
  });
  el.pickerSearch.addEventListener('input', () => {
    state.pickerQuery = el.pickerSearch.value;
    el.searchClear.hidden = !state.pickerQuery;
    filterPicker();
  });
  el.searchClear.addEventListener('click', () => {
    el.pickerSearch.value = '';
    state.pickerQuery = '';
    el.searchClear.hidden = true;
    filterPicker();
    el.pickerSearch.focus();
  });
  el.pickerList.addEventListener('click', (e) => {
    const star = e.target.closest('.cur-star');
    if (star) { toggleFavCurrency(star.dataset.star); return; }
    const pick = e.target.closest('.cur-pick');
    if (pick && !pick.disabled) chooseCurrency(pick.dataset.pick);
  });

  // Сеть и жизненный цикл
  window.addEventListener('offline', () => { renderStatus(); });
  window.addEventListener('online', () => {
    renderStatus();
    if (!state.loading && (!state.cache || state.lastError || isStale(state.cache))) refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPending();
    else renderStatus();
  });
  window.addEventListener('pagehide', flushPending);

  // Горячие клавиши (Alt+S — поменять местами, Alt+R — обновить)
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || el.picker.open) return;
    if (e.code === 'KeyS') { e.preventDefault(); swapCurrencies(); }
    else if (e.code === 'KeyR') { e.preventDefault(); refresh({ manual: true }); }
  });
}

// ---------- Запуск ----------

function cacheElements() {
  const ids = [
    'amount', 'amountError', 'fromHint', 'clearBtn', 'fromBtn', 'toBtn', 'fromFlag', 'toFlag',
    'fromCode', 'toCode', 'fromName', 'toName', 'swapBtn', 'copyBtn', 'copyLabel', 'result', 'resultNote',
    'toHint', 'rateLine', 'rateSub', 'favPairBtn', 'banner', 'updatedAt', 'statusSource', 'statusDot',
    'refreshBtn', 'themeBtn', 'installBtn', 'toast', 'updateBar', 'updateBtn',
    'tabPairs', 'tabHistory', 'tabs', 'panelPairs', 'panelHistory', 'favPairs', 'favPairsEmpty',
    'popularPairs', 'historyList', 'historyEmpty', 'clearHistory', 'histCount',
    'picker', 'pickerClose', 'pickerSearch', 'searchClear', 'pickerList', 'pickerEmpty',
  ];
  for (const id of ids) el[id] = $(id);
  el.dot = el.statusDot;
  el.tabs = document.querySelector('.tabs');
  el.quick = document.querySelector('.quick');
  el.quickChips = [...document.querySelectorAll('.quick .chip')];
  el.converter = document.querySelector('.converter');
}

function setupStatusTicker() {
  // Раз в минуту обновляем возраст данных, чтобы предупреждение об устаревании
  // появлялось вовремя, даже если приложение долго открыто.
  setInterval(() => {
    if (!document.hidden && state.cache) renderStatus();
  }, 60000);
}

function init() {
  cacheElements();
  state.settings = loadSettings();
  state.from = state.settings.from;
  state.to = state.settings.to;
  state.history = loadHistory();

  applyTheme(state.settings.theme || document.documentElement.dataset.theme || 'light');

  const cached = readJSON(KEYS.rates);
  if (isValidCache(cached)) state.cache = cached;

  el.amount.value = state.settings.amount;
  setAmountState(state.settings.amount);

  renderPopularPairs();
  renderCurrencies();
  renderFavPairs();
  renderHistory();
  bindEvents();
  selectTab('pairs');

  renderConversion();
  renderStatus();

  setupInstallPrompt();
  setupServiceWorker();
  setupStatusTicker();
  refresh();
}

init();
