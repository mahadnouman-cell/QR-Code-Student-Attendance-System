// ============================================================
// STUDENT.JS — scans a session QR shown by the lecturer, checks in,
// and shows this student's attendance history.
// ============================================================

let currentUser = null;
let html5QrCode = null;
let scanning = false;

document.getElementById('logout-btn').addEventListener('click', () => {
  auth.signOut().then(() => window.location.href = 'index.html');
});

auth.onAuthStateChanged(async (user) => {
  if (!user) { window.location.href = 'index.html'; return; }

  const userDoc = await db.collection('users').doc(user.uid).get();
  if (!userDoc.exists) { window.location.href = 'index.html'; return; }
  const data = userDoc.data();

  if (data.role === 'admin') { window.location.href = 'admin.html'; return; }
  if (data.role === 'lecturer') { window.location.href = 'lecturer.html'; return; }

  currentUser = { uid: user.uid, name: data.name, studentId: data.studentId };
  loadAttendanceHistory(user.uid);
});

// ---------- Scanner ----------

document.getElementById('start-scan-btn').addEventListener('click', startScanner);
document.getElementById('stop-scan-btn').addEventListener('click', stopScanner);

//this function is called when the user clicks the "Start Scan" button. It initializes the QR code scanner and starts scanning for QR codes. If the scanner is already running, it does nothing. It also updates the UI to show the "Stop Scan" button and hide the "Start Scan" button.
function startScanner() {
  if (scanning) return;
  html5QrCode = new Html5Qrcode('reader');
  scanning = true;
  document.getElementById('start-scan-btn').style.display = 'none';
  document.getElementById('stop-scan-btn').style.display = 'inline-block';

  html5QrCode.start(
    { facingMode: 'environment' },
    { fps: 10, qrbox: 240 },
    onScanSuccess,
    () => { /* ignore per-frame scan misses */ }
  ).catch((err) => {
    flash('err', 'Camera failed to start: ' + err);
    stopScanner();
  });
}

function stopScanner() {
  if (html5QrCode && scanning) {
    html5QrCode.stop().catch(() => {});
  }
  scanning = false;
  document.getElementById('start-scan-btn').style.display = 'inline-block';
  document.getElementById('stop-scan-btn').style.display = 'none';
}

let handlingScan = false;

async function onScanSuccess(decodedText) {
  if (handlingScan) return;
  handlingScan = true;
  stopScanner();

  try {
    const payload = JSON.parse(decodedText);
    const { sessionId, token } = payload;
    if (!sessionId || !token) throw new Error('Not a valid AttendQR code.');

    const sessionDoc = await db.collection('sessions').doc(sessionId).get();
    if (!sessionDoc.exists) { flash('err', 'Session not found — ask your lecturer to re-generate the code.'); return; }
    const session = sessionDoc.data();

    const GRACE_MS = 10000; // covers camera + network round-trip time
    const issuedAt = session.tokenIssuedAt ? session.tokenIssuedAt.toDate().getTime() : 0;
    const withinGrace = Date.now() - issuedAt <= GRACE_MS;
    const isCurrent = session.currentToken === token;
    const isRecentPrevious = session.previousToken === token && withinGrace;

    if (!isCurrent && !isRecentPrevious) { flash('err', 'That code has already refreshed — scan the current one on screen.'); return; }
    if (!session.active) { flash('err', 'This session has ended.'); return; }

    const attendanceId = `${sessionId}_${currentUser.uid}`;

    try {
      await db.collection('attendance').doc(attendanceId).set({
        sessionId,
        qrToken: token,
        studentId: currentUser.uid,
        studentName: currentUser.name,
        studentCode: currentUser.studentId || null,
        courseId: session.courseId,
        courseName: session.courseName || null,
        lecturerId: session.lecturerId,
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
      });
    } catch (writeErr) {
      if (writeErr.code === 'permission-denied') {
        // permission-denied here has two very different causes: (1) this
        // record already exists (real duplicate — blocked by the "update"
        // rule), or (2) the QR token rotated between scan and write (not
        // a duplicate at all). Check which one actually happened instead
        // of assuming — but if even THIS read is denied (e.g. the
        // firestore.rules file was edited locally but never deployed to
        // Firebase), fall back to an honest, generic message instead of
        // crashing with a raw Firebase error.
        try {
          const existing = await db.collection('attendance').doc(attendanceId).get();
          if (existing.exists) {
            flash('dup', "You're already checked in for this session.");
          } else {
            flash('err', "That code refreshed right as you scanned — start the scanner and try again.");
          }
        } catch (checkErr) {
          console.error('Existence check also denied — rules likely not deployed:', checkErr);
          flash('err', "Check-in was blocked by the server. If this keeps happening, the Firestore rules may need to be redeployed.");
        }
      } else {
        flash('err', "Couldn't record attendance: " + (writeErr.message || writeErr));
      }
      return;
    }

    flash('ok', '✓ Attendance recorded!');
    loadAttendanceHistory(currentUser.uid);
  } catch (err) {
    console.error(err);
    flash('err', "Couldn't read that code: " + (err.message || err));
  } finally {
    handlingScan = false;
  }
}

function flash(type, msg) {
  const el = document.getElementById('scan-feedback');
  el.className = `scan-feedback ${type}`;
  el.textContent = msg;
  setTimeout(() => { el.style.display = 'none'; }, 3000);
}

// ---------- History ----------

async function loadAttendanceHistory(uid) {
  const wrap = document.getElementById('history-table-wrap');
  try {
    const snap = await db.collection('attendance')
      .where('studentId', '==', uid)
      .orderBy('timestamp', 'desc')
      .limit(50)
      .get();

    if (snap.empty) {
      wrap.innerHTML = '<div class="empty">No attendance recorded yet.</div>';
      document.getElementById('stat-total').textContent = 0;
      return;
    }

    const records = snap.docs.map(d => d.data());
    document.getElementById('stat-total').textContent = records.length;

    const rows = records.map(r => {
      const date = r.timestamp ? r.timestamp.toDate().toLocaleString() : '—';
      return `<tr>
        <td>${escapeHtml(r.courseName || r.courseId || '—')}</td>
        <td>${date}</td>
        <td><span class="status-pill status-present">Present</span></td>
      </tr>`;
    }).join('');

    wrap.innerHTML = `<table>
      <thead><tr><th>Course</th><th>Date &amp; Time</th><th>Status</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  } catch (err) {
    console.error(err);
    wrap.innerHTML = `<div class="empty">Couldn't load attendance history. ${err.message || ''}</div>`;
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
