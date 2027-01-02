import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, set, get, update, onValue } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, 
  updatePassword, EmailAuthProvider, reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { t as i18nT, i18nReady } from "./i18n-core.js";

function tr(key, fallback, options) {
  try {
    const val = i18nT(key, options);
    if (val && val !== key) return val;
  } catch (_) {}
  return fallback;
}

export const firebaseConfig = {
  apiKey: "AIzaSyB1VhQwGotEI8BHt8wp8FvtPpUY5FsI0qA",
  authDomain: "kumondb-f4377.firebaseapp.com",
  databaseURL: "https://kumondb-f4377-default-rtdb.firebaseio.com",
  projectId: "kumondb-f4377",
  storageBucket: "kumondb-f4377.firebasestorage.app",
  messagingSenderId: "838725994916",
  appId: "1:838725994916:web:87326ba7bec87a0e6b5931",
  measurementId: "G-EY7L54FTS1"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export const auth = getAuth(app);

// ==========================================
// 🚫 CENTER TOOL DISABLE GUARD (ALL TOOL PAGES)
// Blocks access even via direct address-bar navigation
// ==========================================
export const DISABLED_TOOLS_DB_PATH = 'siteConfig/disabledTools';
export const DISABLED_TOOLS_CACHE_KEY = 'kumonDisabledToolsCache';

export const CENTER_TOOL_PAGES = {
  'employees.html': 'employees',
  'teacher-profiles.html': 'teacher-profiles',
  'todo.html': 'todo',
  'calendar.html': 'calendar',
  'center-management.html': 'center-management',
  'all-center-students.html': 'all-center-students',
  'employee-activity-log.html': 'activity-log',
  'qr-generator.html': 'qr-generator',
  'timecard.html': 'timecard',
  'employee-schedule.html': 'schedule',
  'leave.html': 'leave',
  'announcements.html': 'announcements',
  'payslip.html': 'payslip',
  'ashr.html': 'ashr',
  'ashr-present.html': 'ashr-present',
  'ashr-display.html': 'ashr-present',
  'eventschedule.html': 'event-schedule',
  'booth-games.html': 'booth-games'
};

export function isToolEntryDisabled(entry) {
  return entry === true || entry?.disabled === true;
}

export function readDisabledToolsCache() {
  try {
    const raw = localStorage.getItem(DISABLED_TOOLS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeDisabledToolsCache(map) {
  try {
    const clean = {};
    if (map && typeof map === 'object') {
      Object.entries(map).forEach(([k, v]) => {
        if (isToolEntryDisabled(v)) clean[k] = true;
      });
    }
    localStorage.setItem(DISABLED_TOOLS_CACHE_KEY, JSON.stringify(clean));
    try { window.dispatchEvent(new CustomEvent('kumon-disabled-tools-change', { detail: clean })); } catch {}
  } catch { /* non-fatal */ }
}

function getCurrentGuardedToolId() {
  const file = (window.location.pathname.split('/').pop() || '').toLowerCase();
  return CENTER_TOOL_PAGES[file] || null;
}

const CURRENT_GUARDED_TOOL_ID = getCurrentGuardedToolId();
let toolGuardUnsub = null;
let toolGuardVerifyTimer = null;

function ensureToolGuardStyles() {
  if (document.getElementById('kumonToolGuardStyle')) return;
  const style = document.createElement('style');
  style.id = 'kumonToolGuardStyle';
  style.textContent = `
    html.kumon-tool-verifying,
    html.kumon-tool-verifying * {
      transition: none !important;
    }
    html.kumon-tool-verifying body > *:not(#kumonToolDisabledOverlay):not(#kumonToolVerifyOverlay):not(#page-loader):not(.page-loader):not(.payslip-loader) {
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
    }
    #kumonToolVerifyOverlay {
      position: fixed;
      inset: 0;
      z-index: 2147483646;
      background: #f0f8ff;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    html[data-theme="dark"] #kumonToolVerifyOverlay {
      background: #0b1220;
    }
    #kumonToolVerifyOverlay .kumon-verify-spinner {
      width: 38px;
      height: 38px;
      border-radius: 50%;
      border: 3.5px solid rgba(70, 130, 180, 0.22);
      border-top-color: #4682B4;
      animation: kumonVerifySpin 0.75s linear infinite;
    }
    html[data-theme="dark"] #kumonToolVerifyOverlay .kumon-verify-spinner {
      border-color: rgba(125, 211, 252, 0.2);
      border-top-color: #56c2f0;
    }
    @keyframes kumonVerifySpin {
      to { transform: rotate(360deg); }
    }
    html.kumon-tool-locked,
    html.kumon-tool-locked body {
      overflow: hidden !important;
      height: 100% !important;
    }
    html.kumon-tool-locked body > *:not(#kumonToolDisabledOverlay) {
      display: none !important;
    }
    #kumonToolDisabledOverlay {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      background: linear-gradient(160deg, #f0f8ff 0%, #e0f2fe 100%);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
    }
    html[data-theme="dark"] #kumonToolDisabledOverlay {
      background: radial-gradient(circle at top, #172844 0%, #0b1220 72%);
    }
    .kumon-tool-disabled-card {
      background: #fff;
      max-width: 440px;
      width: 100%;
      border-radius: 18px;
      padding: 2.25rem 2rem 2rem;
      box-shadow: 0 20px 50px rgba(29, 53, 87, 0.16);
      border: 1px solid #fecaca;
      border-top: 5px solid #ef4444;
      text-align: center;
    }
    html[data-theme="dark"] .kumon-tool-disabled-card {
      background: #131e32;
      border-color: rgba(239, 68, 68, 0.35);
      border-top-color: #ef4444;
      box-shadow: 0 20px 50px rgba(2, 6, 23, 0.65);
    }
    .kumon-tool-disabled-icon {
      width: 68px;
      height: 68px;
      margin: 0 auto 1.15rem;
      border-radius: 18px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    html[data-theme="dark"] .kumon-tool-disabled-icon {
      background: rgba(239, 68, 68, 0.18);
      border-color: rgba(239, 68, 68, 0.38);
    }
    .kumon-tool-disabled-icon img {
      width: 42px;
      height: 42px;
      object-fit: contain;
    }
    .kumon-tool-disabled-card h2 {
      font-size: 1.35rem;
      font-weight: 800;
      color: #1e2a78;
      margin: 0 0 0.65rem;
    }
    html[data-theme="dark"] .kumon-tool-disabled-card h2 {
      color: #f1f5f9;
    }
    .kumon-tool-disabled-card p {
      font-size: 0.95rem;
      line-height: 1.55;
      color: #475569;
      margin: 0 0 1.65rem;
    }
    html[data-theme="dark"] .kumon-tool-disabled-card p {
      color: #94a3b8;
    }
    .kumon-tool-disabled-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.45rem;
      background: #4682B4;
      color: #fff;
      text-decoration: none;
      font-weight: 700;
      font-size: 0.95rem;
      padding: 0.72rem 1.45rem;
      border-radius: 10px;
      border: none;
      cursor: pointer;
      transition: background 0.18s ease, transform 0.15s ease;
    }
    .kumon-tool-disabled-btn:hover {
      background: #1e2a78;
      transform: translateY(-1px);
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

function mountVerifyOverlayIfNeeded() {
  if (!document.documentElement.classList.contains('kumon-tool-verifying')) return;
  const attach = () => {
    if (!document.documentElement.classList.contains('kumon-tool-verifying')) return;
    if (document.getElementById('kumonToolVerifyOverlay')) return;
    // Skip if page already has its own visible fullscreen loader
    const existingLoader = document.querySelector('#page-loader:not(.hidden), .page-loader:not(.hidden), .payslip-loader:not(.hidden)');
    if (existingLoader) return;
    const ov = document.createElement('div');
    ov.id = 'kumonToolVerifyOverlay';
    ov.setAttribute('aria-hidden', 'true');
    ov.innerHTML = '<div class="kumon-verify-spinner"></div>';
    document.body.appendChild(ov);
  };
  if (document.body) attach();
  else document.addEventListener('DOMContentLoaded', attach, { once: true });
}

function removeVerifyOverlay() {
  document.getElementById('kumonToolVerifyOverlay')?.remove();
  document.getElementById('kumonPreVerifyStyle')?.remove();
}

function getToolDisabledCopy() {
  const isZh = String(localStorage.getItem('kumonLanguage') || document.documentElement.lang || '')
    .toLowerCase()
    .startsWith('zh');
  return {
    title: tr('common.toolDisabled.title', isZh ? '此功能目前已停用' : 'Tool Currently Disabled'),
    body: tr(
      'common.toolDisabled.body',
      isZh
        ? '此工具已被系統管理員停用，目前無法存取。'
        : 'This tool has been disabled by the Master Admin and cannot be accessed right now.'
    ),
    backBtn: tr('common.toolDisabled.backBtn', isZh ? '← 返回中心頁面' : '← Back to Centers')
  };
}

function lockDisabledToolPage() {
  ensureToolGuardStyles();
  removeVerifyOverlay();
  document.documentElement.classList.remove('kumon-tool-verifying');
  document.documentElement.classList.add('kumon-tool-locked');
  clearTimeout(toolGuardVerifyTimer);

  const mountOverlay = () => {
    const copy = getToolDisabledCopy();
    let overlay = document.getElementById('kumonToolDisabledOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'kumonToolDisabledOverlay';
      overlay.setAttribute('role', 'alertdialog');
      overlay.setAttribute('aria-modal', 'true');
      document.body.appendChild(overlay);
    }
    overlay.innerHTML = `
      <div class="kumon-tool-disabled-card">
        <div class="kumon-tool-disabled-icon">
          <img src="icons/no-access.svg" alt="" aria-hidden="true">
        </div>
        <h2>${copy.title}</h2>
        <p>${copy.body}</p>
        <a href="centers.html" class="kumon-tool-disabled-btn">${copy.backBtn}</a>
      </div>
    `;
    const loader = document.getElementById('page-loader');
    if (loader) loader.classList.add('hidden');
    Array.from(document.body.children).forEach((el) => {
      if (el.id !== 'kumonToolDisabledOverlay') el.remove();
    });
  };

  if (document.body) mountOverlay();
  else document.addEventListener('DOMContentLoaded', mountOverlay, { once: true });
}

function unlockGuardedToolPage() {
  clearTimeout(toolGuardVerifyTimer);
  removeVerifyOverlay();
  const wasLocked = document.documentElement.classList.contains('kumon-tool-locked');
  document.documentElement.classList.remove('kumon-tool-verifying', 'kumon-tool-locked');
  document.getElementById('kumonToolDisabledOverlay')?.remove();
  if (wasLocked) {
    window.location.reload();
  }
}

function updateCachedSingleTool(toolId, disabled) {
  const cache = readDisabledToolsCache();
  if (disabled) cache[toolId] = true;
  else delete cache[toolId];
  writeDisabledToolsCache(cache);
}

function startToolGuardSubscription() {
  if (!CURRENT_GUARDED_TOOL_ID || toolGuardUnsub) return;
  toolGuardUnsub = onValue(
    ref(db, `${DISABLED_TOOLS_DB_PATH}/${CURRENT_GUARDED_TOOL_ID}`),
    (snap) => {
      const disabled = isToolEntryDisabled(snap.val());
      updateCachedSingleTool(CURRENT_GUARDED_TOOL_ID, disabled);
      if (disabled) {
        lockDisabledToolPage();
      } else {
        unlockGuardedToolPage();
      }
    },
    (err) => {
      console.warn('Disabled-tool guard check failed:', err);
      const cached = readDisabledToolsCache();
      if (cached[CURRENT_GUARDED_TOOL_ID]) {
        lockDisabledToolPage();
      } else {
        removeVerifyOverlay();
        document.documentElement.classList.remove('kumon-tool-verifying');
      }
    }
  );
}

if (CURRENT_GUARDED_TOOL_ID) {
  ensureToolGuardStyles();
  const cached = readDisabledToolsCache();
  if (cached[CURRENT_GUARDED_TOOL_ID]) {
    lockDisabledToolPage();
  } else {
    document.documentElement.classList.add('kumon-tool-verifying');
    mountVerifyOverlayIfNeeded();
    // Safety fallback so a slow network never hangs an enabled tool permanently
    toolGuardVerifyTimer = setTimeout(() => {
      if (!document.documentElement.classList.contains('kumon-tool-locked')) {
        removeVerifyOverlay();
        document.documentElement.classList.remove('kumon-tool-verifying');
      }
    }, 4500);
  }
}

const provider = new GoogleAuthProvider();
const AUTO_LOGOUT_TIMEOUT = 480 * 60 * 1000; 
let logoutTimer;
let isAutoLogoutInitialized = false;
let pendingUser = null;
let isLoginMode = true;

function resetLogoutTimer() {
  clearTimeout(logoutTimer);
  logoutTimer = setTimeout(() => { performAutoLogout(); }, AUTO_LOGOUT_TIMEOUT);
}

function navigateTop(url) {
  try {
    if (window.self !== window.top && window.top.location.origin === window.location.origin) {
      window.top.location.href = url;
      return;
    }
  } catch (_) {}
  window.location.href = url;
}

function performAutoLogout() {
  try { window.dispatchEvent(new CustomEvent('kumon-before-logout')); } catch (_) {}
  sessionStorage.removeItem('kumonUser');
  try { sessionStorage.removeItem('kumonPendingProfileEditsCount'); } catch (_) {}
  signOut(auth).catch(err => console.log('Sign out error:', err));
  navigateTop('index.html?reason=inactive');
}

function initAutoLogout() {
  // When embedded inside the keep-alive mobile tab shell, the parent host owns the master idle timer
  try {
    if (window.self !== window.top && window.parent.location.origin === window.location.origin) return;
  } catch (_) {}
  if (isAutoLogoutInitialized) return;
  const user = auth.currentUser;
  const stored = sessionStorage.getItem('kumonUser');
  if (!user && !stored) return;
  isAutoLogoutInitialized = true;
  const activityEvents = ['mousedown', 'keypress', 'scroll', 'touchstart', 'click'];
  activityEvents.forEach(event => {
    document.addEventListener(event, resetLogoutTimer, { passive: true, capture: true });
  });
  resetLogoutTimer();
}

// 🆕 GLOBAL FORCE PASSWORD CHANGE MODAL
function showForcePasswordChangeModal(user) {
  if (document.getElementById('forceChangePwModal')) return;
  const modal = document.createElement('div');
  modal.id = 'forceChangePwModal';
  modal.className = 'modal';
  modal.style.zIndex = '9999';
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 400px; text-align: left;">
      <h3 style="text-align: center; color: #dc3545; margin-bottom: 1rem;">${tr('common.forcePw.title', '🔒 Security Requirement')}</h3>
      <p style="margin-bottom: 1rem; color: #666;">${tr('common.forcePw.body', 'For your security, you must change your temporary password before accessing the system.')}</p>
      <div style="margin-bottom: 1rem;">
        <label style="font-size: 0.9rem; font-weight: 600; display: block; margin-bottom: 0.3rem;">${tr('common.forcePw.currentLabel', 'Current / Temporary Password')}</label>
        <input type="password" id="currentPwInput" autocomplete="current-password" placeholder="${tr('common.forcePw.currentPlaceholder', 'Enter current password')}" style="width: 100%; padding: 0.75rem; border: 1px solid #ddd; border-radius: 6px;">
      </div>
      <div style="margin-bottom: 1rem;">
        <label style="font-size: 0.9rem; font-weight: 600; display: block; margin-bottom: 0.3rem;">${tr('common.forcePw.newLabel', 'New Password')}</label>
        <input type="password" id="newPwInput" autocomplete="new-password" placeholder="${tr('common.forcePw.newPlaceholder', 'Min 6 characters')}" style="width: 100%; padding: 0.75rem; border: 1px solid #ddd; border-radius: 6px;">
      </div>
      <div style="margin-bottom: 1.5rem;">
        <label style="font-size: 0.9rem; font-weight: 600; display: block; margin-bottom: 0.3rem;">${tr('common.forcePw.confirmLabel', 'Confirm New Password')}</label>
        <input type="password" id="confirmPwInput" autocomplete="new-password" placeholder="${tr('common.forcePw.confirmPlaceholder', 'Re-enter password')}" style="width: 100%; padding: 0.75rem; border: 1px solid #ddd; border-radius: 6px;">
      </div>
      <p id="forcePwError" style="color: #dc3545; font-size: 0.85rem; min-height: 1.2em; margin-bottom: 0.5rem;"></p>
      <button id="submitForcePwBtn" class="primary" style="width: 100%; padding: 0.75rem; font-weight: 600;">${tr('common.forcePw.updateBtn', 'Update Password')}</button>
    </div>
  `;
  document.body.appendChild(modal);

  document.getElementById('submitForcePwBtn').addEventListener('click', async () => {
    const currentPw = document.getElementById('currentPwInput').value;
    const newPw = document.getElementById('newPwInput').value;
    const confirmPw = document.getElementById('confirmPwInput').value;
    const errEl = document.getElementById('forcePwError');
    errEl.textContent = '';

    if (newPw.length < 6) return errEl.textContent = tr('common.forcePw.errShort', 'Password must be at least 6 characters.');
    if (newPw !== confirmPw) return errEl.textContent = tr('common.forcePw.errMismatch', 'Passwords do not match.');

    try {
      document.getElementById('submitForcePwBtn').disabled = true;
      document.getElementById('submitForcePwBtn').textContent = tr('common.forcePw.updating', 'Updating...');

      if (currentPw) {
        const credential = EmailAuthProvider.credential(user.email, currentPw);
        await reauthenticateWithCredential(user, credential);
      }

      await updatePassword(user, newPw);
      await update(ref(db, `users/${user.uid}`), { mustChangePassword: false });

      modal.remove();
      window.location.reload();
    } catch (error) {
      if (error?.code === 'auth/requires-recent-login') {
        errEl.textContent = tr('common.forcePw.errCurrentRequired', 'Please enter your current / temporary password to confirm this change.');
      } else if (error?.code === 'auth/wrong-password' || error?.code === 'auth/invalid-credential') {
        errEl.textContent = tr('common.forcePw.errWrongCurrent', 'Current password is incorrect.');
      } else {
        errEl.textContent = tr('common.forcePw.errFailed', 'Failed to update password. Please contact admin.');
      }
      document.getElementById('submitForcePwBtn').disabled = false;
      document.getElementById('submitForcePwBtn').textContent = tr('common.forcePw.updateBtn', 'Update Password');
    }
  });
}

window.addEventListener('DOMContentLoaded', () => {
  const isLoginPage = document.getElementById('emailAuthForm') || document.getElementById('googleSignInBtn');
  const loader = document.getElementById('page-loader');
  if (loader && isLoginPage) {
    setTimeout(() => loader.classList.add('hidden'), 300);
  }

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('reason') === 'inactive') {
    i18nReady.catch(() => {}).then(() => {
      showAuthToast(
        tr('login.errInactive', 'You have been logged out due to inactivity.'),
        {
          type: 'warning',
          title: tr('login.toastSessionExpiredTitle', 'Session Expired'),
          duration: 6500
        }
      );
    });
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  const profNatSelect = document.getElementById('profNationality');
  const profNatOther = document.getElementById('profNationalityOther');
  profNatSelect?.addEventListener('change', e => {
    profNatOther.classList.toggle('visible', e.target.value === 'Others');
    if (e.target.value !== 'Others') profNatOther.value = '';
  });

  const googleBtn = document.getElementById('googleSignInBtn');
  const emailForm = document.getElementById('emailAuthForm');
  const submitBtn = document.getElementById('submitBtn');
  const toggleBtn = document.getElementById('authToggleBtn');
  const emailInput = document.getElementById('email');
  const passInput = document.getElementById('password');
  const profileForm = document.getElementById('profileForm');
  const cancelProfileBtn = document.getElementById('cancelProfileBtn');

  // 🆕 FORGOT PASSWORD LOGIC
  const forgotPwLink = document.getElementById('forgotPasswordLink');
  const forgotPwForm = document.getElementById('forgotPasswordForm');
  const forgotPwEmail = document.getElementById('forgotPwEmail');
  const backToLoginBtn = document.getElementById('backToLoginBtn');
  const submitForgotPwBtn = document.getElementById('submitForgotPwBtn');

  forgotPwLink?.addEventListener('click', (e) => {
    e.preventDefault();
    hideAuthToast();
    document.getElementById('authFormContainer').classList.add('hidden');
    forgotPwForm.classList.remove('hidden');
  });

  backToLoginBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    hideAuthToast();
    forgotPwForm.classList.add('hidden');
    document.getElementById('authFormContainer').classList.remove('hidden');
  });

  submitForgotPwBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (forgotPwForm && !forgotPwForm.reportValidity()) return;
    const email = forgotPwEmail.value.trim();
    if (!email) return;
    hideAuthToast();
    try {
      submitForgotPwBtn.disabled = true;
      submitForgotPwBtn.textContent = tr('login.sending', 'Sending...');
      await sendPasswordResetEmail(auth, email);
      showAuthToast(
        tr('login.resetSent', '✅ Password reset link sent to ' + email, { email }),
        {
          type: 'success',
          title: tr('login.toastResetSentTitle', 'Reset Link Sent'),
          duration: 6000
        }
      );
      forgotPwForm.classList.add('hidden');
      document.getElementById('authFormContainer').classList.remove('hidden');
      forgotPwEmail.value = '';
    } catch (err) {
      showError(
        tr('login.resetError', '❌ Error: ' + err.message, { message: err.message }),
        { title: tr('login.toastResetFailedTitle', 'Reset Failed') }
      );
    } finally {
      submitForgotPwBtn.disabled = false;
      submitForgotPwBtn.textContent = tr('login.sendResetLink', 'Send Reset Link');
    }
  });

  googleBtn?.addEventListener('click', async () => {
    hideAuthToast();
    try {
      setLoading(googleBtn, true, tr('login.connecting', 'Connecting...'));
      await signInWithPopup(auth, provider);
    } catch (error) {
      const code = error?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showAuthToast(
          tr('login.errGoogleCancelled', 'Google sign-in was cancelled.'),
          {
            type: 'warning',
            title: tr('login.toastWarningTitle', 'Notice'),
            duration: 4000
          }
        );
      } else {
        showError(error.message, {
          title: tr('login.toastSignInErrorTitle', 'Sign-in Failed')
        });
      }
      setLoading(googleBtn, false, tr('login.continueGoogle', 'Continue with Google'), true);
    }
  });

  emailForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAuthToast(true);
    const email = emailInput.value.trim();
    const password = passInput.value;
    try {
      setLoading(submitBtn, true, isLoginMode ? tr('login.signingIn', 'Signing in...') : tr('login.creatingAccount', 'Creating account...'));
      if (isLoginMode) {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        pendingUser = userCredential.user;
        document.getElementById('authFormContainer').classList.add('hidden');
        document.getElementById('profileFormContainer').classList.remove('hidden');
        const pageLoader = document.getElementById('page-loader');
        if (pageLoader) pageLoader.classList.add('hidden');
        setLoading(submitBtn, false, tr('login.signUp', 'Sign Up'), true);
        return; 
      }
    } catch (error) {
      const code = error?.code || '';
      let msg = error?.message || '';
      if (
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password' ||
        code === 'auth/invalid-credential' ||
        code === 'auth/invalid-login-credentials' ||
        msg.includes('auth/user-not-found') ||
        msg.includes('auth/wrong-password') ||
        msg.includes('auth/invalid-credential')
      ) {
        msg = tr('login.errInvalidCreds', 'Invalid email or password.');
      } else if (code === 'auth/email-already-in-use' || msg.includes('auth/email-already-in-use')) {
        msg = tr('login.errEmailInUse', 'Email already registered.');
      } else if (code === 'auth/invalid-email' || msg.includes('auth/invalid-email')) {
        msg = tr('login.errInvalidEmail', 'Please enter a valid email.');
      } else if (code === 'auth/weak-password' || msg.includes('auth/weak-password')) {
        msg = tr('login.errWeakPassword', 'Password must be at least 6 characters.');
      } else if (code === 'auth/too-many-requests' || msg.includes('auth/too-many-requests')) {
        msg = tr('login.errTooManyRequests', 'Too many failed attempts. Please wait a moment and try again.');
      }
      showError(msg, {
        title: isLoginMode
          ? tr('login.toastSignInErrorTitle', 'Sign-in Failed')
          : tr('login.toastSignUpErrorTitle', 'Sign-up Failed')
      });
      setLoading(submitBtn, false, isLoginMode ? tr('login.signIn', 'Sign In') : tr('login.signUp', 'Sign Up'), true); 
    }
  });

  profileForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pendingUser) return;
    hideAuthToast();
    const submitProfileBtn = document.getElementById('submitProfileBtn');
    setLoading(submitProfileBtn, true, tr('login.submitting', 'Submitting...'));
    const nationality = profNatSelect.value === 'Others' ? profNatOther.value.trim() : profNatSelect.value;
    
    // 🆕 Read checked positions from the new checkbox group
    const positions = [];
    document.querySelectorAll('#profPositionsGroup input:checked').forEach(cb => positions.push(cb.value));
    if (positions.length === 0) {
      showAuthToast(
        tr('login.errSelectPosition', 'Please select at least one position.'),
        {
          type: 'warning',
          title: tr('login.toastIncompleteProfileTitle', 'Incomplete Profile')
        }
      );
      setLoading(submitProfileBtn, false, tr('login.submitProfile', 'Submit for Verification'), true);
      return;
    }

    const userData = {
      email: pendingUser.email,
      englishName: document.getElementById('profEnglishName').value.trim(),
      chineseName: document.getElementById('profChineseName').value.trim(),
      nationality: nationality,
      positions: positions,       // 🆕 Save as array
      position: positions[0],     // 🔄 Keep first one as string for backward compatibility
      employmentDate: document.getElementById('profEmploymentDate').value,
      terms: document.getElementById('profTerms').value,
      isVerified: false, 
      mustChangePassword: true, 
      createdAt: new Date().toISOString()
    };
    try {
      await set(ref(db, `users/${pendingUser.uid}`), userData);
      await signOut(auth);
      pendingUser = null;
      showAuthToast(
        tr('login.accountCreated', 'Account created successfully! Please wait for admin verification.'),
        {
          type: 'success',
          title: tr('login.toastAccountCreatedTitle', 'Account Created'),
          duration: 7000
        }
      );
      document.getElementById('profileFormContainer').classList.add('hidden');
      document.getElementById('authFormContainer').classList.remove('hidden');
      profileForm.reset();
      setLoading(submitProfileBtn, false, tr('login.submitProfile', 'Submit for Verification'), true);
    } catch (error) {
      showError(tr('login.errSaveProfile', 'Failed to save profile: ' + error.message, { message: error.message }), {
        title: tr('login.toastErrorTitle', 'Error')
      });
      setLoading(submitProfileBtn, false, tr('login.submitProfile', 'Submit for Verification'), true);
    }
  });

  cancelProfileBtn?.addEventListener('click', async () => {
    if (pendingUser) {
      await signOut(auth);
      pendingUser = null;
    }
    document.getElementById('profileFormContainer').classList.add('hidden');
    document.getElementById('authFormContainer').classList.remove('hidden');
    profileForm?.reset();
    hideAuthToast();
  });

  toggleBtn?.addEventListener('click', () => {
    isLoginMode = !isLoginMode;
    submitBtn.textContent = isLoginMode ? tr('login.signIn', 'Sign In') : tr('login.signUp', 'Sign Up');
    toggleBtn.textContent = isLoginMode ? tr('login.toggleToSignUp', "Don't have an account? Sign Up") : tr('login.toggleToSignIn', "Already have an account? Sign In");
    hideAuthToast();
    emailForm?.reset();
  });
});

