// ============================================================
// LECTURER.JS — course + session management, live check-ins, reports
// ============================================================

let currentUser = null;
let currentCourses = [];
let activeSession = null; // { id, courseId, courseName }
let rotateInterval = null;
let countdownInterval = null;
let liveUnsubscribe = null;
let nextRotateAt = null; // Date — when the current token stops being valid

document.getElementById('logout-btn').addEventListener('click', () => {
  auth.signOut().then(() => window.location.href = 'index.html');
});

auth.onAuthStateChanged(async (user) => {
  if (!user) { window.location.href = 'index.html'; return; }

  const userDoc = await db.collection('users').doc(user.uid).get();
  if (!userDoc.exists) { window.location.href = 'index.html'; return; }
  const data = userDoc.data();

  if (data.role === 'admin') { window.location.href = 'admin.html'; return; }
  if (data.role !== 'lecturer') { window.location.href = 'student.html'; return; }

  currentUser = { uid: user.uid, name: data.name };
  await loadCourses();
  listenTodayCount();
  await resumeActiveSessionIfAny();
});

// If the lecturer reloads the page mid-class, the browser forgets the
// in-progress session even though it's still "active" in Firestore.
// This reconnects to it instead of leaving it silently orphaned.
async function resumeActiveSessionIfAny() {
  const snap = await db.collection('sessions')
    .where('lecturerId', '==', currentUser.uid)
    .where('active', '==', true)
    .get();

  if (snap.empty) return;

  // Self-heal: if earlier testing left more than one session "active"
  // at once, keep only the most recently created one and force-close
  // the rest — this is exactly what was causing the lecturer screen
  // to listen to a different session than the one students were
  // actually scanning.
  const sorted = snap.docs.sort((a, b) => {
    const at = a.data().createdAt ? a.data().createdAt.toMillis() : 0;
    const bt = b.data().createdAt ? b.data().createdAt.toMillis() : 0;
    return bt - at;
  });
  const [mostRecent, ...stale] = sorted;

  await Promise.all(stale.map(d => d.ref.update({ active: false })));

  const session = mostRecent.data();
  activeSession = {
    id: mostRecent.id,
    courseId: session.courseId,
    courseName: session.courseName,
    intervalSeconds: session.tokenIntervalSeconds
  };

  document.getElementById('course-select').value = session.courseId;
  renderSessionQr(mostRecent.id, session.currentToken);
  startRotationTimer();
  listenForCheckins(mostRecent.id);

  document.getElementById('start-session-btn').style.display = 'none';
  document.getElementById('end-session-btn').style.display = 'inline-block';
  document.getElementById('session-display').style.display = 'block';
}

// ---------- Courses ----------

async function loadCourses() {
  const select = document.getElementById('course-select');
  const snap = await db.collection('courses').where('lecturerId', '==', currentUser.uid).get();
  currentCourses = snap.docs.map(d => ({ id: d.id, ...d.data() }));

  document.getElementById('stat-courses').textContent = currentCourses.length;

  if (currentCourses.length === 0) {
    select.innerHTML = '<option value="">No courses yet — add one</option>';
    return;
  }
  select.innerHTML = currentCourses.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  loadReport(select.value);
}

document.getElementById('course-select').addEventListener('change', (e) => loadReport(e.target.value));

document.getElementById('add-course-btn').addEventListener('click', async () => {
  const name = prompt('New course name (e.g. "CS301 - Cloud Computing"):');
  if (!name || !name.trim()) return;
  const ref = await db.collection('courses').add({
    name: name.trim(),
    lecturerId: currentUser.uid,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  });
  await loadCourses();
  document.getElementById('course-select').value = ref.id;
  loadReport(ref.id);
});

// ---------- Sessions ----------

document.getElementById('start-session-btn').addEventListener('click', startSession);
document.getElementById('end-session-btn').addEventListener('click', endSession);

