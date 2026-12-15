(function () {
  'use strict';
  var RETRY_MS = 10000;

  function offlineCopy(onLine) {
    return onLine
      ? {
          heading: 'Can’t reach your Botroom server',
          message:
            'Your network is up, but the server isn’t answering. This page tries again every few seconds.',
        }
      : { heading: 'You’re offline', message: 'Botroom reconnects when your network is back.' };
  }

  if (typeof document === 'undefined') {
    globalThis.offlineCopy = offlineCopy;
    return;
  }

  function render() {
    var copy = offlineCopy(navigator.onLine !== false);
    var heading = document.querySelector('[data-offline-heading]');
    var message = document.querySelector('[data-offline-message]');
    if (heading) heading.textContent = copy.heading;
    if (message) message.textContent = copy.message;
    document.title = copy.heading;
  }

  var checking = false;
  function retryWhenReachable() {
    if (checking || navigator.onLine === false || document.visibilityState !== 'visible') return;
    checking = true;
    fetch(location.href, { method: 'HEAD', cache: 'no-store' })
      .then(function (response) {
        if (response.status < 500) location.reload();
        else checking = false;
      })
      .catch(function () {
        checking = false;
      });
  }

  function start() {
    render();
    var retry = document.querySelector('[data-offline-retry]');
    if (retry) {
      retry.setAttribute('href', location.href);
      retry.addEventListener('click', function (event) {
        event.preventDefault();
        location.reload();
      });
    }
    window.addEventListener('online', function () {
      render();
      location.reload();
    });
    window.addEventListener('offline', render);
    setInterval(retryWhenReachable, RETRY_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
