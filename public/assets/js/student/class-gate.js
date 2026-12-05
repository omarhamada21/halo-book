// ==========================================
// CLASS-GATE.JS - Shared by the student work pages (submit, MCQ test, online test)
// - Work linked to a class is only for signed-in, enrolled students: show why and where to go.
// - A signed-in student's name comes from their account, so it is filled in and locked.
// ==========================================

var StudentClassGate = (function () {
  var GATE_CODES = ['CLASS_LOGIN_REQUIRED', 'CLASS_NOT_ENROLLED', 'CLASS_PENDING'];

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function isGateResponse(data) {
    return Boolean(data && GATE_CODES.indexOf(data.code) !== -1);
  }

  // Full-page card that replaces the work page
  function show(data) {
    var next = window.location.pathname + window.location.search;
    var loginHref = '/login.html?next=' + encodeURIComponent(next);
    var title = data.code === 'CLASS_LOGIN_REQUIRED' ? 'Sign in to continue'
      : data.code === 'CLASS_PENDING' ? 'Waiting for approval'
        : 'Not in this class';
    var primary = data.code === 'CLASS_LOGIN_REQUIRED'
      ? '<a href="' + loginHref + '" style="' + btnStyle(true) + '">Sign in</a>'
      : '<a href="/student" style="' + btnStyle(true) + '">Go to my classes</a>';
    var secondary = data.code === 'CLASS_LOGIN_REQUIRED'
      ? '<a href="/student" style="' + btnStyle(false) + '">Create a student account</a>'
      : '';

    var overlay = document.createElement('div');
    overlay.id = 'class-gate-overlay';
    overlay.setAttribute('style', 'position:fixed;inset:0;z-index:100000;background:#E3E9F6;display:flex;' +
      'align-items:center;justify-content:center;padding:20px;font-family:Inter,system-ui,sans-serif;');
    overlay.innerHTML =
      '<div style="background:#FBFCFE;border:1px solid #C2CEE7;border-radius:12px;max-width:440px;width:100%;' +
      'padding:28px;box-shadow:0 12px 30px rgba(0,0,0,0.12);color:#16233F;">' +
      '<div style="font-family:\'IBM Plex Mono\',monospace;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#1D3A66;margin-bottom:6px;">Class work</div>' +
      '<h1 style="font-family:\'Source Serif 4\',serif;font-size:24px;margin:0 0 10px;">' + esc(title) + '</h1>' +
      '<p style="font-size:14.5px;line-height:1.55;color:#4A5670;margin:0 0 20px;">' + esc(data.error || data.message) + '</p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;">' + primary + secondary + '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
  }

  function btnStyle(primary) {
    return 'display:inline-block;padding:10px 18px;border-radius:7px;font-size:14px;font-weight:600;text-decoration:none;' +
      (primary ? 'background:#16233F;color:#fff;' : 'background:#fff;color:#16233F;border:1px solid #C2CEE7;');
  }

  // Fills + locks the name fields and shows who is signed in
  function applyViewer(viewer, inputIds, options) {
    if (!viewer || !viewer.name) return;
    var showBar = !options || options.showBar !== false;
    (inputIds || []).forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.value = viewer.name;
      el.readOnly = true;
      el.title = 'Your name comes from your student account';
      el.style.background = '#EEF2F9';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

    if (!showBar || document.getElementById('student-identity-bar')) return;
    var bar = document.createElement('div');
    bar.id = 'student-identity-bar';
    bar.setAttribute('style', 'background:#16233F;color:#fff;font-family:Inter,system-ui,sans-serif;font-size:13px;' +
      'padding:8px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;');
    bar.innerHTML =
      '<span>👤 Signed in as <b>' + esc(viewer.name) + '</b>' +
      (viewer.username ? ' (' + esc(viewer.username) + ')' : '') +
      (viewer.className ? ' · Class: <b>' + esc(viewer.className) + '</b>' : '') + '</span>' +
      '<a href="/student" style="color:#fff;text-decoration:underline;">← My classes</a>';
    document.body.insertBefore(bar, document.body.firstChild);
  }

  return { isGateResponse: isGateResponse, show: show, applyViewer: applyViewer };
})();
