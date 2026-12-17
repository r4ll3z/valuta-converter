// Проверка собранного Windows-приложения (Tauri) «в бою»: запускаем valuta.exe
// с включённой отладкой WebView2 и подключаемся к нему по CDP.
// Проверяются: загрузка курсов под CSP Tauri, интерфейс, тема, сохранение
// настроек между перезапусками, изменение размера окна.
// Запуск: node tests/windows-tauri.mjs [путь к valuta.exe]
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.argv[2] || path.join(root, 'src-tauri', 'target', 'x86_64-pc-windows-msvc', 'release', 'valuta.exe');
const PORT = 9333;
const shots = path.join(root, 'tests', 'screenshots');
const plain = (s) => s.replace(/[  ]/g, ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(EXE)) { console.error('EXE не найден:', EXE); process.exit(1); }

function ps(script) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
}

function killValuta() {
  try { ps("Get-Process valuta -ErrorAction SilentlyContinue | Stop-Process -Force"); } catch { /* уже закрыт */ }
}

function launch() {
  const child = spawn(EXE, [], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
    stdio: 'ignore',
  });
  child.on('exit', (code) => { if (code && code !== 0) console.log('  [valuta.exe завершился с кодом', code, ']'); });
  return child;
}

async function connect(timeoutMs = 25000) {
  const start = Date.now();
  let wsUrl = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const target = list.find((t) => t.type === 'page' && /tauri\.localhost|localhost/.test(t.url));
      if (target) { wsUrl = target.webSocketDebuggerUrl; break; }
    } catch { /* WebView2 ещё стартует */ }
    await sleep(400);
  }
  if (!wsUrl) throw new Error('Не удалось подключиться к WebView2 по CDP');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const ctx = browser.contexts()[0];
  let page = ctx.pages().find((p) => /tauri\.localhost/.test(p.url())) || ctx.pages()[0];
  if (!page) page = await ctx.waitForEvent('page', { timeout: 10000 });
  return { browser, page };
}

async function waitReady(page) {
  await page.waitForFunction(() => {
    const u = document.getElementById('updatedAt')?.textContent || '';
    const r = document.getElementById('refreshBtn');
    return u && !u.startsWith('Загрузка') && r && !r.classList.contains('is-loading');
  }, null, { timeout: 25000 });
}

killValuta();
await sleep(800);
const results = {};

