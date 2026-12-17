import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'tests', 'screenshots');
const browser = await chromium.launch({ executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
const URL = 'http://localhost:4173/';

async function ready(page) {
  await page.waitForFunction(() => {
    const u = document.getElementById('updatedAt')?.textContent || '';
    const r = document.getElementById('refreshBtn');
    return u && !u.startsWith('Загрузка') && !u.startsWith('Loading') && r && !r.classList.contains('is-loading');
  }, null, { timeout: 20000 });
  await page.waitForTimeout(250);
}

// Desktop light + dark
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'ru-RU', colorScheme: 'light' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(URL);
  await ready(page);
  await page.screenshot({ path: path.join(shots, 'desktop-light.png'), fullPage: true });
  await page.click('#fromBtn');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'desktop-picker.png') });
  await page.keyboard.press('Escape');
  await page.click('#themeBtn');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, 'desktop-dark.png'), fullPage: true });
  console.log('desktop errors:', errs);
  await ctx.close();
}

// Mobile light + dark + picker
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, locale: 'ru-RU', colorScheme: 'light', deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(URL);
  await ready(page);
  const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, sh: document.documentElement.scrollHeight }));
  console.log('mobile overflow:', overflow);
  await page.screenshot({ path: path.join(shots, 'mobile-light.png'), fullPage: true });
  await page.tap('#fromBtn');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, 'mobile-picker.png') });
  await page.keyboard.press('Escape');
  await page.tap('#themeBtn');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, 'mobile-dark.png'), fullPage: true });
  console.log('mobile errors:', errs);
  await ctx.close();
}

// 320px narrow + landscape phone
for (const [w, h, name] of [[320, 640, 'narrow-320'], [740, 360, 'landscape-740']]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ru-RU', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(URL);
  await ready(page);
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }));
  console.log(name, 'overflow:', m);
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  await ctx.close();
}

// English UI: desktop + picker + mobile
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', colorScheme: 'light' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(URL);
  await ready(page);
  await page.screenshot({ path: path.join(shots, 'desktop-en.png'), fullPage: true });
  await page.click('#toBtn');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'desktop-picker-en.png') });
  await page.keyboard.press('Escape');
  await page.click('#themeBtn');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, 'desktop-dark-en.png'), fullPage: true });
  console.log('desktop en errors:', errs);
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, locale: 'en-US', colorScheme: 'light', deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(URL);
  await ready(page);
  const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, sh: document.documentElement.scrollHeight }));
  console.log('mobile en overflow:', overflow);
  await page.screenshot({ path: path.join(shots, 'mobile-en.png'), fullPage: true });
  await page.tap('#toBtn');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, 'mobile-picker-en.png') });
  console.log('mobile en errors:', errs);
  await ctx.close();
}

await browser.close();