onAuthStateChanged(auth, async (user) => {
const pageLoader = document.getElementById('page-loader');
if (user && user.isAnonymous) {
  // 🛡 Self-heal: a parent (anonymous) session ended up in the staff app.
  // Sign it out and return to login instead of throwing permission errors.
  sessionStorage.removeItem('kumonUser');
  await signOut(auth);
  if (pageLoader) pageLoader.classList.add('hidden');
  window.location.href = 'index.html';
  return;
}
if (user) {
    // Start disabled-tool verification immediately in parallel with user lookup
    if (CURRENT_GUARDED_TOOL_ID) {
      startToolGuardSubscription();
    }

    const userRef = ref(db, `users/${user.uid}`);
    let snapshot = await get(userRef);

    if (!snapshot.exists() && user.email?.toLowerCase() === 'kumonchamps@gmail.com') {
      const adminData = {
        email: user.email,
        englishName: user.displayName || 'Kumon Admin',
        chineseName: '',
        nationality: 'Other',
        positions: ['Master Admin'], // 🆕 Added array format
        position: 'Master Admin',    // 🔄 Kept string format for backward compatibility
        employmentDate: new Date().toISOString().split('T')[0],
        terms: 'Full-time',
        isVerified: true, 
        mustChangePassword: false,
        isDisabled: false,
        permissions: {
          centers: { 'kumon-taipa-mei-keng': true, 'kumon-taipa-pac-tat': true },
          dashboardCards: { studentManagement: true, timetable: true, monthlyReports: true, progressCharts: true, attendance: true, parentOrientation: true, dropBook: true },
          centerAdminCards: { userManagement: true, centerSettings: true, financialReports: true }
        },
        createdAt: new Date().toISOString()
      };
      await set(userRef, adminData);
      snapshot = await get(userRef); 
    }

    if (!snapshot.exists()) {
      pendingUser = user;
      document.getElementById('authFormContainer')?.classList.add('hidden');
      const profileContainer = document.getElementById('profileFormContainer');
      if (profileContainer) {
        profileContainer.classList.remove('hidden');
        document.getElementById('profEnglishName')?.focus();
      }
      if (pageLoader) pageLoader.classList.add('hidden');
      return; 
    }

    const userData = snapshot.val();

    if (userData.isDisabled === true) {
      await i18nReady.catch(() => {});
      showError(
        tr('login.errAccountDisabled', '❌ Your account has been disabled by the administrator. Please contact management.'),
        {
          title: tr('login.toastAccountDisabledTitle', 'Account Disabled'),
          duration: 7500
        }
      );
      await signOut(auth);
      if (pageLoader) pageLoader.classList.add('hidden');
      return;
    }

    if (!userData.isVerified) {
      await i18nReady.catch(() => {});
      showAuthToast(
        tr('login.errPendingVerification', 'Your account is pending admin verification. Please contact kumonchamps@gmail.com.'),
        {
          type: 'warning',
          title: tr('login.toastPendingVerificationTitle', 'Pending Verification'),
          duration: 7500
        }
      );
      await signOut(auth);
      if (pageLoader) pageLoader.classList.add('hidden');
      return;
    }

    // 🆕 CHECK FOR FORCED PASSWORD CHANGE
    if (userData.mustChangePassword === true) {
      await i18nReady.catch(() => {});
      if (pageLoader) pageLoader.classList.add('hidden');
      showForcePasswordChangeModal(user);
      return; 
    }

    if (CURRENT_GUARDED_TOOL_ID) {
      startToolGuardSubscription();
    }

    // 🆕 Resolve Preferred / Display Name (from Teacher Profiles nickname or synced displayName)
    let preferredNick = '';
    try {
      const nickSnap = await get(ref(db, `teacherProfiles/${user.uid}/nickname`));
      if (nickSnap.exists()) preferredNick = String(nickSnap.val() || '').trim();
    } catch (_) {}

    const resolvedDisplayName =
      preferredNick ||
      String(userData.displayName || '').trim() ||
      String(userData.name || '').trim() ||
      String(userData.englishName || '').trim() ||
      user.email.split('@')[0];

    if (preferredNick && String(userData.displayName || '').trim() !== preferredNick) {
      update(ref(db, `users/${user.uid}`), { displayName: preferredNick }).catch(() => {});
    }

    sessionStorage.setItem('kumonUser', JSON.stringify({
      uid: user.uid, 
      email: user.email, 
      name: resolvedDisplayName, 
      photo: user.photoURL,
      permissions: userData.permissions || {}
    }));
    syncStoredUserDisplayName(user.uid, resolvedDisplayName);

    await initializeCenters();
    initAutoLogout();

    const path = window.location.pathname;
    if (path.endsWith('/') || path.endsWith('index.html')) {
      window.location.href = 'centers.html';
    } else {
      if (pageLoader) pageLoader.classList.add('hidden');
    }
  } else {
    sessionStorage.removeItem('kumonUser');
    clearTimeout(logoutTimer);
    isAutoLogoutInitialized = false;
    pendingUser = null;
    if (toolGuardUnsub) {
      try { toolGuardUnsub(); } catch (_) {}
      toolGuardUnsub = null;
    }
    if (CURRENT_GUARDED_TOOL_ID) {
      navigateTop('index.html');
      return;
    }
    if (pageLoader) pageLoader.classList.add('hidden');
  }
});

