// Проверка корректного обновления Service Worker:
// 1. новая версия sw.js устанавливается и ждёт (не активируется сама);
// 2. приложение показывает панель «Доступна новая версия»;
// 3. по кнопке «Обновить» новый воркер активируется, старый кэш удаляется,
//    страница перезагружается и работает на новой версии.
// Запуск: node tests/update-sw.mjs (сервер должен быть запущен)
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const swPath = path.join(root, 'app', 'sw.js');
const URL = process.env.VALUTA_URL || 'http://localhost:4173/';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const original = await readFile(swPath, 'utf8');

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'ru-RU' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(URL);
  await page.waitForFunction(() => document.getElementById('updatedAt').textContent.startsWith('Обновлено'), null, { timeout: 20000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 5000 });

  const currentVersion = original.match(/VERSION = '([^']+)'/)[1];
  const v0 = await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('valuta-')));
  assert.deepEqual(v0, [`valuta-${currentVersion}`], 'должен быть один кэш текущей версии');
  assert.equal(await page.locator('#updateBar').evaluate((b) => b.hidden), true, 'панель обновления скрыта');

  // Публикуем обновление: меняем версию кэша в sw.js.
  const nextVersion = currentVersion === '9.9.9' ? '9.9.8' : '9.9.9';
  await writeFile(swPath, original.replace(/VERSION = '[^']+'/, `VERSION = '${nextVersion}'`), 'utf8');

  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
  });
  await page.waitForFunction(() => document.getElementById('updateBar').hidden === false, null, { timeout: 15000 });
  assert.ok((await page.locator('#updateBar').textContent()).includes('Доступна новая версия'));
  // Воркер ждёт и не перехватывает управление, пока пользователь не нажмёт кнопку.
  const waitingInfo = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { waiting: !!reg.waiting, active: reg.active && reg.active.state };
  });
  assert.equal(waitingInfo.waiting, true, 'новая версия ожидает подтверждения');
  assert.equal(await page.locator('#updatedAt').textContent() !== '', true);

  // Нажимаем «Обновить» — страница перезагружается и активируется новый кэш.
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }),
    page.click('#updateBtn'),
  ]);
  await page.waitForFunction(() => document.getElementById('updatedAt').textContent.startsWith('Обновлено'), null, { timeout: 20000 });
  const v1 = await page.evaluate(() => caches.keys());
  assert.ok(v1.includes(`valuta-${nextVersion}`), `ожидался кэш valuta-${nextVersion}, есть: ${v1}`);
  assert.ok(!v1.includes(`valuta-${currentVersion}`), 'старый кэш должен быть удалён');
  assert.equal(v1.filter((k) => k.startsWith('valuta-')).length, 1, 'должен остаться ровно один кэш');
  assert.equal(await page.locator('#updateBar').evaluate((b) => b.hidden), true, 'после обновления панель скрыта');
  // приложение работает после обновления
  await page.locator('#amount').fill('50');
  assert.ok((await page.locator('#result').textContent()).includes(','));
  assert.deepEqual(errors, []);
  console.log('  ✔ Service Worker: плановое обновление, ожидание, кнопка «Обновить», очистка старого кэша');
  await ctx.close();
} finally {
  await writeFile(swPath, original, 'utf8'); // возвращаем исходный sw.js
  await browser.close();
}
