// Скачивает SVG-флаги (flag-icons, MIT) для валют из справочника в app/flags/.
// Запуск: node scripts/fetch-flags.mjs
import { CURRENCIES } from '../app/js/currencies.js';
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const VERSION = '7.9.0';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = path.join(root, 'app', 'flags');
await mkdir(outDir, { recursive: true });

const codes = [...new Set(CURRENCIES.map((c) => c.flag))];
let ok = 0;
for (const code of codes) {
  const url = `https://cdn.jsdelivr.net/npm/flag-icons@${VERSION}/flags/4x3/${code}.svg`;
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`FAIL ${code}: HTTP ${res.status}`);
    process.exitCode = 1;
    continue;
  }
  const svg = await res.text();
  if (!svg.startsWith('<svg')) {
    console.error(`FAIL ${code}: not SVG`);
    process.exitCode = 1;
    continue;
  }
  await writeFile(path.join(outDir, `${code}.svg`), svg);
  ok++;
}
console.log(`Downloaded ${ok}/${codes.length} flags (flag-icons ${VERSION}) to ${outDir}`);