const CENTER_META_BASIC_FIELDS = ['name', 'centerName', 'isDisabled'];
const CENTER_META_EXTENDED_FIELDS = [
  'id', 'name', 'centerName', 'nameZh', 'code', 'isDisabled',
  'address', 'addressZh', 'mapsUrl', 'lat', 'lng', 'phone', 'mobilePhone', 'hours', 'nfcUid', 'createdAt', 'updatedAt'
];
const _inFlightCentersMeta = new Map();

async function getAuthIdTokenSafe() {
  try {
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch (_) { /* fall through */ }
  return '';
}

export async function getCenterIdsShallow() {
  const token = await getAuthIdTokenSafe();
  const baseUrl = String(firebaseConfig.databaseURL || '').replace(/\/+$/, '');
  const url = `${baseUrl}/centers.json?shallow=true${token ? `&auth=${encodeURIComponent(token)}` : ''}`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data === null || typeof data !== 'object') return [];
    return Object.keys(data);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function getCenterName(centerId) {
  if (!centerId) return '';
  const [nameSnap, altSnap] = await Promise.all([
    get(ref(db, `centers/${centerId}/name`)),
    get(ref(db, `centers/${centerId}/centerName`))
  ]);
  const name = nameSnap.val();
  if (name) return String(name);
  const alt = altSnap.val();
  return alt ? String(alt) : '';
}

export async function getCentersMeta({ extended = false, fields = null } = {}) {
  const fieldList = Array.isArray(fields) && fields.length
    ? [...new Set(fields)]
    : (extended ? CENTER_META_EXTENDED_FIELDS : CENTER_META_BASIC_FIELDS);
  const key = fieldList.slice().sort().join(',');

  // Coalesce concurrent in-flight requests only (always returns live server data).
  if (_inFlightCentersMeta.has(key)) {
    return _inFlightCentersMeta.get(key);
  }

  const task = (async () => {
    try {
      const ids = await getCenterIdsShallow();
      if (!ids.length) return {};
      const entries = await Promise.all(ids.map(async (id) => {
        const snaps = await Promise.all(
          fieldList.map((field) => get(ref(db, `centers/${id}/${field}`)).catch(() => null))
        );
        const meta = {};
        fieldList.forEach((field, idx) => {
          const val = snaps[idx]?.val();
          if (val !== null && val !== undefined) meta[field] = val;
        });
        return [id, meta];
      }));
      return Object.fromEntries(entries);
    } catch (err) {
      console.warn('Lightweight centers metadata read failed, falling back to full read:', err);
      const snap = await get(ref(db, 'centers'));
      const raw = snap.exists() ? (snap.val() || {}) : {};
      const result = {};
      for (const [id, data] of Object.entries(raw)) {
        if (!data || typeof data !== 'object') continue;
        const meta = {};
        fieldList.forEach((field) => {
          if (data[field] !== null && data[field] !== undefined) meta[field] = data[field];
        });
        result[id] = meta;
      }
      return result;
    }
  })().finally(() => {
    _inFlightCentersMeta.delete(key);
  });

  _inFlightCentersMeta.set(key, task);
  return task;
}

async function initializeCenters() {
  try {
    if (sessionStorage.getItem('kumonCentersInitialized') === '1') return;
  } catch (_) { /* ignore storage errors */ }

  try {
    // Lightweight single-leaf probe avoids downloading all centers/students/attendance on every page load.
    const probe = await get(ref(db, 'centers/kumon-taipa-mei-keng/name'));
    if (probe.exists()) {
      try { sessionStorage.setItem('kumonCentersInitialized', '1'); } catch (_) {}
      return;
    }
    const ids = await getCenterIdsShallow();
    if (ids.length > 0) {
      try { sessionStorage.setItem('kumonCentersInitialized', '1'); } catch (_) {}
      return;
    }
    await set(ref(db, 'centers'), {
      'kumon-taipa-mei-keng': { id: 'kumon-taipa-mei-keng', name: 'Kumon Taipa Mei Keng', createdAt: new Date().toISOString() },
      'kumon-taipa-pac-tat': { id: 'kumon-taipa-pac-tat', name: 'Kumon Taipa Pac Tat', createdAt: new Date().toISOString() }
    });
    try { sessionStorage.setItem('kumonCentersInitialized', '1'); } catch (_) {}
  } catch (err) {
    console.warn('initializeCenters check skipped:', err);
  }
}

export function getPreferredDisplayName(record, fallback = '') {
  if (!record || typeof record !== 'object') return fallback;
  const candidates = [
    record.displayName,
    record.preferredDisplayName,
    record.nickname,
    record.name,
    record.englishName,
    record.chineseName
  ];
  for (const val of candidates) {
    const trimmed = String(val || '').trim();
    if (trimmed) return trimmed;
  }
  return fallback;
}

export function getEmployeeDisplayName(emp, profile = null, fallback = '') {
  const nick = String(profile?.nickname || '').trim();
  if (nick) return nick;
  const disp = String(emp?.displayName || emp?.preferredDisplayName || '').trim();
  if (disp) return disp;
  const base = String(emp?.englishName || emp?.name || emp?.chineseName || '').trim();
  return base || fallback;
}

export function syncStoredUserDisplayName(uid, displayName) {
  const clean = String(displayName || '').trim();
  if (!clean) return;
  try {
    const raw = sessionStorage.getItem('kumonUser');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && (!uid || parsed.uid === uid) && parsed.name !== clean) {
        parsed.name = clean;
        sessionStorage.setItem('kumonUser', JSON.stringify(parsed));
      }
    }
  } catch (_) {}
  if (uid) {
    try {
      const idKey = `kumonIdentity:${uid}`;
      const rawId = localStorage.getItem(idKey);
      if (rawId) {
        const parsedId = JSON.parse(rawId);
        if (parsedId && parsedId.name !== clean) {
          parsedId.name = clean;
          localStorage.setItem(idKey, JSON.stringify(parsedId));
        }
      }
    } catch (_) {}
    try {
      const cKey = `kumonCentersCache:${uid}`;
      const rawC = sessionStorage.getItem(cKey);
      if (rawC) {
        const parsedC = JSON.parse(rawC);
        if (parsedC && parsedC.name !== clean) {
          parsedC.name = clean;
          sessionStorage.setItem(cKey, JSON.stringify(parsedC));
        }
      }
    } catch (_) {}
  }
  try {
    window.dispatchEvent(new CustomEvent('kumonUserNameUpdated', { detail: { uid, name: clean } }));
  } catch (_) {}
}

