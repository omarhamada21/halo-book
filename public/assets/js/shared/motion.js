// ==========================================
// MOTION.JS - Decorative motion for the "Modern Academic" theme (theme.css)
// Purely visual: no page logic depends on it, and it does nothing when the user
// prefers reduced motion. Content is never hidden unless this script is running.
// ==========================================
(function () {
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var body = document.body;
  if (!body) return;

  // Elements that fade/slide in as they scroll into view. Live-updating lists
  // (e.g. results that refresh every few seconds) are deliberately not included.
  var REVEAL_SELECTOR = [
    '.page-console .step',
    '.page-submit .card', '.page-mcq .card', '.page-mcq .q-card',
    '.page-student .item', '.page-console .cls-row'
  ].join(',');

  // ---------- Scroll reveal ----------
  var observer = null;
  if (!reduceMotion && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('mx-motion');
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('mx-in');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0, rootMargin: '0px 0px -40px 0px' }); // 0: very tall cards must still reveal
  }

  function prepareReveal(root) {
    if (!observer) return;
    var nodes = [];
    if (root.matches && root.matches(REVEAL_SELECTOR)) nodes.push(root);
    if (root.querySelectorAll) nodes = nodes.concat(Array.prototype.slice.call(root.querySelectorAll(REVEAL_SELECTOR)));
    var batchIndex = 0;
    nodes.forEach(function (el) {
      if (el.classList.contains('mx-reveal')) return;
      el.style.setProperty('--mx-delay', Math.min(batchIndex++, 6) * 70 + 'ms');
      el.classList.add('mx-reveal');
      observer.observe(el);
    });
  }

  // ---------- Brand canopy: navy band at the top that blends into the page ----------
  // Decorative only (aria-hidden, behind all content). Not on login (has its own hero)
  // or the exam page (kept calm and untouched).
  function setupCanopy() {
    if (body.classList.contains('page-exam') || body.classList.contains('page-login')) return;
    var canopy = document.createElement('div');
    canopy.className = 'mx-canopy';
    canopy.setAttribute('aria-hidden', 'true');
    canopy.innerHTML =
      '<span class="mx-canopy-grid"></span>' +
      '<span class="mx-canopy-orb a"></span><span class="mx-canopy-orb b"></span><span class="mx-canopy-orb c"></span>' +
      '<span class="mx-canopy-rings"></span><span class="mx-canopy-orbit"></span>';
    body.insertBefore(canopy, body.firstChild);
    body.classList.add('mx-has-canopy');

    // Teacher console: the page heading sits on the canopy, so the canopy follows it
    // (the heading moves when the "pending approval" banner appears or text wraps).
    var anchor = document.querySelector('.page-console header');
    if (!anchor) return;
    function pageTop(el) {
      var y = 0;
      for (; el; el = el.offsetParent) y += el.offsetTop;
      return y;
    }
    function fit() {
      canopy.style.setProperty('--mx-canopy-h', (pageTop(anchor) + anchor.offsetHeight + 14) + 'px');
    }
    fit();
    window.addEventListener('resize', fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    if ('ResizeObserver' in window) {
      var resizeObserver = new ResizeObserver(fit);
      for (var el = anchor; el; el = el.previousElementSibling) resizeObserver.observe(el);
    }
  }

  // ---------- Sliding tab indicator (teacher console) ----------
  function setupTabIndicator() {
    var bar = document.querySelector('.page-console .mode-switch');
    if (!bar) return;
    var indicator = document.createElement('span');
    indicator.className = 'mx-tab-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    bar.insertBefore(indicator, bar.firstChild);
    bar.classList.add('mx-has-indicator');

    function move() {
      var active = bar.querySelector('.mode-btn.active');
      if (!active) { indicator.style.width = '0'; return; }
      indicator.style.width = active.offsetWidth + 'px';
      indicator.style.top = active.offsetTop + 'px';
      indicator.style.height = active.offsetHeight + 'px';
      indicator.style.bottom = 'auto';
      indicator.style.transform = 'translateX(' + active.offsetLeft + 'px)';
      if (bar.scrollWidth > bar.clientWidth && active.scrollIntoView) {
        active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    }

    // switchMode() toggles the .active class; follow it whatever triggers the change
    new MutationObserver(move).observe(bar, { subtree: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', move);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(move);
    move();
  }

  // ---------- Click ripple ----------
  function setupRipple() {
    if (reduceMotion) return;
    var RIPPLE_SELECTOR = 'button.primary, .submit-btn, .btn-submit, .btn-lockdown-enter, .btn-start-audio, button.ghost, .mode-btn';
    document.addEventListener('pointerdown', function (e) {
      var btn = e.target.closest && e.target.closest(RIPPLE_SELECTOR);
      if (!btn || btn.disabled) return;
      var style = getComputedStyle(btn);
      if (style.position === 'static') btn.style.position = 'relative';
      if (style.overflow !== 'hidden') btn.style.overflow = 'hidden';
      var rect = btn.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height);
      var ripple = document.createElement('span');
      ripple.className = 'mx-ripple';
      ripple.style.width = ripple.style.height = size + 'px';
      ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
      ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
      btn.appendChild(ripple);
      setTimeout(function () { if (ripple.parentNode) ripple.parentNode.removeChild(ripple); }, 650);
    }, { passive: true });
  }

  // ---------- Reading progress bar ----------
  function setupProgress() {
    if (body.classList.contains('page-exam') || body.classList.contains('page-login')) return;
    var bar = document.createElement('div');
    bar.className = 'mx-progress';
    bar.setAttribute('aria-hidden', 'true');
    body.appendChild(bar);
    var ticking = false;
    function update() {
      ticking = false;
      var max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, window.scrollY / max) : 0) + ')';
    }
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
    update();
  }

  function init() {
    setupCanopy();
    prepareReveal(document);
    // Content rendered later by page scripts (question lists, class lists, student work)
    if (observer) {
      new MutationObserver(function (mutations) {
        mutations.forEach(function (m) {
          m.addedNodes.forEach(function (node) { if (node.nodeType === 1) prepareReveal(node); });
        });
      }).observe(body, { childList: true, subtree: true });
    }
    setupTabIndicator();
    setupRipple();
    setupProgress();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
