// ==========================================
// SHARED.JS - Global State & Core Utilities
// ==========================================

var currentUser = null;
var activeCode = '';
var allAssignmentsMap = {};
var currentBundleTasks = [];
var portalSubmissions = [];
var manualResults = [];
var livePollTimer = null;

var userOrgs = [];
var ORG_STORAGE_KEY = 'halo_org_id';

function getSelectedOrgId() {
  try { return localStorage.getItem(ORG_STORAGE_KEY); } catch (_) { return null; }
}

// Every dashboard API call acts inside one organization, chosen by the X-Org-Id header
function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const orgId = getSelectedOrgId();
  if (orgId && String(url).startsWith('/api/')) headers.set('X-Org-Id', orgId);
  return fetch(url, { ...options, headers });
}

// Teacher control: are this assignment's / test's results visible to its students?
// endpoint receives POST { released: bool }; onChange(newReleasedAt) lets the caller keep its state in step.
function renderReleaseBar(el, { releasedAt, endpoint, onChange }) {
  if (!el) return;
  const released = Boolean(releasedAt);
  el.innerHTML = `
    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:12.5px;">
      <span class="pill-badge ${released ? 'pill-green' : 'pill-amber'}">
        ${released ? '👁️ Results visible to students' : '🔒 Results hidden from students'}
      </span>
      <button type="button" class="ghost" style="padding:2px 10px; font-size:11.5px; border-radius:4px;">
        ${released ? 'Hide results' : '📤 Release results to students'}
      </button>
    </div>`;
  el.style.display = 'block';
  el.querySelector('button').addEventListener('click', async (e) => {
    const question = released
      ? 'Hide these results from students again?'
      : 'Release these results? Students will see their score and feedback, including your corrections.';
    if (!confirm(question)) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ released: !released })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not update result visibility.');
      const next = data.released ? new Date().toISOString() : null;
      if (typeof onChange === 'function') onChange(next);
      renderReleaseBar(el, { releasedAt: next, endpoint, onChange });
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
    }
  });
}

function initOrgSwitcher(orgs) {
  userOrgs = (orgs || []).filter(o => o.role === 'admin' || o.role === 'teacher');
  const stored = getSelectedOrgId();
  const selected = userOrgs.find(o => String(o.id) === stored) || userOrgs[0];
  try {
    if (selected) localStorage.setItem(ORG_STORAGE_KEY, String(selected.id));
    else localStorage.removeItem(ORG_STORAGE_KEY);
  } catch (_) { }

  const select = document.getElementById('org-switcher');
  if (!select || userOrgs.length < 2) return;
  select.innerHTML = userOrgs
    .map(o => `<option value="${o.id}">${escapeHtml(o.name)}</option>`)
    .join('');
  select.value = String(selected.id);
  select.style.display = 'inline-block';
  select.onchange = () => {
    try { localStorage.setItem(ORG_STORAGE_KEY, select.value); } catch (_) { }
    window.location.reload();
  };
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// For work submitted from a student account: "👤 username · Class" (empty for guests)
function studentIdentityBadge(row) {
  if (!row || !row.student_username) return '';
  const cls = row.student_class ? ` · ${escapeHtml(row.student_class)}` : '';
  return `<span class="pill-badge pill-green" title="Submitted from a student account">👤 ${escapeHtml(row.student_username)}${cls}</span>`;
}

function showToast(message) {
  const toast = document.getElementById('custom-toast');
  const text = document.getElementById('custom-toast-text');
  if (!toast || !text) return;
  text.textContent = message;
  toast.style.display = 'flex';
  setTimeout(() => {
    toast.style.display = 'none';
  }, 4000);
}

function showConfirmModal(message, title = 'Confirm Deletion') {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal') || document.getElementById('custom-modal-overlay');
    const msgEl = document.getElementById('confirm-modal-message') || document.getElementById('custom-modal-message');
    const titleEl = document.getElementById('confirm-modal-title') || document.getElementById('custom-modal-title');
    const okBtn = document.getElementById('confirm-modal-ok-btn') || document.getElementById('custom-modal-confirm');
    const cancelBtn = document.getElementById('confirm-modal-cancel-btn') || document.getElementById('custom-modal-cancel');

    msgEl.textContent = message;
    if (titleEl) titleEl.textContent = title;
    modal.style.display = 'flex';

    function cleanup(result) {
      modal.style.display = 'none';
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      resolve(result);
    }

    function onOk() { cleanup(true); }
    function onCancel() { cleanup(false); }

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
  });
}