export async function logout() {
  clearTimeout(logoutTimer);
  isAutoLogoutInitialized = false;
  try { window.dispatchEvent(new CustomEvent('kumon-before-logout')); } catch (_) {}
  await signOut(auth);
  sessionStorage.removeItem('kumonUser');
  try { sessionStorage.removeItem('kumonPendingProfileEditsCount'); } catch (_) {}
  navigateTop('index.html');
}

export function requireAuth() {
  const user = auth.currentUser;
  const stored = sessionStorage.getItem('kumonUser');
  if (!user && !stored) {
    navigateTop('index.html');
    return false;
  }
  return true;
}

function setLoading(btn, isLoading, text, forceHideLoader = false) {
  btn.disabled = isLoading;
  btn.style.opacity = isLoading ? '0.7' : '1';
  if (!btn.querySelector('svg')) {
    btn.textContent = text;
  }
  const pageLoader = document.getElementById('page-loader');
  if (pageLoader) {
    if (isLoading) {
      pageLoader.classList.remove('hidden');
    } else if (forceHideLoader) {
      pageLoader.classList.add('hidden');
    }
  }
}

let activeAuthToast = null;

function getAuthToastContainer() {
  let container = document.getElementById('authToastContainer');
  if (!container && document.body) {
    container = document.createElement('div');
    container.id = 'authToastContainer';
    container.className = 'auth-toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'true');
    document.body.appendChild(container);
  }
  return container;
}

