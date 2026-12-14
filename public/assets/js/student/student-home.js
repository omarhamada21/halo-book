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

function isClosed(iso) {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return !isNaN(t) && t < Date.now();
}

async function postJson(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success, data };
  } catch (_) {
    return { ok: false, data: { error: 'Could not reach the server. Please try again.' } };
  }
}

// Retries server/network failures; only a real "not signed in" answer counts as signed out
async function fetchWithRetry(url, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return res;
      lastErr = new Error('Server error ' + res.status);
    } catch (err) {
      lastErr = err;
    }
    await new Promise(r => setTimeout(r, 1000 * (i + 1)));
  }
  throw lastErr;
}

// One row per piece of work: title, class + deadline, and an Open / Submitted / Closed tag
function workRow({ title, sub, submitted, closed, href, doneLabel }) {
  const action = submitted
    ? `<span class="tag tag-done">${escapeHtml(doneLabel || 'Submitted')}</span>`
    : closed
      ? '<span class="tag tag-closed">Closed</span>'
      : `<a class="tag tag-open" href="${href}">Open</a>`;
  return `
    <div class="item row">
      <div>
        <div class="item-title">${escapeHtml(title)}</div>
        <div class="item-sub">${escapeHtml(sub)}</div>
      </div>
      ${action}
    </div>`;
}

function renderList(elId, rows, emptyText) {
  document.getElementById(elId).innerHTML = rows.length
    ? rows.join('')
    : `<p class="item-sub">${escapeHtml(emptyText)}</p>`;
}

// Tasks created together share a bundle and open on one page
function groupAssignments(assignments) {
  const groups = new Map();
  for (const a of assignments) {
    const key = a.bundle_code || a.code;
    if (!groups.has(key)) groups.set(key, { key, isBundle: Boolean(a.bundle_code), tasks: [] });
    groups.get(key).tasks.push(a);
  }
  return [...groups.values()];
}

async function loadHome() {
  const errEl = document.getElementById('load-error');
  errEl.style.display = 'none';

  let data;
  try {
    const res = await fetchWithRetry('/api/student/assignments');
    data = await res.json();
    if (!data.success) throw new Error(data.error || 'Failed to load.');
  } catch (err) {
    showMsg(errEl, 'Could not load your classes and work. Please refresh in a moment.', false);
    return;
  }

  const classes = data.classes || [];
  document.getElementById('classes-list').innerHTML = classes.length
    ? classes.map(c => `
        <div class="item row">
          <div>
            <div class="item-title">${escapeHtml(c.name)}</div>
            <div class="item-sub">${escapeHtml([c.subject, c.teacher_name ? 'Teacher: ' + c.teacher_name : ''].filter(Boolean).join(' · '))}</div>
          </div>
          ${c.status === 'active'
            ? '<span class="tag tag-done">Enrolled</span>'
            : '<span class="tag tag-wait">Waiting for teacher approval</span>'}
        </div>`).join('')
    : '<p class="item-sub">You are not in any class yet. Enter a class code below.</p>';

  const noActiveClass = !classes.some(c => c.status === 'active');
  const emptyText = noActiveClass ? 'Nothing yet. Work appears here once your teacher approves you.' : 'Nothing assigned yet.';

  renderList('assignments-list', groupAssignments(data.assignments || []).map(g => {
    const first = g.tasks[0];
    const allDone = g.tasks.every(t => Number(t.submitted));
    const someDone = g.tasks.some(t => Number(t.submitted));
    const title = g.tasks.length > 1 ? `${first.group_title || first.title} (${g.tasks.length} tasks)` : first.title;
    const href = g.isBundle
      ? `/submit.html?bundle=${encodeURIComponent(g.key)}`
      : `/submit.html?code=${encodeURIComponent(first.code)}`;
    return workRow({
      title,
      sub: `${first.class_name} · ${formatDue(first.due_at)}${someDone && !allDone ? ' · some tasks submitted' : ''}`,
      submitted: allDone,
      closed: isClosed(first.due_at),
      href
    });
  }), emptyText);

  renderList('mcq-list', (data.mcqTests || []).map(t => workRow({
    title: t.title,
    sub: `${t.class_name} · ${formatDue(t.due_at)}`,
    submitted: Number(t.submitted),
    doneLabel: t.score ? `Done · ${t.score}` : 'Submitted',
    closed: isClosed(t.due_at),
    href: `/mcq-test.html?code=${encodeURIComponent(t.code)}`
  })), emptyText);

  renderList('online-list', (data.onlineTests || []).map(t => workRow({
    title: t.title,
    sub: `${t.class_name} · ${formatDue(t.due_at)}`,
    submitted: Number(t.submitted),
    closed: isClosed(t.due_at),
    href: `/online-test.html?code=${encodeURIComponent(t.code)}`
  })), emptyText);
}

