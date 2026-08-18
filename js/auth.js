// ============================================================
// AUTH.JS — handles login, registration, and redirect-by-role
// ============================================================
//
// Registration: format-validated email only (Firebase itself rejects
// malformed addresses with auth/invalid-email). No verification step —
// creating an account signs you straight in.
//
// Forgot password: a "Forgot password?" link is always visible under the
// form. Click it, enter your registered email, and Firebase sends a real
// reset link. That link is Firebase's own hosted reset page — it already
// expires, is single-use, and shows a clear error on its own if it's
// invalid/expired/already used, with no extra code needed on our side.

let isRegisterMode = false;

const form = document.getElementById('auth-form');
const formTitle = document.getElementById('form-title');
const formSub = document.getElementById('form-sub');
const registerFields = document.getElementById('register-fields');
const submitBtn = document.getElementById('submit-btn');
const switchText = document.getElementById('switch-text');
const switchLink = document.getElementById('switch-link');
const errorBox = document.getElementById('error-box');
const successBox = document.getElementById('success-box');
const forgotLink = document.getElementById('forgot-link');
const studentIdWrap = document.getElementById('student-id-wrap');

// Toggle role pill styling
document.querySelectorAll('input[name="role"]').forEach(radio => {
  radio.addEventListener('change', () => {
    document.getElementById('role-student-label').classList.toggle('active', radio.value === 'student' && radio.checked);
    document.getElementById('role-lecturer-label').classList.toggle('active', radio.value === 'lecturer' && radio.checked);
    studentIdWrap.style.display = (document.querySelector('input[name="role"]:checked').value === 'student') ? 'block' : 'none';
  });
});

switchLink.addEventListener('click', () => {
  isRegisterMode = !isRegisterMode;
  registerFields.style.display = isRegisterMode ? 'block' : 'none';
  formTitle.textContent = isRegisterMode ? 'Create your account' : 'Welcome back';
  formSub.textContent = isRegisterMode ? 'Join AttendQR for your class' : 'Sign in to AttendQR to continue';
  submitBtn.textContent = isRegisterMode ? 'Create Account' : 'Sign In';
  switchText.textContent = isRegisterMode ? 'Already have an account?' : "Don't have an account?";
  switchLink.textContent = isRegisterMode ? 'Sign in' : 'Create one';
  hideMessages();
});

function hideMessages() {
  errorBox.style.display = 'none';
  successBox.style.display = 'none';
}

function showError(msg) {
  successBox.style.display = 'none';
  errorBox.textContent = msg;
  errorBox.style.display = 'block';
}

function showSuccess(msg) {
  errorBox.style.display = 'none';
  successBox.textContent = msg;
  successBox.style.display = 'block';
}

// A simple, dependency-free email format check, on top of Firebase's own
// validation — catches obvious typos before we even hit the network.
function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideMessages();
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;

  if (!isValidEmailFormat(email)) {
    showError('Please enter a valid email address (e.g. name@example.com).');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = isRegisterMode ? 'Creating...' : 'Signing in...';

  try {
    if (isRegisterMode) {
      const name = document.getElementById('name').value.trim();
      const role = document.querySelector('input[name="role"]:checked').value;
      const studentId = document.getElementById('studentId').value.trim();

      if (!name) throw new Error('Please enter your full name.');
      if (role === 'student' && !studentId) throw new Error('Please enter your student ID.');

      const cred = await auth.createUserWithEmailAndPassword(email, password);
      await db.collection('users').doc(cred.user.uid).set({
        name,
        email,
        role,
        studentId: role === 'student' ? studentId : null,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      // No verification step — account is usable immediately.
      await redirectByRole(cred.user.uid);
    } else {
      const cred = await auth.signInWithEmailAndPassword(email, password);
      await redirectByRole(cred.user.uid);
    }
  } catch (err) {
    showError(friendlyError(err));
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = isRegisterMode ? 'Create Account' : 'Sign In';
  }
});

forgotLink.addEventListener('click', async () => {
  const email = document.getElementById('email').value.trim();
  if (!email || !isValidEmailFormat(email)) {
    showError('Type your registered email in the box above first, then click "Forgot password?" again.');
    return;
  }
  try {
    await auth.sendPasswordResetEmail(email);
    showSuccess(`If ${email} has an account, a reset link was just sent — check your inbox (and spam folder). The link expires after a while and only works once.`);
  } catch (err) {
    // Firebase can reveal "user not found" here; keep the message generic
    // either way so we don't leak which emails are registered.
    if ((err.code || '').includes('user-not-found')) {
      showSuccess(`If ${email} has an account, a reset link was just sent — check your inbox (and spam folder).`);
    } else {
      showError(friendlyError(err));
    }
  }
});

async function redirectByRole(uid) {
  const doc = await db.collection('users').doc(uid).get();
  if (!doc.exists) { showError('Account data not found. Contact your instructor.'); return; }
  const role = doc.data().role;
  if (role === 'admin') window.location.href = 'admin.html';
  else if (role === 'lecturer') window.location.href = 'lecturer.html';
  else window.location.href = 'student.html';
}

function friendlyError(err) {
  const code = err.code || '';
  if (code.includes('email-already-in-use')) return 'That email is already registered — try signing in instead.';
  if (code.includes('weak-password')) return 'Password should be at least 6 characters.';
  if (code.includes('user-not-found') || code.includes('wrong-password') || code.includes('invalid-credential')) return 'Incorrect email or password.';
  if (code.includes('invalid-email')) return 'Please enter a valid email address.';
  if (code.includes('too-many-requests')) return 'Too many attempts — please wait a bit before trying again.';
  return err.message || 'Something went wrong. Please try again.';
}

// If already logged in, skip straight to the right dashboard.
auth.onAuthStateChanged((user) => {
  if (!user) return;
  redirectByRole(user.uid);
});