function getAuthToastIconSvg(type) {
  if (type === 'success') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
  }
  if (type === 'warning') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
  }
  if (type === 'info') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
}

function hideAuthToast(immediate = false) {
  if (!activeAuthToast) return;
  const current = activeAuthToast;
  activeAuthToast = null;
  current.dismiss(immediate);
}

function showAuthToast(msg, options = {}) {
  const cleanMsg = String(msg ?? '').replace(/^\s*(?:❌|✅|⚠️|ℹ️)\s*/u, '').trim();
  if (!cleanMsg) {
    hideAuthToast();
    return;
  }

  const container = getAuthToastContainer();
  if (!container) return;

  hideAuthToast(true);

  const type = ['error', 'success', 'warning', 'info'].includes(options.type) ? options.type : 'error';
  const duration = Number(options.duration) > 0 ? Number(options.duration) : 5500;
  const defaultTitle =
    type === 'success'
      ? tr('login.toastSuccessTitle', 'Success')
      : type === 'warning' || type === 'info'
        ? tr('login.toastWarningTitle', 'Notice')
        : tr('login.toastErrorTitle', 'Error');
  const title = options.title || defaultTitle;

  const toast = document.createElement('div');
  toast.className = `auth-toast auth-toast--${type}`;
  toast.setAttribute('role', type === 'error' || type === 'warning' ? 'alert' : 'status');
  toast.style.setProperty('--toast-duration', `${duration}ms`);

  const iconEl = document.createElement('div');
  iconEl.className = 'auth-toast-icon';
  iconEl.innerHTML = getAuthToastIconSvg(type);

  const contentEl = document.createElement('div');
  contentEl.className = 'auth-toast-content';

  const titleEl = document.createElement('div');
  titleEl.className = 'auth-toast-title';
  titleEl.textContent = title;

  const msgEl = document.createElement('p');
  msgEl.className = 'auth-toast-message';
  msgEl.textContent = cleanMsg;

  contentEl.appendChild(titleEl);
  contentEl.appendChild(msgEl);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'auth-toast-close';
  closeBtn.setAttribute('aria-label', tr('common.close', 'Close'));
  closeBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  const progressTrack = document.createElement('div');
  progressTrack.className = 'auth-toast-progress';
  const progressBar = document.createElement('div');
  progressBar.className = 'auth-toast-progress-bar';
  progressTrack.appendChild(progressBar);

  toast.appendChild(iconEl);
  toast.appendChild(contentEl);
  toast.appendChild(closeBtn);
  toast.appendChild(progressTrack);
  container.appendChild(toast);

  let timerId = null;
  let removeTimerId = null;
  let remaining = duration;
  let startedAt = Date.now();
  let isHovered = false;
  let isFocused = false;
  let closed = false;

  const onKeyDown = (e) => {
    if (e.key === 'Escape') dismiss(false);
  };

  function cleanup() {
    clearTimeout(timerId);
    clearTimeout(removeTimerId);
    document.removeEventListener('keydown', onKeyDown);
  }

  function dismiss(immediate = false) {
    if (closed) return;
    closed = true;
    cleanup();
    if (activeAuthToast && activeAuthToast.el === toast) {
      activeAuthToast = null;
    }
    if (immediate) {
      toast.remove();
      return;
    }
    toast.classList.add('auth-toast--closing');
    removeTimerId = setTimeout(() => toast.remove(), 220);
  }

  function pauseTimer() {
    if (closed || !timerId) return;
    clearTimeout(timerId);
    timerId = null;
    remaining = Math.max(250, remaining - (Date.now() - startedAt));
  }

  function resumeTimer() {
    if (closed || isHovered || isFocused || timerId) return;
    startedAt = Date.now();
    timerId = setTimeout(() => dismiss(false), remaining);
  }

  closeBtn.addEventListener('click', () => dismiss(false));
  toast.addEventListener('mouseenter', () => { isHovered = true; pauseTimer(); });
  toast.addEventListener('mouseleave', () => { isHovered = false; resumeTimer(); });
  toast.addEventListener('focusin', () => { isFocused = true; pauseTimer(); });
  toast.addEventListener('focusout', () => { isFocused = false; resumeTimer(); });
  document.addEventListener('keydown', onKeyDown);

  activeAuthToast = { el: toast, dismiss };
  resumeTimer();
}