async function startSession() {
  const courseId = document.getElementById('course-select').value;
  if (!courseId) { alert('Pick or create a course first.'); return; }
  if (activeSession) { alert('End the current session before starting a new one.'); return; }

  // Safety net: close out any stray "active" sessions for this lecturer
  // before creating a new one, so there's never more than one at a time.
  const staleSnap = await db.collection('sessions')
    .where('lecturerId', '==', currentUser.uid)
    .where('active', '==', true)
    .get();
  await Promise.all(staleSnap.docs.map(d => d.ref.update({ active: false })));

  const intervalSeconds = parseInt(document.getElementById('interval-select').value, 10);
  const course = currentCourses.find(c => c.id === courseId);
  const token = randomToken();

  const ref = await db.collection('sessions').add({
    courseId,
    courseName: course ? course.name : null,
    lecturerId: currentUser.uid,
    active: true,
    currentToken: token,
    previousToken: null,
    tokenIntervalSeconds: intervalSeconds,
    tokenIssuedAt: firebase.firestore.FieldValue.serverTimestamp(),
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  });

  activeSession = { id: ref.id, courseId, courseName: course ? course.name : null, intervalSeconds };

  renderSessionQr(ref.id, token);
  startRotationTimer();
  listenForCheckins(ref.id);

  document.getElementById('start-session-btn').style.display = 'none';
  document.getElementById('end-session-btn').style.display = 'inline-block';
  document.getElementById('session-display').style.display = 'block';
}

async function endSession() {
  if (!activeSession) return;
  await db.collection('sessions').doc(activeSession.id).update({ active: false });
  cleanupSession();
  loadReport(document.getElementById('course-select').value);
}

function cleanupSession() {
  if (rotateInterval) clearInterval(rotateInterval);
  if (countdownInterval) clearInterval(countdownInterval);
  if (liveUnsubscribe) liveUnsubscribe();
  activeSession = null;
  nextRotateAt = null;
  document.getElementById('session-display').style.display = 'none';
  document.getElementById('start-session-btn').style.display = 'inline-block';
  document.getElementById('end-session-btn').style.display = 'none';
}

function renderSessionQr(sessionId, token) {
  const container = document.getElementById('session-qr-canvas');
  container.innerHTML = '';
  new QRCode(container, {
    text: JSON.stringify({ sessionId, token }),
    width: 220,
    height: 220,
    colorDark: '#1c2b2d',
    colorLight: '#ffffff'
  });
}

// Rotates the QR token every `intervalSeconds`, writing the new token to
// the session doc (so scans against the old one immediately stop working)
// and re-rendering the on-screen QR code with it.
function startRotationTimer() {
  const { id, intervalSeconds } = activeSession;
  nextRotateAt = new Date(Date.now() + intervalSeconds * 1000);

  if (rotateInterval) clearInterval(rotateInterval);
  rotateInterval = setInterval(async () => {
    if (!activeSession) return;
    const sessionDoc = await db.collection('sessions').doc(id).get();
    const outgoingToken = sessionDoc.exists ? sessionDoc.data().currentToken : null;
    const newToken = randomToken();
    await db.collection('sessions').doc(id).update({
      previousToken: outgoingToken,
      currentToken: newToken,
      tokenIssuedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    renderSessionQr(id, newToken);
    nextRotateAt = new Date(Date.now() + intervalSeconds * 1000);
  }, intervalSeconds * 1000);

  const timerEl = document.getElementById('session-timer');
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(() => {
    if (!nextRotateAt) return;
    const remaining = Math.max(0, Math.ceil((nextRotateAt.getTime() - Date.now()) / 1000));
    timerEl.textContent = `Refreshes in ${remaining}s`;
  }, 250);
}

function listenForCheckins(sessionId) {
  const wrap = document.getElementById('live-checkins-wrap');
  if (liveUnsubscribe) liveUnsubscribe();

  liveUnsubscribe = db.collection('attendance')
    .where('sessionId', '==', sessionId)
    .where('lecturerId', '==', currentUser.uid)
    .onSnapshot((snap) => {
      if (snap.empty) {
        wrap.innerHTML = '<div class="empty">No check-ins yet — waiting for students to scan.</div>';
        return;
      }
      const rows = snap.docs.map(d => d.data()).sort((a, b) => {
        const at = a.timestamp ? a.timestamp.toMillis() : 0;
        const bt = b.timestamp ? b.timestamp.toMillis() : 0;
        return bt - at;
      });
      const html = rows.map(r => {
        const time = r.timestamp ? r.timestamp.toDate().toLocaleTimeString() : 'just now';
        return `<tr><td>${escapeHtml(r.studentName || '—')}</td><td>${escapeHtml(r.studentCode || '—')}</td><td>${time}</td></tr>`;
      }).join('');
      wrap.innerHTML = `<table><thead><tr><th>Student</th><th>ID</th><th>Checked in</th></tr></thead><tbody>${html}</tbody></table>`;
    }, (err) => {
      console.error(err);
      wrap.innerHTML = `<div class="empty">Couldn't load live check-ins: ${err.message || err}</div>`;
    });
}

function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12))).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Reports ----------

