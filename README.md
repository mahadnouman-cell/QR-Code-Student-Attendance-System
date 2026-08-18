# AttendQR — QR Code Student Attendance System
Team 4 — Group 4 (Mahad & Omer)

Matches your mid-term design: **lecturers generate a time-limited QR code per
class session**, project it, and **students scan it with their own phone** to
check themselves in. This is what stops the "screenshot and send to an absent
friend" problem your slides call out — the code expires in minutes and is
tied to one specific session.

---

## 1. Firebase Project Setup (do this first — ~15 min)

1. https://console.firebase.google.com → **Add project**.
2. **Build → Authentication → Get started** → enable **Email/Password**.
3. **Build → Firestore Database → Create database** → start in **test mode**
   (we lock it down with `firestore.rules` before final submission — see
   below).
4. ⚙ **Project settings → Your apps → </> (Web)** → register an app → copy
   the `firebaseConfig` values into `js/firebase-config.js`, replacing the
   placeholders.

### Apply the security rules
Firestore Database → **Rules** tab → paste in `firestore.rules` → **Publish**.

### Promote your first Admin account
There's no public "sign up as admin" — that's intentional (matches your
"Role-Based Accounts... with customized access rights" requirement; open
admin registration would be a security hole). Instead:
1. Register normally as a Lecturer (or Student).
2. Firebase Console → Firestore Database → `users` collection → open your
   user document → change the `role` field to `admin`.
3. Log out and back in — you'll land on `admin.html`, where you can promote
   any other account's role from a dropdown.

### First-run index prompts
The first time a query like "my attendance history" or "this course's
report" runs, Firestore may show a browser-console error with a
"click here to create an index" link. Click it, wait ~1 min, retry. Normal,
one-time per query shape.

---

## 2. Run it locally

Plain HTML/CSS/JS, no build step:
- VS Code "Live Server" extension → right-click `index.html` → Open with
  Live Server, **or**
- `python3 -m http.server 8000` from this folder → open `localhost:8000`.

**Camera scanning needs `https://` or `localhost`** — it won't work opening
`index.html` directly as a `file://` path.

---

## 3. How the app works

- **`index.html`** — register/login, choose Student or Lecturer (admins are
  promoted, not self-registered — see above).
- **`lecturer.html`** — pick/add a course, choose an expiry (5–20 min), hit
  **Generate QR**. That renders a QR code + live countdown to project on
  screen, and a live check-in list that updates in real time as students
  scan. **End Session** closes it early if needed.
- **`student.html`** — tap **Scan QR**, point the camera at the projected
  code. The app validates the session is still active and unexpired, then
  logs one attendance record (duplicate scans are blocked). Shows personal
  attendance history below.
- **`admin.html`** — manage every user's role, and see a compliance report
  of total check-ins per course across all lecturers, with CSV export.

**Firestore collections** (matches your ERD):
- `users/{uid}` → `{ name, email, role, studentId }`
- `courses/{id}` → `{ name, lecturerId }`
- `sessions/{id}` → `{ courseId, courseName, lecturerId, qrToken, createdAt, expiresAt, active }`
- `attendance/{sessionId_studentUid}` → `{ sessionId, studentId, studentName, studentCode, courseId, courseName, lecturerId, timestamp }`

The attendance doc ID is deterministic (`sessionId_studentUid`), which is
what makes "prevents duplicate check-ins" (your non-functional requirement)
enforceable directly in the security rules, not just app logic.

**Not implemented (optional in the assignment):** Firebase Storage for
profile pictures. It's listed as optional in the course guidelines; add it
later if you have time and want the extra "Firebase Storage" evidence
screenshot — it's a small addition (a file input + `storage.ref().put()`).

---

## 4. Deploy to GitHub Pages

```bash
git init
git add .
git commit -m "Initial commit: AttendQR"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git push -u origin main
```

GitHub repo → **Settings → Pages → Source: Deploy from branch → main /
(root)** → Save. Live URL appears in ~1 min.

**Important:** Firebase Console → Authentication → Settings → **Authorized
domains** → add `YOUR_USERNAME.github.io`, or login will fail once deployed.

---

## 5. Mapping to the assignment's cloud-computing topics

- **Cloud model:** SaaS app on Firebase (PaaS).
- **Services used:** Firebase Authentication, Firestore, GitHub Pages hosting.
- **Security reference model:** Firebase Auth for authentication;
  `firestore.rules` for authorization — students read only their own
  records, lecturers only their own courses/sessions, admins see everything.
- **Resource pooling:** many students scanning the same session doc, many
  lecturers/courses sharing the same Firestore database concurrently.
- **SOA:** Frontend (GitHub Pages) → Auth service (Firebase Auth) →
  Database service (Firestore, split into users/courses/sessions/attendance).
- **Database design:** the 4 collections above — matches your ERD directly.
- **CDN:** GitHub Pages serves static files over its CDN.

---

## 6. Suggested plan for the days before Aug 12

- **Today:** Firebase project + config wired up. Test register/login for
  Student, Lecturer, and a promoted Admin, locally.
- **Next:** Full flow end-to-end — lecturer generates a session QR on one
  device/tab, scan it with a phone (or a second browser tab logged in as a
  different student) to confirm check-in, duplicate-scan blocking, and
  expiry all work. Deploy to GitHub Pages, re-test live (camera permissions
  differ over https vs local). Take the required screenshots.
- **Last day:** IMRAD report, slides, rehearse the live demo. Have a backup
  device with a pre-registered student account in case Wi-Fi or camera
  access flakes out during the real demo.

---

## 7. Submission checklist

- [ ] GitHub repo link
- [ ] Live GitHub Pages URL
- [ ] Firebase evidence (Auth, Firestore collections, security rules)
- [ ] Source code (this repo)
- [ ] Presentation slides
- [ ] IMRAD report (PDF + docx)
- [ ] Screenshots: homepage, login, register, all 3 dashboards, session QR
      generation, live scan/check-in, CRUD ops, responsive/mobile view
