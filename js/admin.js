// ============================================================
// ADMIN.JS — user management + cross-course compliance report
// ============================================================

let currentUser = null;

document.getElementById('logout-btn').addEventListener('click', () => {
  auth.signOut().then(() => window.location.href = 'index.html');
});

auth.onAuthStateChanged(async (user) => {
  if (!user) { window.location.href = 'index.html'; return; }
  const userDoc = await db.collection('users').doc(user.uid).get();
  if (!userDoc.exists) { window.location.href = 'index.html'; return; }
  const data = userDoc.data();
  if (data.role !== 'admin') {
    window.location.href = (data.role === 'lecturer') ? 'lecturer.html' : 'student.html';
    return;
  }
  currentUser = { uid: user.uid, name: data.name };
  loadUsers();
  loadCoursesReport();
});

// ---------- Users ----------

async function loadUsers() {
  const wrap = document.getElementById('users-table-wrap');
  const snap = await db.collection('users').get();
  document.getElementById('stat-users').textContent = snap.size;

  if (snap.empty) { wrap.innerHTML = '<div class="empty">No users yet.</div>'; return; }

  const rows = snap.docs.map(d => {
    const u = d.data();
    const isSelf = d.id === currentUser.uid;
    return `<tr>
      <td>${escapeHtml(u.name || '—')}</td>
      <td>${escapeHtml(u.email || '—')}</td>
      <td>${escapeHtml(u.studentId || '—')}</td>
      <td>
        <select data-uid="${d.id}" class="role-select" ${isSelf ? 'disabled' : ''}>
          <option value="student" ${u.role === 'student' ? 'selected' : ''}>Student</option>
          <option value="lecturer" ${u.role === 'lecturer' ? 'selected' : ''}>Lecturer</option>
          <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
        </select>
      </td>
      <td>
        ${isSelf ? '<span style="color:#889;font-size:0.8rem;">(you)</span>' : `<button type="button" class="row-delete-btn" data-uid="${d.id}" data-name="${escapeHtml(u.name || u.email || 'this user')}">Delete</button>`}
      </td>
    </tr>`;
  }).join('');

  wrap.innerHTML = `<table>
    <thead><tr><th>Name</th><th>Email</th><th>Student ID</th><th>Role</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;

  wrap.querySelectorAll('.role-select').forEach(sel => {
    sel.addEventListener('change', async (e) => {
      const uid = e.target.getAttribute('data-uid');
      const newRole = e.target.value;
      await db.collection('users').doc(uid).update({ role: newRole });
    });
  });

  wrap.querySelectorAll('.row-delete-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const uid = btn.getAttribute('data-uid');
      const name = btn.getAttribute('data-name');
      const ok = confirm(`Delete ${name}'s account?\n\nThis removes their profile so they can no longer sign in or access any dashboard. Their existing attendance records are NOT deleted. This cannot be undone from here.`);
      if (!ok) return;
      try {
        await db.collection('users').doc(uid).delete();
        loadUsers();
      } catch (err) {
        alert("Couldn't delete this account: " + (err.message || err));
      }
    });
  });
}

// ---------- Compliance report ----------

async function loadCoursesReport() {
  const wrap = document.getElementById('courses-report-wrap');
  const coursesSnap = await db.collection('courses').get();
  document.getElementById('stat-courses').textContent = coursesSnap.size;

  if (coursesSnap.empty) { wrap.innerHTML = '<div class="empty">No courses yet.</div>'; return; }

  const lecturerIds = [...new Set(coursesSnap.docs.map(d => d.data().lecturerId))];
  const lecturerNames = {};
  await Promise.all(lecturerIds.map(async (uid) => {
    const u = await db.collection('users').doc(uid).get();
    lecturerNames[uid] = u.exists ? u.data().name : 'Unknown';
  }));

  const attendanceSnap = await db.collection('attendance').get();
  document.getElementById('stat-checkins').textContent = attendanceSnap.size;

  const countByCourse = {};
  attendanceSnap.docs.forEach(d => {
    const courseId = d.data().courseId;
    countByCourse[courseId] = (countByCourse[courseId] || 0) + 1;
  });

  const rows = coursesSnap.docs.map(d => {
    const c = d.data();
    return `<tr>
      <td>${escapeHtml(c.name)}</td>
      <td>${escapeHtml(lecturerNames[c.lecturerId] || '—')}</td>
      <td>${countByCourse[d.id] || 0}</td>
    </tr>`;
  }).join('');

  wrap.innerHTML = `<table>
    <thead><tr><th>Course</th><th>Lecturer</th><th>Total Check-ins</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

document.getElementById('export-csv-btn').addEventListener('click', async () => {
  const coursesSnap = await db.collection('courses').get();
  const attendanceSnap = await db.collection('attendance').get();
  const countByCourse = {};
  attendanceSnap.docs.forEach(d => {
    const courseId = d.data().courseId;
    countByCourse[courseId] = (countByCourse[courseId] || 0) + 1;
  });

  let csv = 'Course,Total Check-ins\n';
  coursesSnap.docs.forEach(d => {
    csv += `"${d.data().name}","${countByCourse[d.id] || 0}"\n`;
  });

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'compliance-report.csv';
  a.click();
  URL.revokeObjectURL(url);
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