let currentReportRows = []; // cached full set for the selected course, before filters

document.getElementById('filter-date-from').addEventListener('change', renderFilteredReport);
document.getElementById('filter-date-to').addEventListener('change', renderFilteredReport);
document.getElementById('filter-name').addEventListener('input', renderFilteredReport);

let reportLoaded = false; // tracks whether loadReport ever finished, so the
                           // empty-state message can tell "still loading /
                           // errored" apart from "genuinely no attendance"

async function loadReport(courseId) {
  const wrap = document.getElementById('report-table-wrap');
  reportLoaded = false;
  if (!courseId) {
    currentReportRows = [];
    wrap.innerHTML = '<div class="empty">Select a course to see its attendance.</div>';
    return;
  }
  wrap.innerHTML = '<div class="empty">Loading...</div>';

  try {
    const snap = await db.collection('attendance')
      .where('courseId', '==', courseId)
      .where('lecturerId', '==', currentUser.uid)
      .orderBy('timestamp', 'desc')
      .limit(500)
      .get();

    currentReportRows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    reportLoaded = true;
    renderFilteredReport();
  } catch (err) {
    console.error('loadReport failed:', err);
    reportLoaded = true; // it did finish — just with an error
    currentReportRows = [];
    if (err.code === 'failed-precondition') {
      // Firestore needs a composite index for this two-filter + orderBy
      // query. The error message contains a direct link that builds the
      // exact index needed — surface it instead of hiding it in the console.
      wrap.innerHTML = `<div class="empty">This report needs a one-time database index before it can load.
        Open the browser console (F12) and click the link in the error message starting with
        "https://console.firebase.google.com" — it creates the index automatically. Wait about a minute, then reselect the course.</div>`;
    } else {
      wrap.innerHTML = `<div class="empty">Couldn't load the report: ${err.message || err}</div>`;
    }
  }
}

