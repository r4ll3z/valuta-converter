// Выполняется синхронно до загрузки CSS, чтобы не было вспышки чужой темы.
// Заодно выставляет язык документа, чтобы браузер и скринридеры сразу знали язык.
(function () {
  var theme;
  var lang;
  try {
    var raw = localStorage.getItem('valuta.settings.v1');
    var saved = raw ? JSON.parse(raw) : null;
    if (saved) {
      if (saved.theme === 'light' || saved.theme === 'dark') theme = saved.theme;
      if (saved.lang === 'ru' || saved.lang === 'en') lang = saved.lang;
    }
  } catch (e) { /* localStorage может быть недоступен */ }
  if (!theme) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  if (!lang) {
    var nav = String(navigator.language || '').toLowerCase();
    lang = nav.indexOf('ru') === 0 ? 'ru' : 'en';
  }
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('lang', lang);
})();