// ----------------- MY RESULTS -----------------
const KIND_LABEL = { homework: '📝 Assignment', listening: '🎧 Listening test', online: '🧪 Online test' };
// Homework (with its marks) is removed 2 days after the deadline: tell students how long they can look.
const HOMEWORK_KEEP_MS = 2 * 24 * 60 * 60 * 1000;

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString();
}

function lines(text) {
  return String(text || '')
    .split(/\n/)
    .map(l => l.replace(/^\s*[-•]\s*/, '').trim())
    .filter(l => l && l.toLowerCase() !== 'none');
}

function listHtml(items) {
  return items.length ? `<ul>${items.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul>` : '<p class="item-sub">Nothing listed.</p>';
}

function skillsHtml(skills) {
  if (!skills || !skills.length) return '';
  return `<h3>What to practise next</h3>` + skills.map(s => `
    <div class="skill-card">
      <b>${escapeHtml(s.skill || 'Skill')}</b>${s.sub_skill ? ` · ${escapeHtml(s.sub_skill)}` : ''}${s.question_number ? ` <span class="item-sub">(Q${escapeHtml(s.question_number)})</span>` : ''}
      ${s.issue ? `<div>${escapeHtml(s.issue)}</div>` : ''}
      ${s.advice ? `<div class="item-sub">${escapeHtml(s.advice)}</div>` : ''}
      ${s.practice ? `<div><i>Practice:</i> ${escapeHtml(s.practice)}</div>` : ''}
    </div>`).join('');
}

function renderResultDetail(r) {
  if (r.still_marking) return '<p class="item-sub">Your teacher is still marking this. Check back soon.</p>';
  let html = `<div class="result-score">${escapeHtml(r.score_display || '—')}</div>`;

  if (r.kind === 'homework') {
    html += `<h3>Marks by section</h3>${listHtml(lines(r.breakdown))}`;
    html += `<h3>Mistakes to fix</h3>${listHtml(lines(r.mistakes))}`;
    const weak = lines(r.weaknesses);
    if (weak.length) html += `<h3>Areas to improve</h3>${listHtml(weak)}`;
  }

  if (r.kind === 'online') {
    if (r.summary) html += `<h3>Overall</h3><p>${escapeHtml(r.summary)}</p>`;
    const qs = r.questions || [];
    if (qs.length) {
      html += '<h3>Question by question</h3>' + qs.map(q => {
        const cls = q.points_awarded >= q.max_points ? 'full' : q.points_awarded > 0 ? 'part' : 'zero';
        const answer = typeof q.your_answer === 'object' ? JSON.stringify(q.your_answer) : String(q.your_answer ?? '');
        return `
          <div class="q-row ${cls}">
            <div><b>Q${q.number}</b> · ${escapeHtml(q.points_awarded)}/${escapeHtml(q.max_points)}
              ${q.section_type ? `<span class="item-sub">(${escapeHtml(q.section_type)})</span>` : ''}</div>
            ${q.question_type === 'writing' ? '' : `<div class="item-sub">Your answer: ${escapeHtml(answer || '(blank)')}</div>`}
            ${q.commentary ? `<div>${escapeHtml(q.commentary)}</div>` : ''}
            ${q.missed && q.missed.length ? `<div class="item-sub">To improve: ${escapeHtml(q.missed.join('; '))}</div>` : ''}
            ${q.teacher_feedback ? `<div class="teacher-note"><b>Teacher:</b> ${escapeHtml(q.teacher_feedback)}</div>` : ''}
          </div>`;
      }).join('');
    }
  }

  html += skillsHtml(r.skills);
  return html;
}