function showError(msg, options = {}) {
  if (!msg) {
    hideAuthToast();
    return;
  }
  showAuthToast(msg, { type: 'error', ...options });
}

// ==========================================
// 🔄 BACKGROUND MULTI-PATH SYNC FOR PENDING REQUESTS
// + AUTO DROP FROM PAUSE (3 full months after the pause month)
// ==========================================
export async function syncPendingRequests(centerId, preloadedStudents = null) {
if (!centerId) return;
try {
let studentsObj = preloadedStudents;
if (!studentsObj || typeof studentsObj !== 'object') {
  const snap = await get(ref(db, `centers/${centerId}/students`));
  if (!snap.exists()) return;
  studentsObj = snap.val() || {};
}
const multiPathUpdates = {};
const now = new Date();
const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
const currentYear = String(now.getFullYear());
const currentMonthIndex = now.getFullYear() * 12 + (now.getMonth() + 1);
let confirmedCount = 0;
let autoDropCount = 0;
Object.entries(studentsObj).forEach(([id, student]) => {
   if (!student || typeof student !== 'object') return;
   let studentChanged = false;
   let subjects = null;
   if (student.subjects) {
     subjects = Array.isArray(student.subjects) ? student.subjects : Object.values(student.subjects || {});
     subjects.forEach(sub => {
       // ONLY confirm genuine pending requests when their month arrives.
       if (!(sub.pendingRequest && !sub.pendingRequest.cancelled && (sub.status === 'current' || sub.status === 'inquiry'))) return;
       const pr = sub.pendingRequest;
       let targetMonth = '', targetYear = '';
       if (pr.type === 'drop') { targetMonth = pr.dropMonth; targetYear = pr.dropYear; }
       else if (pr.type === 'pause') { targetMonth = pr.pauseFromMonth; targetYear = pr.pauseFromYear; }
       if (!targetMonth || !targetYear) return;
       if (targetYear < currentYear || (targetYear === currentYear && targetMonth <= currentMonth)) {
         if (!sub.dropBook) sub.dropBook = {};
         sub.dropBook.confirmed = true;
         sub.dropBook.confirmedAt = new Date().toISOString();
         sub.status = pr.type;
         if (pr.type === 'drop') {
           sub.dropMonth = pr.dropMonth; sub.dropYear = pr.dropYear; sub.dropReason = pr.reason;
         } else {
           sub.pauseFromMonth = pr.pauseFromMonth; sub.pauseFromYear = pr.pauseFromYear;
           sub.pauseToMonth = pr.pauseToMonth; sub.pauseToYear = pr.pauseToYear;
           sub.pauseReason = pr.reason;
         }
         delete sub.pendingRequest;
         studentChanged = true;
         confirmedCount++;
       }
     });
     // ==========================================================
     // 🔄 AUTO DROP FROM PAUSE
     // Once 3 full months have passed since the pause month,
     // convert the pause in place — one clean history row:
     //   • drop month/year = the month the student PAUSED
     //   • reason = "AUTO DROP FROM PAUSE: " + pause reason
     //   • notes get the same line appended below existing text
     //   • the full pause state is archived to pauseArchive first
     // Skips subjects with an active pending or resume request.
     // ==========================================================
     subjects.forEach(sub => {
       if (sub.status !== 'pause') return;
       if (sub.pendingRequest && !sub.pendingRequest.cancelled) return;
       if (sub.resumeRequest && !sub.resumeRequest.processed) return;
       const pauseMonthNum = parseInt(sub.pauseFromMonth, 10);
       const pauseYearNum = parseInt(sub.pauseFromYear, 10);
       if (!pauseMonthNum || !pauseYearNum) return;
       const monthsPaused = currentMonthIndex - (pauseYearNum * 12 + pauseMonthNum);
       if (monthsPaused < 3) return;

       const pauseReason = (sub.pauseReason || '').trim() || 'Not specified';
       const autoDropLine = `AUTO DROP FROM PAUSE: ${pauseReason}`;
       const stamp = new Date().toISOString();

       // 1) Archive the complete pause state so it is never lost.
       const pauseSnapshot = {
         status: 'pause',
         pauseFromMonth: sub.pauseFromMonth || '',
         pauseFromYear: sub.pauseFromYear || '',
         pauseToMonth: sub.pauseToMonth || '',
         pauseToYear: sub.pauseToYear || '',
         pauseReason: sub.pauseReason || '',
         dropBook: sub.dropBook ? { ...sub.dropBook } : null,
         archivedAt: stamp,
         archivedBy: 'auto-drop-after-3-months'
       };
       const priorArchive = sub.pauseArchive;
       sub.pauseArchive = Array.isArray(priorArchive) ? priorArchive : (priorArchive ? [priorArchive] : []);
       sub.pauseArchive.push(pauseSnapshot);

       // 2) Convert in place — drop month is the PAUSE month, not today.
       sub.status = 'drop';
       sub.dropMonth = sub.pauseFromMonth;
       sub.dropYear = sub.pauseFromYear;
       sub.dropReason = autoDropLine;

       // 3) Comments: AUTO DROP line below any existing notes.
       const existingNotes = (sub.dropBook && sub.dropBook.notes) ? sub.dropBook.notes : '';
       sub.dropBook = {
         ...(sub.dropBook || {}),
         notes: existingNotes ? `${existingNotes}\n${autoDropLine}` : autoDropLine,
         autoDropped: true,
         autoDroppedAt: stamp,
         updatedAt: stamp
       };

       // 4) Clear live pause fields (already preserved in pauseArchive).
       delete sub.pauseFromMonth;
       delete sub.pauseFromYear;
       delete sub.pauseToMonth;
       delete sub.pauseToYear;
       delete sub.pauseReason;

       studentChanged = true;
       autoDropCount++;
     });
   }
   if (studentChanged && subjects) {
     const nowIso = new Date().toISOString();
     student.subjects = subjects;
     student.updatedAt = nowIso;
     // Write ONLY mutated child paths so concurrent edits to sibling student fields are never clobbered.
     multiPathUpdates[`centers/${centerId}/students/${id}/subjects`] = subjects;
     multiPathUpdates[`centers/${centerId}/students/${id}/updatedAt`] = nowIso;
   }
 });
 if (Object.keys(multiPathUpdates).length > 0) {
   await update(ref(db), multiPathUpdates);
   if (confirmedCount > 0) console.log(`✅ Confirmed ${confirmedCount} pending request(s).`);
   if (autoDropCount > 0) console.log(`🔄 Auto-dropped ${autoDropCount} pause(s) after 3 months (drop month = pause month).`);
 }
} catch (err) {
console.error('Error syncing pending requests:', err);
}
}