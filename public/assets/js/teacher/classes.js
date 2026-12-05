// ==========================================
// CLASSES.JS - Classes, join codes & student accounts
// ==========================================

var teacherClasses = [];
var activeClassId = null;
var lastStudentCredentials = '';

async function classesApi(url, options = {}) {
  const opts = { ...options };
  if (opts.body && typeof opts.body !== 'string') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  try {
    const res = await apiFetch(url, opts);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success, data };
  } catch (err) {
    return { ok: false, data: { error: 'Connection error. Please try again.' } };
  }
}

function classStudentLink(joinCode) {
  return `${window.location.origin}/student.html?code=${encodeURIComponent(joinCode)}`;
}

function findTeacherClass(classId) {
  return teacherClasses.find(c => Number(c.id) === Number(classId)) || null;
}

async function copyToClipboard(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const temp = document.createElement('textarea');
    temp.value = text;
    document.body.appendChild(temp);
    temp.select();
    document.execCommand('copy');
    document.body.removeChild(temp);
  }
  showToast(successMsg || 'Copied to clipboard.');
}

// The shared confirm modal's button says "Delete"; relabel it for the duration of one prompt
async function confirmClassAction(message, title, buttonLabel) {
  const btn = document.getElementById('confirm-modal-ok-btn') || document.getElementById('custom-modal-confirm');
  const previous = btn ? btn.textContent : null;
  if (btn) btn.textContent = buttonLabel;
  try {
    return await showConfirmModal(message, title);
  } finally {
    if (btn) btn.textContent = previous;
  }
}

// ----------------- CLASS LIST -----------------

async function loadTeacherClasses() {
  const listEl = document.getElementById('classes-list');
  const { ok, data } = await classesApi('/api/classes');
  if (!ok) {
    if (listEl) listEl.innerHTML = `<p class="cls-empty">${escapeHtml(data.error || 'Could not load classes.')}</p>`;
    return;
  }

  teacherClasses = data.classes || [];
  renderClassesList();
  renderAssignmentClassPicker();

  if (activeClassId !== null) {
    if (findTeacherClass(activeClassId)) loadClassDetail(activeClassId);
    else closeClassDetail();
  }
}

function renderClassesList() {
  const listEl = document.getElementById('classes-list');
  if (!listEl) return;

  if (!teacherClasses.length) {
    listEl.innerHTML = '<p class="cls-empty">No classes yet. Create your first class above.</p>';
    return;
  }

  listEl.innerHTML = teacherClasses.map(c => {
    const active = Number(c.active_count) || 0;
    const pending = Number(c.pending_count) || 0;
    const pendingPill = pending
      ? `<span class="pill-badge pill-amber">${pending} waiting for approval</span>`
      : '';
    const selected = Number(c.id) === activeClassId ? ' cls-row-active' : '';
    return `
      <div class="cls-row${selected}">
        <div class="cls-row-main">
          <div class="cls-row-title">${escapeHtml(c.name)}</div>
          <div class="cls-sub">
            ${c.subject ? escapeHtml(c.subject) + ' · ' : ''}${active} student${active === 1 ? '' : 's'}
            · Code <span class="cls-code">${escapeHtml(c.join_code)}</span>
          </div>
          ${pendingPill ? `<div style="margin-top:6px;">${pendingPill}</div>` : ''}
        </div>
        <div class="cls-actions">
          <button type="button" class="ghost" onclick="copyToClipboard(classStudentLink('${escapeHtml(c.join_code)}'), 'Student link copied.')">📋 Copy link</button>
          <button type="button" class="ghost" onclick="openClassDetail(${Number(c.id)})">Manage</button>
        </div>
      </div>`;
  }).join('');
}

