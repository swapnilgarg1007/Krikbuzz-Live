// Runs before the app. During an update of the site a page from a moment ago may ask for files that are
// gone by now. It is loaded again then, a few times at most, instead of staying empty.
(function () {
  var waiting = false;
  window.addEventListener(
    'error',
    function (e) {
      var file = (e.target && (e.target.src || e.target.href)) || '';
      if (waiting || file.indexOf('/assets/') < 0) return;
      waiting = true;
      var tries = 0;
      try {
        tries = Number(sessionStorage.getItem('kb:reloads')) || 0;
        sessionStorage.setItem('kb:reloads', String(tries + 1));
      } catch {
        tries = 9; // it couldn't count, so it doesn't try
      }
      if (tries < 4) {
        setTimeout(
          function () {
            location.reload();
          },
          800 * (tries + 1),
        );
      } else {
        document.body.innerHTML =
          '<main style="padding:48px 24px;color:#f2f4f5;font:16px/1.5 system-ui"><h1 style="font-size:24px">Krikbuzz Live is being updated</h1><p>Reload the page in a minute.</p></main>';
      }
    },
    true,
  );
  window.addEventListener('load', function () {
    if (waiting) return;
    try {
      sessionStorage.removeItem('kb:reloads');
    } catch {
      /* private window */
    }
  });
})();
