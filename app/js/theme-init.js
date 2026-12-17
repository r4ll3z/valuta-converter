// Выполняется синхронно до загрузки CSS, чтобы не было вспышки чужой темы.
(function () {
  var theme;
  try {
    var raw = localStorage.getItem('valuta.settings.v1');
    var saved = raw ? JSON.parse(raw).theme : null;
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch (e) { /* localStorage может быть недоступен */ }
  if (!theme) {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