// Keeps every "Class" dropdown (assignment form, MCQ publish, online test publish) in sync with the class list
function renderAssignmentClassPicker() {
  const optionsHtml = '<option value="">No class (share link only)</option>' + teacherClasses
    .map(c => `<option value="${Number(c.id)}">${escapeHtml(c.name)}${c.subject ? ' (' + escapeHtml(c.subject) + ')' : ''}</option>`)
    .join('');
  document.querySelectorAll('select.class-picker').forEach((select) => {
    const previous = select.value;
    select.innerHTML = optionsHtml;
    if (previous && findTeacherClass(previous)) select.value = previous;
  });
}

// Value to send as `classId` when publishing ('' = no class)
function selectedClassId(selectId) {
  const select = document.getElementById(selectId);
  return select ? select.value : '';
}

async function createClass() {
  const nameEl = document.getElementById('class-name-input');
  const subjectEl = document.getElementById('class-subject-input');
  const approvalEl = document.getElementById('class-approval-input');
  const btn = document.getElementById('class-create-btn');

  const name = nameEl.value.trim();
  if (!name) {
    alert('Please enter a class name.');
    nameEl.focus();
    return;
  }

  btn.disabled = true;
  const { ok, data } = await classesApi('/api/classes', {
    method: 'POST',
    body: { name, subject: subjectEl.value.trim(), requiresApproval: approvalEl.checked }
  });
  btn.disabled = false;

  if (!ok) {
    alert(data.error || 'Failed to create class.');
    return;
  }

  nameEl.value = '';
  subjectEl.value = '';
  showToast(`Class "${name}" created. Join code: ${data.class.join_code}`);
  await loadTeacherClasses();
  openClassDetail(Number(data.class.id));
}

// ----------------- CLASS DETAIL -----------------

function openClassDetail(classId) {
  activeClassId = Number(classId);
  document.getElementById('student-credentials-box').style.display = 'none';
  renderClassesList();
  loadClassDetail(activeClassId);
  document.getElementById('class-detail-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeClassDetail() {
  activeClassId = null;
  document.getElementById('class-detail-card').style.display = 'none';
  renderClassesList();
}

async function loadClassDetail(classId) {
  const card = document.getElementById('class-detail-card');
  const { ok, data } = await classesApi(`/api/classes/${classId}/enrollments`);
  if (classId !== activeClassId) return; // teacher switched class while this was loading
  if (!ok) {
    alert(data.error || 'Failed to load class.');
    closeClassDetail();
    return;
  }

  const cls = data.class;
  document.getElementById('class-detail-name').textContent = cls.name;
  document.getElementById('class-detail-subject').textContent = [
    cls.subject,
    Number(cls.requires_approval) ? 'New students need your approval' : 'Students join instantly with the code'
  ].filter(Boolean).join(' · ');
  document.getElementById('class-detail-code').textContent = cls.join_code;
  document.getElementById('class-detail-link').textContent = classStudentLink(cls.join_code);

  const enrollments = data.enrollments || [];
  const pending = enrollments.filter(e => e.status === 'pending');
  const active = enrollments.filter(e => e.status === 'active');

  document.getElementById('class-pending-wrap').style.display = pending.length ? 'block' : 'none';
  document.getElementById('class-pending-list').innerHTML = pending.map(e => `
    <tr>
      <td>${escapeHtml(e.full_name)}</td>
      <td class="cls-mono">${escapeHtml(e.username || '')}</td>
      <td>
        <button class="btn-approve" onclick="setEnrollmentStatus(${Number(e.student_id)}, 'active')">Approve</button>
        <button class="ghost ghost-danger cls-btn-sm" onclick="setEnrollmentStatus(${Number(e.student_id)}, 'removed')">Reject</button>
      </td>
    </tr>`).join('');

  document.getElementById('class-active-count').textContent = String(active.length);
  document.getElementById('class-active-list').innerHTML = active.length
    ? active.map(e => `
      <tr>
        <td>${escapeHtml(e.full_name)}</td>
        <td class="cls-mono">${escapeHtml(e.username || '')}</td>
        <td>${escapeHtml(formatJoinedDate(e.joined_at))}</td>
        <td><button class="ghost ghost-danger cls-btn-sm" onclick="setEnrollmentStatus(${Number(e.student_id)}, 'removed')">Remove</button></td>
      </tr>`).join('')
    : '<tr><td colspan="4" class="cls-empty-cell">No students yet. Share the student link or create accounts below.</td></tr>';

  card.style.display = 'block';
}

function formatJoinedDate(value) {
  if (!value) return '';
  // SQLite CURRENT_TIMESTAMP is UTC without a zone marker
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : String(value).replace(' ', 'T') + 'Z');
  return isNaN(d.getTime()) ? String(value) : d.toLocaleDateString();
}