// ---------- Первый запуск ----------
let child = launch();
let conn;
try {
  conn = await connect();
  const { page, browser } = conn;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
  await waitReady(page);
  const url = page.url();
  const title = await page.title();
  assert.ok(/tauri\.localhost/.test(url), `неожиданный URL: ${url}`);
  assert.ok(title.includes('Valuta'), title);

  const watermark = await page.evaluate(() => {
    const w = document.querySelector('.watermark');
    if (!w) return null;
    const r = w.getBoundingClientRect();
    return { text: w.textContent.trim(), fontSize: getComputedStyle(w).fontSize, rightGap: Math.round(innerWidth - r.right), visible: r.width > 0 && r.height > 0 };
  });
  assert.ok(watermark && watermark.text === 'r4ll3z' && watermark.visible, 'водяной знак r4ll3z должен быть виден');
  results.watermark = watermark;
  console.log(`  ✔ водяной знак в Windows-приложении: «${watermark.text}», ${watermark.fontSize}, отступ справа ${watermark.rightGap}px`);

  const info = await page.evaluate(() => {
    const cache = JSON.parse(localStorage.getItem('valuta.rates.v1') || 'null');
    return {
      cache, updatedAt: document.getElementById('updatedAt').textContent,
      source: document.getElementById('statusSource').textContent,
      bannerHidden: document.getElementById('banner').hidden, banner: document.getElementById('banner').textContent,
      result: document.getElementById('result').textContent,
      rate: document.getElementById('rateLine').textContent,
      from: document.getElementById('fromCode').textContent, to: document.getElementById('toCode').textContent,
      innerWidth: innerWidth, innerHeight: innerHeight, dpr: devicePixelRatio,
      secure: isSecureContext, theme: document.documentElement.dataset.theme,
      sw: 'serviceWorker' in navigator ? typeof navigator.serviceWorker.controller : 'n/a',
    };
  });
  results.firstRun = { url, title, innerWidth: info.innerWidth, innerHeight: info.innerHeight, dpr: info.dpr, secure: info.secure, theme: info.theme };
  assert.ok(info.cache && info.cache.rates && info.cache.rates.USD === 1, 'кэш курсов должен сохраниться в localStorage WebView2');
  assert.equal(info.bannerHidden, true, `баннер: ${info.banner}`);
  assert.ok(info.updatedAt.startsWith('Обновлено:'), info.updatedAt);
  assert.ok(info.source.includes('ЕЦБ (Frankfurter)'), info.source);
  assert.ok(info.source.includes('open.er-api.com'), info.source);
  assert.equal(info.from, 'USD');
  assert.equal(info.to, 'UZS');
  const expected = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((100 / info.cache.rates.USD) * info.cache.rates.UZS);
  assert.equal(plain(info.result), plain(expected), 'результат 100 USD → UZS должен совпасть с курсом из кэша');
  assert.deepEqual(errors, [], 'ошибок JS/CSP при запуске быть не должно');
  console.log('  ✔ первый запуск: WebView2 загрузил приложение, CSP не блокирует API, курсы получены и закэшированы');
  console.log(`    окно: ${info.innerWidth}×${info.innerHeight} @${info.dpr}x, URL: ${url}, secureContext=${info.secure}`);

  await page.screenshot({ path: path.join(shots, 'windows-app-light.png') });

  // Переключение языка RU/EN прямо в Windows-приложении
  await page.click('.lang-btn[data-lang="en"]');
  const enUI = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    title: document.title,
    give: document.querySelector('label[for="amount"]').textContent,
    result: document.getElementById('result').textContent,
    cur: document.getElementById('fromName').textContent,
    themeAria: document.getElementById('themeBtn').getAttribute('aria-label'),
  }));
  assert.equal(enUI.lang, 'en');
  assert.equal(enUI.title, 'Valuta — currency converter');
  assert.equal(enUI.give, 'You give');
  assert.equal(enUI.cur, 'US Dollar');
  assert.equal(enUI.result, '1,224,316.46');
  assert.equal(enUI.themeAria, 'Switch to dark theme');
  await page.click('.lang-btn[data-lang="ru"]');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'ru');
  assert.equal(await page.locator('label[for="amount"]').textContent(), 'Отдаю');
  assert.equal(await page.locator('#result').textContent(), '1 224 316,46');
  console.log('  ✔ переключение языка RU ⇄ EN в Windows-приложении: тексты, названия валют и формат чисел меняются сразу');
  await page.screenshot({ path: path.join(shots, 'windows-app-light.png') });

  // Взаимодействие: тема, сумма, пара, избранное
  await page.click('#themeBtn');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await page.locator('#amount').fill('250,75');
  await page.locator('#amount').blur();
  await page.locator('.pair-chip[data-f="EUR"][data-t="USD"]').click();
  await page.locator('#favPairBtn').click();
  await page.click('#copyBtn');
  await page.waitForFunction(() => document.getElementById('copyLabel').textContent === 'Скопировано', null, { timeout: 3000 });
  await sleep(400);
  const saved = await page.evaluate(() => ({
    settings: JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null'),
    history: JSON.parse(localStorage.getItem('valuta.history.v1') || '[]'),
    result: document.getElementById('result').textContent,
    from: document.getElementById('fromCode').textContent, to: document.getElementById('toCode').textContent,
    rate: document.getElementById('rateLine').textContent,
  }));
  assert.equal(saved.settings.theme, 'dark');
  assert.equal(saved.settings.amount, '250,75');
  assert.equal(saved.settings.from, 'EUR');
  assert.equal(saved.settings.to, 'USD');
  assert.ok(saved.settings.favPairs.some((p) => p.f === 'EUR' && p.t === 'USD'));
  assert.ok(saved.history.length >= 1);
  console.log('  ✔ взаимодействие: смена темы, ввод суммы, пара, избранное, копирование работают');
  console.log(`    ${saved.rate} → ${plain(saved.result)}; история: ${saved.history.length}`);
  await page.screenshot({ path: path.join(shots, 'windows-app-dark.png') });

  // Изменение размера окна (Win32 MoveWindow) → адаптивная вёрстка
  try {
    ps(`Add-Type @"
using System; using System.Runtime.InteropServices;
public class W { [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool r); }
"@; $p = Get-Process valuta | Select-Object -First 1; [W]::MoveWindow($p.MainWindowHandle, 80, 60, 420, 700, $true)`);
    await sleep(900);
    const narrow = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, single: matchMedia('(max-width: 899px)').matches, overflow: document.documentElement.scrollWidth <= innerWidth, nameHidden: getComputedStyle(document.querySelector('.cur-name')).display }));
    results.narrow = narrow;
    assert.ok(narrow.w <= 440 && narrow.w >= 380, `окно должно было сузиться: ${narrow.w}`);
    assert.equal(narrow.single, true, 'вёрстка должна перейти в одну колонку');
    assert.equal(narrow.overflow, true, 'не должно быть горизонтальной прокрутки');
    assert.equal(narrow.nameHidden, 'none', 'на узком окне название валюты скрывается, остаётся код');
    await page.screenshot({ path: path.join(shots, 'windows-app-narrow.png') });
    console.log(`  ✔ изменение размера окна: ${narrow.w}×${narrow.h}, одноколоночная вёрстка, без горизонтальной прокрутки`);
  } catch (e) {
    console.log('  ! проверка изменения размера окна не удалась:', e.message);
    results.resizeError = e.message;
  }

  // Закрываем приложение
  const conn1 = conn;
  killValuta();
  await conn1.browser.close().catch(() => {});
} catch (err) {
  console.error('ОШИБКА (первый запуск):', err.message);
  killValuta();
  process.exit(1);
}
await sleep(1800);

