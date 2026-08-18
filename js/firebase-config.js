// ============================================================
// FIREBASE CONFIG — already filled in with your project's real values
// ============================================================
const firebaseConfig = {
  apiKey: "AIzaSyBV8ro7QyVIL_RdOpXeWy2CinJmmg_PE2g",
  authDomain: "qr-code-attendance---grp-4.firebaseapp.com",
  projectId: "qr-code-attendance---grp-4",
  storageBucket: "qr-code-attendance---grp-4.firebasestorage.app",
  messagingSenderId: "997144023899",
  appId: "1:997144023899:web:000ceab085680951ee807e"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
