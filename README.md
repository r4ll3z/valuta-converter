# Valuta — a fast currency converter

A lightweight currency converter built on a single codebase: a plain web page, an installable PWA, a Windows app (Tauri 2) and an Android app (Capacitor 6). No frameworks, no external fonts, no backend.

> The interface is available in **Russian and English**: use the `RU` / `EN` switch in the header. On first launch the language is chosen automatically from the browser/system language (Russian for `ru-*`, English otherwise) and is saved between launches.
>
> Repository: [github.com/r4ll3z/valuta-converter](https://github.com/r4ll3z/valuta-converter) · Releases: [v1.1.0](https://github.com/r4ll3z/valuta-converter/releases/tag/v1.1.0)

## Download and install

Ready-to-use builds are in the `release/` folder — nothing else needs to be installed:

| Platform | File | How to use |
| --- | --- | --- |
| Android | `release/Valuta-1.1.0.apk` | copy to your phone and open it (allow installs from unknown sources) or run `adb install release/Valuta-1.1.0.apk` |
| Windows | `release/Valuta_1.1.0_x64-setup.exe` | run the installer (no admin rights required, installs to `%LOCALAPPDATA%\Valuta`); if SmartScreen warns, click "More info" → "Run anyway" (the installer is not code-signed) |
| Web / PWA | `release/Valuta-web-1.1.0.zip` | unpack to any HTTPS hosting (or run locally with `npm start`); in Chrome/Edge it can be installed as an app via the "Install" button |
| Source code | `app/`, `src-tauri/`, `android/` | build instructions are below in this file |

The same binaries are attached to the [v1.1.0 GitHub Release](https://github.com/r4ll3z/valuta-converter/releases/tag/v1.1.0).

## Features

- **Two interface languages — Russian and English:** `RU` / `EN` switch in the header, automatic default from the system/browser language, saved in settings. In English mode all texts, currency names, ARIA labels, toasts, rate dates, number and date formats switch to English, and the amount input uses a dot as the decimal separator (comma stays accepted as grouping: `1,234.56`).
- 65 currencies: USD, EUR, GBP, JPY, CNY, UZS, RUB, KZT, TRY, CHF, CAD, AUD, INR and other widely used currencies. Every currency has Russian and English names; search matches both plus the code.
- Instant local recalculation when the amount or either currency changes (API requests happen only at startup, on the refresh button, and when the network comes back).
- Two fields (you give / you get), swap currencies (button or `Alt+S`), quick amount chips, clear button.
- Large result display, a rate line `1 USD = … UZS` with the inverse rate, accurate formatting of very large and very small numbers (up to 14 decimal places), fractional amounts (comma or dot as decimal separator).
- Currency picker: search by code, Russian or English name, SVG flags, favourite currencies (star), highlight of the selected currency.
- Favourite currency pairs and 8 popular pairs, history of the last 20 conversions (recorded after a typing pause, on `Enter`, blur or copy), restore from history, clear history.
- Copy result to clipboard with a fallback for environments without the Clipboard API.
- Light and dark themes (system theme by default), manual toggle, preference is saved.
- Separate display of when rates were fetched and the dates of the rates themselves; warnings for stale data (older than 24 h), offline mode, partially missing rates and API errors.
- Rate, settings and history caches in `localStorage`; offline mode; manual refresh (`Alt+R`).
- PWA: `manifest.webmanifest`, custom Service Worker (cache-first for the app shell, network-only for API), icons, installability, proper update flow with an "Update" button.
- Responsive layout with no horizontal scrolling (tested from 320 px), safe-area insets, portrait and landscape orientations, keyboard and mouse/touch support.
- A small author watermark `r4ll3z` in the bottom-right corner of the footer in every version (web/PWA, Windows, Android).

## Tech stack

| Layer | Solution |
| --- | --- |
| UI and logic | Pure HTML, CSS, Vanilla JavaScript (ES modules), ~74 KB of JS uncompressed including the RU/EN dictionaries (the whole `app/` folder is ~580 KB with 65 flags and icons) |
| Exchange rates | [Frankfurter API](https://frankfurter.dev) (ECB reference rates, USD base) + [open.er-api.com](https://www.exchangerate-api.com) (adds currencies missing from Frankfurter: UZS, RUB, KZT, etc., and serves as a fallback) |
| Flags | SVG files from [flag-icons](https://github.com/lipis/flag-icons) 7.9.0 (MIT), 65 files, ~380 KB, bundled locally |
| PWA | `manifest.webmanifest`, hand-written Service Worker with no libraries |
| Windows | [Tauri 2](https://tauri.app) (Rust wrapper + system WebView2), NSIS installer (`.exe`) |
| Android | [Capacitor 6](https://capacitorjs.com) + `@capacitor/status-bar`, release APK |
| Tests | `node:test` (unit and live API tests), `playwright-core` + installed Edge (end-to-end browser checks) |

## Project structure

```
valuta/
├─ app/                      # shared web part (the PWA itself; embedded by Tauri and Capacitor)
│  ├─ index.html
│  ├─ css/style.css
│  ├─ js/
│  │  ├─ app.js              # UI logic
│  │  ├─ rates.js            # API, parsing, merging, cache, calculations, amount input
│  │  ├─ format.js           # locale-aware number, date and data-age formatting (ru-RU / en-US)
│  │  ├─ i18n.js             # RU/EN dictionaries, language detection and translation helper
│  │  ├─ currencies.js       # 65-currency reference list (Russian + English names)
│  │  └─ theme-init.js       # applies the theme and document language before first paint
│  ├─ flags/                 # 65 SVG flags
│  ├─ icons/                 # PWA icons and favicons
│  ├─ manifest.webmanifest
│  └─ sw.js                  # generated by scripts/build-sw.mjs
├─ src-tauri/                # Windows wrapper (Tauri 2)
│  ├─ src/main.rs, src/lib.rs, build.rs
│  ├─ tauri.conf.json        # window, CSP, NSIS installer
│  ├─ capabilities/default.json
│  ├─ icons/                 # app icons and icon.ico
│  └─ Cargo.toml
├─ android/                  # Capacitor 6 project (no keys or generated files)
│  ├─ app/src/main/…         # manifest, themes, icons, splash, Java source
│  ├─ gradle/, gradlew, gradlew.bat, *.gradle
│  └─ .gitignore             # builds, assets/public and Cordova plugins are recreated by `cap sync`
├─ release/                  # ready builds for friends and GitHub Releases
│  ├─ Valuta_1.1.0_x64-setup.exe
│  ├─ Valuta-1.1.0.apk
│  └─ Valuta-web-1.1.0.zip
├─ scripts/                  # generators (sw.js, icons, splash, local server, flags)
├─ tests/                    # unit/live/e2e/update-sw/windows-tauri tests and screenshots
├─ .gitignore                # node_modules, target, build, keystore never reach git
├─ capacitor.config.json
├─ package.json / package-lock.json
└─ README.md
```

## Running the web version and PWA

Requires Node.js 20+ (tested on 24).

```powershell
npm install
npm start            # http://localhost:4173
```

`npm start` runs a minimal static server (`scripts/serve.mjs`) serving the `app/` folder. For production, deploy the contents of `app/` to any HTTPS hosting (Service Workers require HTTPS or localhost). Installing the PWA: use the "Install" button in the header (it appears when the browser offers installation) or the browser menu.

Useful commands:

```powershell
npm run sw           # regenerate app/sw.js (the precache list) after changing assets
python scripts/make_icons.py        # regenerate icons and splash screens (requires Pillow)
node scripts/fetch-flags.mjs        # re-download the flag-icons SVG files
```

## Windows: installer and building from source

Prebuilt installer: `release/Valuta_1.1.0_x64-setup.exe` — NSIS, 1.31 MB (1,370,432 bytes), per-user installation without administrator rights (into `%LOCALAPPDATA%\Valuta`), SHA-256 `44CB89B5EF37A8C30FCA870E4C6E83FBE3E46BB8C895A3EBE50CDBB2773F61F8`. The `valuta.exe` binary itself is 3.2 MB. Version 1.1.0 adds the Russian/English interface switch (`RU` / `EN` in the header); the `r4ll3z` watermark remains in the bottom-right corner of the footer. The installer is not code-signed, so SmartScreen may show an "Unknown publisher" warning on first launch — expected for a self-built app.

What is inside: `valuta.exe` is a Tauri 2 window using the system WebView2; `app/` is embedded into the executable and the network is used only for fetching rates. The window is resizable, from 340×560 up to any size, and the layout adapts to its width (two columns on desktop, one column in a narrow window). Settings, history and the rate cache are stored in WebView2's `localStorage` (`%LOCALAPPDATA%\app.valuta.converter\EBWebView`) and survive restarts; offline mode uses the last saved rates.

Rebuilding (standard Tauri path):

1. Install Rust (stable, `x86_64-pc-windows-msvc`) and Visual Studio Build Tools with the "Desktop development with C++" workload and Windows SDK 10/11 (Node.js is also required).
2. Run:

```powershell
npm install
npm run tauri:build
```

Output: `src-tauri/target/release/bundle/nsis/Valuta_1.1.0_x64-setup.exe`.

> The machine that prepared this project had no MSVC linker or Windows SDK installed, so the binary and installer were built with the same `cargo build --release --target x86_64-pc-windows-msvc` using the LLVM/clang-cl + lld-link toolchain and MSVC CRT / Windows SDK headers and libraries fetched by cargo-xwin; the NSIS package was produced by the stock Tauri CLI bundler. On a normal machine with Build Tools, the command above is all you need.

## Android: APK and building from source

Prebuilt APK: `release/Valuta-1.1.0.apk` — signed release build (v1 + v2 signature schemes confirmed by `apksigner verify`), `applicationId app.valuta.converter`, versionCode 3, versionName `1.1.0`, minSdk 22, targetSdk 34, size 3.20 MB (3,354,034 bytes), SHA-256 `B307A1302D97A4F4D7FD3722DEA2DC2730D34CAD229D8C0091FA25BF19AB5755`.

What is configured in the Android project:

- launcher icons (including an adaptive icon for Android 8+) and a branded splash screen (portrait and landscape);
- `windowSoftInputMode="adjustResize"`, `resizeableActivity="true"`, both orientations supported, `usesCleartextTraffic="false"`, only the `INTERNET` permission;
- window theme and `@capacitor/status-bar`: the status bar follows the selected app theme (light/dark), the navigation bar is dark; `viewport-fit=cover` and `env(safe-area-inset-*)` account for display cutouts and system bars;
- offline mode and rate caching work exactly as in the PWA (the Service Worker is not registered in the native build so it cannot interfere with embedded asset updates);
- Capacitor serves `https://localhost` from `assets/public`, so `localStorage` (settings, history, rates) persists between launches.

Rebuilding:

Requirements: JDK 17, Android SDK Platform 34 and Build-Tools 34, Node.js 20+, `JAVA_HOME` and `ANDROID_HOME` environment variables (or `android/local.properties` with `sdk.dir`). Gradle 8.2.1 is downloaded automatically by the wrapper.

> The public archive does not contain the generated folders `android/app/src/main/assets/public` and `android/capacitor-cordova-android-plugins` (they are in `.gitignore`) — `npx cap sync android` recreates them after `npm install`.

```powershell
npm install
npx cap sync android
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
.\gradlew.bat assembleRelease
```

Output: `android/app/build/outputs/apk/release/app-release.apk` (copy it to `release/` manually).

Signing: the prebuilt APK in `release/` is already signed with a local self-signed key `CN=Valuta` (the key itself is intentionally not included in the archive). For your own `assembleRelease` build you need your own key: `android/app/build.gradle` reads `android/keystore.properties` (gitignored, along with the `android/keystore/` folder). Create the key and the properties file:

```powershell
keytool -genkeypair -v -keystore android/keystore/valuta-release.jks -alias valuta -keyalg RSA -keysize 2048 -validity 10000
@'
storeFile=keystore/valuta-release.jks
storePassword=your_password
keyAlias=valuta
keyPassword=your_password
'@ | Set-Content -Encoding ascii android/keystore.properties
```

Without `keystore.properties`, `assembleRelease` produces an unsigned APK; for debugging use `.\gradlew.bat assembleDebug`. If you publish to Google Play, use your own key and keep it safe — it must never reach git.

Installing on a device: `adb install release/Valuta-1.1.0.apk`, or copy the APK to the phone and open it (allow installs from unknown sources).

## Rates, precision and reliability

- **Sources.** `https://api.frankfurter.dev/v1/latest?base=USD` is the primary source (ECB rates, 30 currencies, `date` field). `https://open.er-api.com/v6/latest/USD` is the secondary source (166 currencies, `time_last_update_unix`); only currencies missing from Frankfurter (UZS, RUB, KZT, AED, etc.) are taken from it. If Frankfurter is unavailable, all currencies come from open.er-api.com; if open.er-api.com is unavailable, ECB currencies keep working and the rest are honestly marked as "no rate". Both requests run in parallel with a 10 s timeout and response structure validation; garbage, negative and non-numeric values are discarded.
- **No made-up rates.** Without a successful API response and without a cache, the app shows "—", "No rate data" and an error message; the cache is never filled with placeholders.
- **Calculation.** All rates are stored as "units of currency per 1 USD"; conversion is `amount / rate[from] * rate[to]` (for identical currencies the amount is returned as is). Division by zero is impossible: rates are validated as finite and positive before any calculation. Amounts are limited to 12 integer digits and 8 fractional digits; overflow is rejected.
- **Rounding.** Result: 2 decimals for values ≥ 1, up to 4 decimals for 0.01…1, and up to 4 significant digits for smaller values (never more than 14 decimal places). Rate line: 2 decimals for ≥ 1000, up to 4 for ≥ 1, up to 8 for < 1. Thousands are grouped with spaces and the decimal separator is a comma (`ru-RU`).
- **Dates.** The UI shows "Updated: DD.MM.YYYY, HH:MM" (when the device fetched the data) and separately "Rates: ECB (Frankfurter) as of DD.MM.YYYY · open.er-api.com as of DD.MM.YYYY" (the dates of the rates themselves). Cache older than 24 hours is marked as stale; when offline, a warning shows the age of the data.
- **Cache and offline.** `localStorage` keys: `valuta.rates.v1` (rates + metadata), `valuta.settings.v1` (currencies, amount, theme, favourites), `valuta.history.v1` (up to 20 entries). On startup the UI is rendered immediately from cache and rates are refreshed in the background. All `localStorage` writes are wrapped in `try/catch`.
- **Security.** The Tauri CSP allows scripts/styles from `self` only, images from `self`/`data:`, and network access only to the two API domains. The app contains no `eval`, no inline scripts and no inline styles.

## Testing

```powershell
npm test                 # 17 unit tests (incl. EN formatting/input and dictionary checks) + 1 live API test (requires internet)
npm start                # in a separate window
npm run test:e2e         # 39 end-to-end checks in Edge (desktop, mobile viewports, RU + EN)
node tests/update-sw.mjs # Service Worker update flow (requires the server to be running)
node tests/shots.mjs     # screenshots into tests/screenshots/
node tests/windows-tauri.mjs "$env:LOCALAPPDATA\Valuta\valuta.exe"   # verify the installed Windows app over WebView2 CDP
```

The end-to-end suite (`tests/e2e.mjs`) runs in real Chromium/Edge and covers: loading rates from both APIs and coverage of all 65 currencies, no API requests while typing, iterating over every currency through search and comparing results, precision and formatting (including 0.00000001 and 12-digit amounts), input filtering, identical currencies, clipboard copy, favourite currencies and pairs, history and its persistence, themes and persistence, offline mode (stale cache and no cache), partial and total API failures, network recovery, no horizontal scrolling at widths 320–1440 px, the currency picker on different screens, hotkeys and ARIA attributes, manifest and icons, load metrics, and the language layer: English by default for `en-US`, absence of Cyrillic in the English UI, English number/date/rate formats, dot decimal input with comma grouping, English picker/search/favourites, live RU ↔ EN switching (including converting the decimal separator in the input without changing the value), persistence of the chosen language after reload, and the mobile header with the RU/EN switch at 320–740 px.

## Screenshots

| Desktop, light theme | Desktop, dark theme |
| --- | --- |
| ![Desktop, light theme](tests/screenshots/desktop-light.png) | ![Desktop, dark theme](tests/screenshots/desktop-dark.png) |

| Phone, light theme | Currency picker | Windows app |
| --- | --- | --- |
| ![Phone, light theme](tests/screenshots/mobile-light.png) | ![Currency picker](tests/screenshots/mobile-picker.png) | ![Windows app](tests/screenshots/windows-app-light.png) |

| Desktop, English | Phone, English | Currency picker, English |
| --- | --- | --- |
| ![Desktop, English](tests/screenshots/desktop-en.png) | ![Phone, English](tests/screenshots/mobile-en.png) | ![Currency picker, English](tests/screenshots/mobile-picker-en.png) |

More screenshots (mobile dark theme, 320 px viewport, landscape orientation, Windows app in dark theme, English dark theme, etc.) are in `tests/screenshots/` and can be regenerated with `node tests/shots.mjs`.

## Verification

| Area | Status |
| --- | --- |
| All supported currencies | ✅ 65 currencies; unit and live coverage tests, e2e loop over every currency in the UI |
| Calculation accuracy | ✅ unit tests (direct, inverse and cross rates, small/large amounts) + browser verification |
| API behaviour | ✅ live requests to both APIs; failure of one or both sources covered in e2e |
| Rate caching | ✅ `localStorage`, cache validation, instant startup from cache |
| Offline mode | ✅ e2e: loading from the Service Worker cache, calculating from saved rates, warnings |
| Light and dark themes | ✅ toggle, system theme by default, persistence, meta theme-color, Android status bar |
| Interface languages (RU / EN) | ✅ `RU` / `EN` switch in the header, automatic default from the browser/system language, saved between launches; all texts, ARIA labels, toasts, 65 currency names, number/date/rate formats and the input decimal separator follow the language; verified by 4 unit tests, e2e section [8] and in the Windows app |
| Mobile adaptation | ✅ 320–1440 px, portrait/landscape, no horizontal scrolling, currency picker bottom sheet |
| Windows | ✅ installer built and verified in a real run: silent `/S` install, launching the installed `valuta.exe`, connecting over WebView2 CDP — app loads, CSP does not block the API, RU ⇄ EN switching, all interactions and window resizing work |
| Android | ⚠️ APK built, signed and verified statically (`apksigner`, `aapt2`, APK contents); it has not been launched on a real device or emulator — the build environment has no device and no hardware virtualization for an emulator |
| JavaScript errors | ✅ 0 console errors in all e2e scenarios and in the Windows app (except expected network errors in API failure tests) |
| Settings and history persistence | ✅ verified by page reload and by restarting the Windows app (theme, amount, pair, favourite pairs, history, rate cache) |
| Real APK and EXE builds | ✅ `release/Valuta-1.1.0.apk` (3.20 MB), `release/Valuta_1.1.0_x64-setup.exe` (1.31 MB) and `release/Valuta-web-1.1.0.zip` (web) are built; the RU/EN switch and the `r4ll3z` watermark are present in all versions |

### Build and runtime verification results

**Web/PWA (Chromium/Edge, headless):**

- `npm test` — 18/18 tests (17 unit tests, including dictionary completeness/placeholder parity, English number/date formats and English input parsing, + 1 live test of both APIs and coverage of all 65 currencies).
- `tests/e2e.mjs` — 39/39 checks, 0 console errors; local server metrics: FCP ~0.4 s, DOMContentLoaded ~0.5 s, 18 local requests, ~132 KB transferred (including flags, icons and the i18n dictionary), ~74 KB of JS uncompressed.
- Section [8] of the e2e suite covers languages: English by default for an `en-US` browser, no Cyrillic anywhere in the English UI, `1,224,316.46` / `12,243.16` / `Dec 16, 2026` formats, `1234.56` and `1,234.56` input, English history ("today, HH:MM"), English picker with search by Russian names, star labels and badges, live RU → EN → RU switching with the decimal separator converted in the input (`12.5` ⇄ `12,5`), persistence after reload, and the mobile header with the RU/EN switch at 320–740 px.
- `tests/update-sw.mjs` — Service Worker update: a new version installs, waits for confirmation, activates via the button, the old `valuta-1.1.0` cache is deleted, the page reloads and keeps working (82 precached resources, including `js/i18n.js`).
- Version 1.1.0: RU/EN interface switch, automatic language detection, translated texts/currency names/formats; version 1.0.1 added the small `r4ll3z` watermark in the bottom-right corner of the footer (10 px, muted colour, right-aligned). Layout checked at 320–1440 px, no horizontal scrolling.
- Screenshots: `tests/screenshots/` (desktop/mobile RU and EN, light/dark themes, currency pickers, 320 px, landscape).

**Windows (Tauri 2, WebView2):**

- `valuta.exe` — 3.2 MB; NSIS installer — 1.31 MB (1,370,432 bytes, SHA-256 `44CB89B5…73F61F8`). Build: `cargo build --release --target x86_64-pc-windows-msvc --features tauri/custom-protocol` (LLVM 20.1.8 clang-cl/lld-link + MSVC CRT/Windows SDK from the cargo-xwin cache) and `tauri bundle -b nsis`.
- Installer verified: `Valuta_1.1.0_x64-setup.exe /S` → exit code 0, `%LOCALAPPDATA%\Valuta\valuta.exe` (3.2 MB) and `uninstall.exe` appeared, plus an entry in "Apps & features" (Valuta 1.1.0). Silent uninstall `/S` was verified too — no traces left.
- `tests/windows-tauri.mjs` against the installed `valuta.exe` (WebView2 CDP): the `r4ll3z` watermark is visible in the bottom-right corner (10 px, 42 px from the right edge at a 1041 px window width — at the footer edge); **RU ⇄ EN switch works live in the Tauri window** (English title `Valuta — currency converter`, label "You give", currency "US Dollar", result `1,224,316.46`, theme label "Switch to dark theme", and back to Russian `1 224 316,46` / "Отдаю"); URL `http://tauri.localhost/`, `isSecureContext=true`, CSP does not block requests to Frankfurter and open.er-api.com; 100 USD → 1,224,316.46 UZS; theme toggle, amount input, pair change, favourites, clipboard copy; after a restart the theme (dark), amount `250,75`, pair EUR → USD, favourite pair, history and rate cache persisted; the window was resized from 1041×742 to ~401×655 — the layout switched to a single column with no horizontal scrolling. Screenshots: `windows-app-light.png`, `windows-app-dark.png`, `windows-app-narrow.png`, `windows-app-restart.png`.

**Android (Capacitor 6):**

- `app-release.apk` — 3.20 MB (3,354,034 bytes, SHA-256 `B307A130…AB5755`), `applicationId app.valuta.converter`, versionCode 3, versionName 1.1.0, minSdk 22, targetSdk 34. `apksigner verify`: v1 and v2 signatures are valid, certificate `CN=Valuta` (SHA-256 `97e23f15…e685fd`).
- The APK's web assets were verified: `assets/public/index.html` contains the `RU` / `EN` switch (`data-lang="en"`) and the `r4ll3z` watermark, `assets/public/js/i18n.js` contains the English dictionary, `app.js` contains `setLanguage`, `assets/public/css/style.css` contains the `.watermark` styles, `sw.js` has cache version `1.1.0` and precaches `js/i18n.js`; adaptive icons, splash, the `capacitor-status-bar` plugin and manifest attributes were checked too (`windowSoftInputMode=adjustResize`, `resizeableActivity=true`, `usesCleartextTraffic=false`, only the `INTERNET` permission).
- **Not verified on a device:** the build environment has no connected Android device, and an emulator is impossible (no hardware virtualization). So actually launching the APK and checking touch input, system bars and the status bar on Android remain untested in real life; the web layer that powers the APK has been verified in Chromium at mobile viewport sizes.

## Publishing on GitHub

This archive is prepared as a repository: `.gitignore` excludes `node_modules`, `target`, `build`, `.gradle`, `android/keystore/` and `android/keystore.properties`, while the ready builds live in `release/` and are not ignored.

```powershell
git init
git add .
git commit -m "Valuta 1.1.0 - currency converter (PWA, Windows, Android)"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/valuta-converter.git
git push -u origin main
```

Recommendations:

- never add signing keys (`android/keystore/`, `android/keystore.properties`) to the repository — they are already gitignored and are not included in this archive;
- you can keep the binaries in `release/` (this archive already includes them) or attach them to GitHub Releases under tag `v1.1.0` while keeping only sources in the repository;
- no API keys are needed: Frankfurter and open.er-api.com work without authentication;
- for GitHub Pages, deploy the contents of `release/Valuta-web-1.1.0.zip` (or the `app/` folder) as a static site.

## Licenses and data

- The project code was written for this task and may be used freely; author watermark: `r4ll3z`.
- Flags: [flag-icons](https://github.com/lipis/flag-icons), MIT License.
- Rates: Frankfurter (ECB data) and open.er-api.com (ExchangeRate-API). Rates are for reference only and do not constitute an offer.