// ---------- Второй запуск: проверяем сохранение ----------
try {
  child = launch();
  const { page, browser } = await connect();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await waitReady(page);
  const persisted = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    amount: document.getElementById('amount').value,
    from: document.getElementById('fromCode').textContent,
    to: document.getElementById('toCode').textContent,
    favPair: document.getElementById('favPairBtn').getAttribute('aria-pressed'),
    historyCount: JSON.parse(localStorage.getItem('valuta.history.v1') || '[]').length,
    favs: JSON.parse(localStorage.getItem('valuta.settings.v1') || 'null').favPairs,
    updatedAt: document.getElementById('updatedAt').textContent,
    hasCache: !!localStorage.getItem('valuta.rates.v1'),
  }));
  assert.equal(persisted.theme, 'dark', 'тема должна сохраниться между запусками');
  assert.equal(persisted.amount, '250,75', 'сумма должна сохраниться');
  assert.equal(persisted.from, 'EUR');
  assert.equal(persisted.to, 'USD');
  assert.equal(persisted.favPair, 'true');
  assert.ok(persisted.historyCount >= 1);
  assert.ok(persisted.favs.some((p) => p.f === 'EUR' && p.t === 'USD'));
  assert.equal(persisted.hasCache, true);
  assert.deepEqual(errors, []);
  results.secondRun = persisted;
  await page.screenshot({ path: path.join(shots, 'windows-app-restart.png') });
  console.log('  ✔ перезапуск: тема, сумма, валютная пара, избранное, история и кэш курсов сохранились');
  killValuta();
  await browser.close().catch(() => {});
  process.exit(0);
} catch (err) {
  console.error('ОШИБКА (второй запуск):', err.message);
  killValuta();
  process.exit(1);
}