async function toggleResult(btn) {
  const item = btn.closest('.item');
  const existing = item.querySelector('.result-detail');
  if (existing) {
    existing.remove();
    btn.textContent = 'View';
    return;
  }
  const box = document.createElement('div');
  box.className = 'result-detail';
  box.innerHTML = '<p class="item-sub">Loading...</p>';
  item.appendChild(box);
  btn.textContent = 'Hide';
  try {
    const res = await fetchWithRetry(`/api/student/results/${encodeURIComponent(btn.dataset.kind)}/${encodeURIComponent(btn.dataset.id)}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    box.innerHTML = renderResultDetail(data.result);
  } catch (err) {
    box.innerHTML = `<p class="item-sub">${escapeHtml((err && err.message) || 'Could not load this result.')}</p>`;
  }
}

async function loadResults() {
  const el = document.getElementById('results-list');
  let data;
  try {
    const res = await fetchWithRetry('/api/student/results');
    data = await res.json();
    if (!data.success) throw new Error(data.error);
  } catch (_) {
    el.innerHTML = '<p class="item-sub">Could not load your results. Please refresh in a moment.</p>';
    return;
  }
  const results = data.results || [];
  if (!results.length) {
    el.innerHTML = '<p class="item-sub">No results yet. They appear here once your teacher releases them.</p>';
    return;
  }
  el.innerHTML = results.map(r => {
    const bits = [KIND_LABEL[r.kind] || '', r.class_name, r.submitted_at ? 'Submitted ' + formatDate(r.submitted_at) : ''];
    if (r.kind === 'homework' && r.due_at) {
      const until = new Date(new Date(r.due_at).getTime() + HOMEWORK_KEEP_MS);
      if (!isNaN(until.getTime())) bits.push('Available until ' + until.toLocaleDateString());
    }
    const title = r.kind === 'homework' && r.group_title && r.group_title !== r.title ? `${r.group_title} · ${r.title}` : r.title;
    const score = r.still_marking ? '<span class="tag tag-wait">Being marked</span>' : `<span class="tag tag-done">${escapeHtml(r.score_display || '—')}</span>`;
    return `
      <div class="item">
        <div class="row">
          <div>
            <div class="item-title">${escapeHtml(title)}</div>
            <div class="item-sub">${escapeHtml(bits.filter(Boolean).join(' · '))}</div>
          </div>
          <div class="row" style="gap: 6px;">
            ${score}
            <button type="button" class="tag tag-view" data-kind="${escapeHtml(r.kind)}" data-id="${escapeHtml(r.id)}">View</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

document.getElementById('results-list').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-kind]');
  if (btn) toggleResult(btn);
});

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
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  window.location.reload();
});

(async function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('code')) document.getElementById('join-code').value = params.get('code');

  let res;
  try {
    res = await fetchWithRetry('/api/auth/me');
  } catch (_) {
    document.getElementById('offline').classList.remove('hidden');
    return;
  }

  const data = res.ok ? await res.json().catch(() => null) : null;
  if (data && data.success && data.user) {
    if (data.user.role !== 'student') {
      window.location.replace('/index.html');
      return;
    }
    document.getElementById('welcome').textContent = `Hi, ${data.user.name}`;
    document.getElementById('signed-in').classList.remove('hidden');
    loadHome();
    loadResults();
  } else {
    document.getElementById('signed-out').classList.remove('hidden');
  }
})();
