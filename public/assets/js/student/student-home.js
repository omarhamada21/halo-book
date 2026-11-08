function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showMsg(el, text, ok) {
  el.className = 'msg ' + (ok ? 'success' : 'error');
  el.style.display = 'block';
  el.textContent = text;
}

function formatDue(iso) {
  if (!iso) return 'No deadline';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? 'Due: ' + iso : 'Due: ' + d.toLocaleString();
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok && data.success, data };
}

async function loadHome() {
  const res = await fetch('/api/student/assignments');
  const data = await res.json();
  if (!data.success) return;

  const classesEl = document.getElementById('classes-list');
  classesEl.innerHTML = data.classes.length
    ? data.classes.map(c => `
        <div class="item row">
          <div>
            <div class="item-title">${escapeHtml(c.name)}</div>
            <div class="item-sub">${escapeHtml(c.subject || '')}</div>
          </div>
          <span class="tag">${c.status === 'active' ? 'Enrolled' : 'Waiting for teacher approval'}</span>
        </div>`).join('')
    : '<p class="item-sub">You are not in any class yet. Enter a class code below.</p>';

  const now = Date.now();
  const listEl = document.getElementById('assignments-list');
  listEl.innerHTML = data.assignments.length
    ? data.assignments.map(a => {
        const closed = a.due_at && new Date(a.due_at).getTime() < now;
        const action = Number(a.submitted)
          ? '<span class="tag">Submitted</span>'
          : closed
            ? '<span class="tag">Closed</span>'
            : `<a class="tag" href="/submit.html?code=${encodeURIComponent(a.code)}">Open</a>`;
        return `
          <div class="item row">
            <div>
              <div class="item-title">${escapeHtml(a.title)}</div>
              <div class="item-sub">${escapeHtml(a.group_title || '')} · ${escapeHtml(formatDue(a.due_at))}</div>
            </div>
            ${action}
          </div>`;
      }).join('')
    : '<p class="item-sub">No assignments yet.</p>';
}

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('register-msg');
  const { ok, data } = await postJson('/api/public/students/register', {
    joinCode: document.getElementById('join-code').value,
    fullName: document.getElementById('full-name').value,
    username: document.getElementById('username').value,
    password: document.getElementById('password').value
  });
  if (!ok) return showMsg(msg, data.error || 'Registration failed.', false);

  const login = await postJson('/api/auth/login', {
    username: document.getElementById('username').value,
    password: document.getElementById('password').value
  });
  if (!login.ok) return showMsg(msg, 'Account created. Please sign in.', true);
  window.location.reload();
});

document.getElementById('join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('join-msg');
  const { ok, data } = await postJson('/api/student/classes/join', {
    joinCode: document.getElementById('join-code-2').value
  });
  if (!ok) return showMsg(msg, data.error || 'Could not join class.', false);
  showMsg(msg, data.pendingApproval ? 'Request sent. Your teacher needs to approve it.' : 'Joined!', true);
  document.getElementById('join-code-2').value = '';
  loadHome();
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.reload();
});

(async function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('code')) document.getElementById('join-code').value = params.get('code');

  const res = await fetch('/api/auth/me').catch(() => null);
  const data = res && res.ok ? await res.json() : null;

  if (data && data.success && data.user) {
    if (data.user.role !== 'student') {
      window.location.replace('/index.html');
      return;
    }
    document.getElementById('welcome').textContent = `Hi, ${data.user.name}`;
    document.getElementById('signed-in').classList.remove('hidden');
    loadHome();
  } else {
    document.getElementById('signed-out').classList.remove('hidden');
  }
})();