async function setEnrollmentStatus(studentId, status) {
  if (activeClassId === null) return;
  if (status === 'removed') {
    const confirmed = await confirmClassAction(
      'Remove this student from the class? Their account stays, and they can rejoin with the class code.',
      'Remove Student',
      'Remove'
    );
    if (!confirmed) return;
  }

  const { ok, data } = await classesApi(`/api/classes/${activeClassId}/enrollments/${studentId}`, {
    method: 'POST',
    body: { status }
  });
  if (!ok) {
    alert(data.error || 'Failed to update student.');
    return;
  }
  showToast(status === 'active' ? 'Student approved.' : 'Student removed from class.');
  loadTeacherClasses();
}

async function archiveActiveClass() {
  const cls = findTeacherClass(activeClassId);
  if (!cls) return;
  const confirmed = await confirmClassAction(
    `Archive "${cls.name}"? It will disappear from your list and its join code will stop working. Student accounts and past submissions are kept.`,
    'Archive Class',
    'Archive'
  );
  if (!confirmed) return;

  const { ok, data } = await classesApi(`/api/classes/${cls.id}/archive`, { method: 'POST' });
  if (!ok) {
    alert(data.error || 'Failed to archive class.');
    return;
  }
  showToast(`Class "${cls.name}" archived.`);
  closeClassDetail();
  loadTeacherClasses();
}

function copyActiveClassLink() {
  const cls = findTeacherClass(activeClassId);
  if (cls) copyToClipboard(classStudentLink(cls.join_code), 'Student link copied.');
}

// ----------------- STUDENT ACCOUNTS -----------------

// Meets the server rule: 8+ chars with upper, lower, number and special character
function generateStudentPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%&*?'];
  const all = sets.join('');
  const rand = (max) => {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] % max;
  };
  const chars = sets.map(s => s[rand(s.length)]);
  while (chars.length < 10) chars.push(all[rand(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function fillGeneratedStudentPassword() {
  document.getElementById('student-password-input').value = generateStudentPassword();
}

async function createStudentForActiveClass() {
  if (activeClassId === null) return;
  const nameEl = document.getElementById('student-fullname-input');
  const userEl = document.getElementById('student-username-input');
  const passEl = document.getElementById('student-password-input');
  const btn = document.getElementById('student-create-btn');

  const fullName = nameEl.value.trim();
  const username = userEl.value.trim().toLowerCase();
  const password = passEl.value;

  if (!fullName || !username || !password) {
    alert('Please fill in the full name, username and password.');
    return;
  }

  btn.disabled = true;
  const { ok, data } = await classesApi(`/api/classes/${activeClassId}/students`, {
    method: 'POST',
    body: { fullName, username, password }
  });
  btn.disabled = false;

  if (!ok) {
    alert(data.error || 'Failed to create student account.');
    return;
  }

  lastStudentCredentials =
    `Name: ${fullName}\nUsername: ${username}\nPassword: ${password}\nSign in at: ${window.location.origin}/login.html`;
  document.getElementById('student-credentials-text').textContent = lastStudentCredentials;
  document.getElementById('student-credentials-box').style.display = 'block';

  nameEl.value = '';
  userEl.value = '';
  passEl.value = '';
  showToast(`Account created for ${fullName}.`);
  loadTeacherClasses();
}

function copyStudentCredentials() {
  if (lastStudentCredentials) copyToClipboard(lastStudentCredentials, 'Student details copied.');
}
