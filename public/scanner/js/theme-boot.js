// Runs before CSS (render-blocking), like the platform's theme-boot.js: html[data-theme] = light | dark.
(function () {
  var c = 'system';
  try { c = localStorage.getItem('pts-theme') || 'system'; } catch (e) { /* default */ }
  var dark = c === 'dark' || (c === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}());
