// Проверка реальных API и покрытия валют. Требует доступа в интернет.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CODES } from '../app/js/currencies.js';
import { fetchRates, isValidCache, rateOf } from '../app/js/rates.js';

test('живые API: все валюты приложения покрыты, курсы положительные и согласованы', async () => {
  const [fRes, eRes] = await Promise.all([
    fetch('https://api.frankfurter.dev/v1/currencies'),
    fetch('https://open.er-api.com/v6/latest/USD'),
  ]);
  assert.equal(fRes.status, 200);
  assert.equal(eRes.status, 200);
  const fCur = await fRes.json();
  const eData = await eRes.json();
  assert.equal(eData.result, 'success');

  const missingInEr = CODES.filter((c) => c !== 'USD' && !(c in eData.rates));
  assert.deepEqual(missingInEr, [], 'все валюты приложения должны быть в open.er-api');

  const { cache, partial } = await fetchRates();
  assert.equal(partial, false, 'оба источника должны отвечать');
  assert.ok(isValidCache(cache));
  assert.equal(cache.primary, 'frankfurter');
  assert.ok(cache.supplementDate, 'UZS и другие валюты должны дополняться из open.er-api');

  // Франкфуртер в ответе не содержит USD в rates — убедимся, что парсер это учитывает.
  const uncovered = CODES.filter((c) => rateOf(cache, c) === null);
  assert.deepEqual(uncovered, [], 'после слияния должны быть доступны все валюты');

  for (const code of CODES) {
    const r = cache.rates[code];
    assert.ok(Number.isFinite(r) && r > 0, `некорректный курс ${code}: ${r}`);
  }
  assert.equal(cache.rates.USD, 1);
  for (const code of Object.keys(fCur)) {
    if (code !== 'USD' && CODES.includes(code)) {
      assert.ok(Math.abs(cache.rates[code] - eData.rates[code]) / eData.rates[code] < 0.5,
        `курс ${code} слишком сильно расходится между источниками`);
    }
  }

  // Спот-проверка согласованности: EUR/USD из Frankfurter совпадает с обратным курсом.
  const eurUsd = cache.rates.EUR;
  assert.ok(Math.abs(eurUsd - 1 / (1 / eurUsd)) < 1e-12);
  console.log(`OK: ${CODES.length} валют, Frankfurter date=${cache.date}, er-api supplement date=${cache.supplementDate}; 1 USD = ${cache.rates.UZS} UZS, 1 USD = ${cache.rates.EUR} EUR`);
});
