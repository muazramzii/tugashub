// Colour theme: light, dark, or follow the system. Loaded in <head> before the
// stylesheet so the page never flashes the wrong theme. The choice is only a
// display preference, so it lives in this browser (localStorage), not the account.
(function () {
  var KEY = 'tugashub-theme';
  var ORDER = ['system', 'light', 'dark'];
  var LABEL = { system: 'Theme: match system', light: 'Theme: light', dark: 'Theme: dark' };
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function stored() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch (e) { return 'system'; }
  }

  function apply(pref) {
    var dark = pref === 'dark' || (pref === 'system' && media && media.matches);
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    root.setAttribute('data-theme-pref', pref);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#131514' : '#1f6f50');
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-label', LABEL[pref]);
      buttons[i].setAttribute('title', LABEL[pref] + ' (click to change)');
    }
  }

  apply(stored());

  // "System" follows the OS live, e.g. when it switches to dark at sunset.
  if (media) {
    var onChange = function () { if (stored() === 'system') apply('system'); };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }

  // The buttons are created after this script runs, so label them once the page is parsed.
  document.addEventListener('DOMContentLoaded', function () { apply(stored()); });

  document.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-theme-toggle]') : null;
    if (!btn) return;
    var next = ORDER[(ORDER.indexOf(stored()) + 1) % ORDER.length];
    try {
      if (next === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, next);
    } catch (err) { /* private mode: the choice just lasts for this page */ }
    apply(next);
  });

  // Another tab changed the theme.
  window.addEventListener('storage', function (e) { if (e.key === KEY) apply(stored()); });
})();