function renderFilteredReport() {
  const wrap = document.getElementById('report-table-wrap');
  if (!reportLoaded) return; // still loading or showing an error — don't stomp on that message

  const fromVal = document.getElementById('filter-date-from').value;
  const toVal = document.getElementById('filter-date-to').value;
  const nameVal = document.getElementById('filter-name').value.trim().toLowerCase();

  if (currentReportRows.length === 0) {
    wrap.innerHTML = '<div class="empty">No attendance recorded for this course yet.</div>';
    return;
  }

  const filtered = currentReportRows.filter(r => {
    if (!r.timestamp) return false;
    const d = r.timestamp.toDate();
    if (fromVal) { const from = new Date(fromVal); from.setHours(0, 0, 0, 0); if (d < from) return false; }
    if (toVal) { const to = new Date(toVal); to.setHours(23, 59, 59, 999); if (d > to) return false; }
    if (nameVal && !(r.studentName || '').toLowerCase().includes(nameVal)) return false;
    return true;
  });

  if (filtered.length === 0) {
    wrap.innerHTML = '<div class="empty">No records match those filters.</div>';
    return;
  }

  const html = filtered.map(r => {
    const date = r.timestamp.toDate().toLocaleString();
    return `<tr>
      <td>${escapeHtml(r.studentName || '—')}</td>
      <td>${escapeHtml(r.studentCode || '—')}</td>
      <td>${date}</td>
      <td><span class="status-pill status-present">Present</span></td>
      <td><button type="button" class="row-delete-btn" data-id="${r.id}" data-name="${escapeHtml(r.studentName || 'this student')}">Remove</button></td>
    </tr>`;
  }).join('');

  wrap.innerHTML = `<table>
    <thead><tr><th>Student</th><th>Student ID</th><th>Date &amp; Time</th><th>Status</th><th></th></tr></thead>
    <tbody>${html}</tbody>
  </table>`;

  wrap.querySelectorAll('.row-delete-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const recordId = btn.getAttribute('data-id');
      const name = btn.getAttribute('data-name');
      const ok = confirm(`Remove ${name}'s check-in from this course's attendance history?\n\nIf their session is still active, they'll be able to scan and check in again afterward. This cannot be undone.`);
      if (!ok) return;
      try {
        await db.collection('attendance').doc(recordId).delete();
        currentReportRows = currentReportRows.filter(row => row.id !== recordId);
        renderFilteredReport();
      } catch (err) {
        alert("Couldn't remove this record: " + (err.message || err));
      }
    });
  });
}

document.getElementById('export-csv-btn').addEventListener('click', async () => {
  const courseId = document.getElementById('course-select').value;
  if (!courseId) { alert('Select a course first.'); return; }

  let snap;
  try {
    snap = await db.collection('attendance')
      .where('courseId', '==', courseId)
      .where('lecturerId', '==', currentUser.uid)
      .orderBy('timestamp', 'desc')
      .get();
  } catch (err) {
    console.error('CSV export query failed:', err);
    if (err.code === 'failed-precondition') {
      alert('This needs a one-time database index first. Open the browser console (F12), click the "https://console.firebase.google.com" link in the red error, wait about a minute, then try exporting again.');
    } else {
      alert("Couldn't export: " + (err.message || err));
    }
    return;
  }
  if (snap.empty) { alert('No records to export.'); return; }

  let csv = 'Student,Student ID,Date & Time,Status\n';
  snap.docs.forEach(d => {
    const r = d.data();
    const date = r.timestamp ? r.timestamp.toDate().toLocaleString() : '';
    csv += `"${r.studentName || ''}","${r.studentCode || ''}","${date}","present"\n`;
  });

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'attendance-report.csv';
  a.click();
  URL.revokeObjectURL(url);
});

// ---------- Stats ----------

// Live listener, not a one-time read — this is what makes the count update
// instantly the moment a check-in is added OR a record is deleted, and
// still show the correct number after a page refresh (it re-queries the
// real database on load, never a cached/hardcoded value).
// Deliberately queries on lecturerId ONLY (a single equality filter is
// always auto-indexed by Firestore, no manual index needed) and filters
// down to "today" in JS afterward. Combining an equality filter with a
// timestamp range filter, like the old version did, requires a composite
// index to be built manually in the Firebase console — this sidesteps
// that entirely so the count just works, no console step required.
function listenTodayCount() {
  const statEl = document.getElementById('stat-today');
  db.collection('attendance')
    .where('lecturerId', '==', currentUser.uid)
    .onSnapshot((snap) => {
      const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
      let count = 0;
      snap.forEach(doc => {
        const ts = doc.data().timestamp;
        if (ts && ts.toDate() >= startOfDay) count++;
      });
      statEl.textContent = count;
      statEl.title = '';
    }, (err) => {
      console.error('Today-count listener failed:', err);
      statEl.textContent = '!';
      statEl.title = "Couldn't load: " + (err.message || err);
    });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