function setMinDateOnly() {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const minDate = `${yyyy}-${mm}-${dd}`;
  const dateInput = document.getElementById('assign-deadline-date');
  if (dateInput) {
    dateInput.min = minDate;
  }
}

function getIsoFrom12h(dateId, hourId, minId, ampmId) {
  const dVal = document.getElementById(dateId).value;
  const hVal = document.getElementById(hourId).value;
  const mVal = document.getElementById(minId).value;
  const ampmVal = document.getElementById(ampmId).value;

  if (!dVal || !hVal || !mVal || !ampmVal) return null;

  let hour = parseInt(hVal, 10);
  if (ampmVal === 'PM' && hour < 12) hour += 12;
  if (ampmVal === 'AM' && hour === 12) hour = 0;

  const dateObj = new Date(`${dVal}T${String(hour).padStart(2, '0')}:${mVal}:00`);
  return isNaN(dateObj.getTime()) ? null : dateObj.toISOString();
}

function formatDeadlineString(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return 'Due: ' + isoStr;
    const formattedCairo = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(d);
    return 'Due: ' + formattedCairo;
  } catch (e) {
    return 'Due: ' + isoStr;
  }
}

function getIntegrityPill(label, score) {
  const s = parseInt(score, 10) || 0;
  if (s >= 50) return `<span class="pill-badge pill-red">⚠️ ${label}: ${s}%</span>`;
  if (s >= 25) return `<span class="pill-badge pill-amber">${label}: ${s}%</span>`;
  return `<span class="pill-badge pill-green">${label}: ${s}%</span>`;
}

// Authentication Check & Initialization
// Only a real auth failure (401/403) sends the user to the login page; a server/network
// hiccup retries instead of logging them out.
var AUTH_RETRY_DELAYS_MS = [1500, 3000, 6000, 10000];

function loadSession(attempt = 0) {
  return fetch('/api/auth/me')
    .then(async (res) => {
      if (res.status === 401 || res.status === 403) return { authFailed: true };
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `Server error ${res.status}`);
      return data;
    })
    .catch((err) => {
      if (attempt >= AUTH_RETRY_DELAYS_MS.length) {
        showToast('Could not reach the server. Please refresh the page.');
        throw err;
      }
      return new Promise(resolve => setTimeout(resolve, AUTH_RETRY_DELAYS_MS[attempt]))
        .then(() => loadSession(attempt + 1));
    });
}

loadSession()
  .then(data => {
    if (data.authFailed) {
      window.location.replace('/login.html');
      return;
    }
    if (data.success && data.user) {
      if (data.user.role === 'student') {
        window.location.replace('/student.html');
        return;
      }
      currentUser = data.user;
      initOrgSwitcher(data.orgs);
      let displayRole = 'Teacher';
      if (data.user.role === 'root') displayRole = 'Root User';
      else if (data.user.role === 'admin') displayRole = 'Admin';

      document.getElementById('user-display').textContent = `👤 ${data.user.name} (${displayRole})`;
      
      if (['root', 'admin'].includes(data.user.role)) {
        document.getElementById('admin-panel-btn').style.display = 'inline-block';
      }

      if (data.user.status !== 'approved' && !['root', 'admin'].includes(data.user.role)) {
        document.getElementById('pending-banner').style.display = 'block';
        const mb = document.getElementById('mark-btn');
        if (mb) mb.disabled = true;
      }
      setMinDateOnly();
      if (typeof renderTaskDefinitions === 'function') renderTaskDefinitions();
      if (typeof loadTeacherAssignments === 'function') loadTeacherAssignments();
      if (typeof loadTeacherMcqTests === 'function') loadTeacherMcqTests();
      if (typeof loadTeacherClasses === 'function') loadTeacherClasses();

      // Deep links from the new console (/app): ?mode=<tab> opens that tab, ?admin=1 the user admin panel
      const params = new URLSearchParams(window.location.search);
      if (params.get('mode') && typeof switchMode === 'function') switchMode(params.get('mode'));
      if (params.get('admin') === '1' && ['root', 'admin'].includes(data.user.role) && typeof openAdminModal === 'function') {
        openAdminModal();
      }
    }
  })
  .catch((err) => { console.error('Session load failed:', err.message); });

function logout() {
  fetch('/api/auth/logout', { method: 'POST' }).then(() => window.location.replace('/login.html'));
}
