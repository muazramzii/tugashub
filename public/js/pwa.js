// Registers the service worker and wires up the push-notification switch on the Settings page.
(function () {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* the app works without it */ });
    });
  }

  var box = document.querySelector('[data-push]');
  if (!box) return;
  var button = box.querySelector('[data-push-toggle]');
  var status = box.querySelector('[data-push-status]');
  var csrf = box.dataset.csrf;

  var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!supported) {
    box.hidden = false;
    status.textContent = 'This browser does not support push notifications. On iPhone, add TugasHub to your Home Screen first.';
    button.hidden = true;
    return;
  }
  box.hidden = false;

  function keyToBytes(base64) {
    var pad = '='.repeat((4 - (base64.length % 4)) % 4);
    var raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(body),
    });
  }

  function render(subscribed) {
    button.textContent = subscribed ? 'Turn off on this device' : 'Enable on this device';
    button.dataset.on = subscribed ? '1' : '';
    status.textContent = subscribed
      ? 'This device gets an alert for new assignments, mentions and comments.'
      : (Notification.permission === 'denied'
        ? 'Notifications are blocked for this site. Allow them in your browser settings, then try again.'
        : 'Get an alert on this device even when TugasHub is closed.');
  }

  navigator.serviceWorker.ready
    .then(function (reg) { return reg.pushManager.getSubscription(); })
    .then(function (sub) { render(Boolean(sub)); });

  button.addEventListener('click', function () {
    button.disabled = true;
    navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription().then(function (existing) {
        if (existing) {
          return post('/push/unsubscribe', { endpoint: existing.endpoint })
            .then(function () { return existing.unsubscribe(); })
            .then(function () { render(false); });
        }
        return Notification.requestPermission().then(function (permission) {
          if (permission !== 'granted') { render(false); return null; }
          return fetch('/push/public-key').then(function (r) { return r.json(); }).then(function (data) {
            return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(data.key) });
          }).then(function (sub) {
            return post('/push/subscribe', sub.toJSON()).then(function (res) {
              if (!res.ok) { return sub.unsubscribe().then(function () { status.textContent = 'Could not enable notifications. Try again.'; }); }
              render(true);
            });
          });
        });
      });
    }).catch(function () {
      status.textContent = 'Something went wrong. Try again.';
    }).then(function () { button.disabled = false; });
  });
})();
