// qr.js — Public dynamic QR redirect & scan analytics tracker
// Uses a dedicated named Firebase app so anonymous sign-in never affects staff sessions.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  push,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyB1VhQwGotEI8BHt8wp8FvtPpUY5FsI0qA",
  authDomain: "kumondb-f4377.firebaseapp.com",
  databaseURL: "https://kumondb-f4377-default-rtdb.firebaseio.com",
  projectId: "kumondb-f4377",
  storageBucket: "kumondb-f4377.firebasestorage.app",
  messagingSenderId: "838725994916",
  appId: "1:838725994916:web:87326ba7bec87a0e6b5931"
};

const app = initializeApp(FIREBASE_CONFIG, "kumon-qr-redirect");
const auth = getAuth(app);
const db = getDatabase(app);

const $ = (id) => document.getElementById(id);

function showMessage({ icon = "ℹ️", tone = "", titleEn, titleZh, desc, customMsg = "" }) {
  $("stateLoading")?.classList.add("hidden");
  const msgSection = $("stateMessage");
  msgSection?.classList.remove("hidden");

  const iconEl = $("msgIcon");
  if (iconEl) {
    iconEl.textContent = icon;
    iconEl.className = "status-icon" + (tone ? ` ${tone}` : "");
  }
  if ($("msgTitleEn")) $("msgTitleEn").textContent = titleEn || "";
  if ($("msgTitleZh")) $("msgTitleZh").textContent = titleZh || "";
  if ($("msgDesc")) $("msgDesc").textContent = desc || "";

  const customEl = $("msgCustom");
  if (customEl) {
    if (customMsg && String(customMsg).trim()) {
      customEl.textContent = String(customMsg).trim();
      customEl.classList.remove("hidden");
    } else {
      customEl.classList.add("hidden");
    }
  }
}

function sanitizeCode(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 40);
}

function sanitizeKey(raw, fallback = "other", maxLen = 24) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLen);
  return cleaned || fallback;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function localDateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseTimestamp(value) {
  if (!value) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : NaN;
}

function formatReadableTime(value) {
  const ms = parseTimestamp(value);
  if (!Number.isFinite(ms)) return String(value || "");
  try {
    return new Date(ms).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return String(value || "");
  }
}

function buildSafeDestinationUrl(rawUrl, utm = null, channel = "") {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";

  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    candidate = "https://" + candidate;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return "";
  }

  const allowedProtocols = new Set(["http:", "https:", "mailto:", "tel:"]);
  if (!allowedProtocols.has(parsed.protocol)) {
    return "";
  }

  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    const src = String(utm?.source || "").trim();
    const med = String(utm?.medium || "").trim();
    const cmp = String(utm?.campaign || "").trim();
    if (src && !parsed.searchParams.has("utm_source")) parsed.searchParams.set("utm_source", src);
    if (med && !parsed.searchParams.has("utm_medium")) parsed.searchParams.set("utm_medium", med);
    if (cmp && !parsed.searchParams.has("utm_campaign")) parsed.searchParams.set("utm_campaign", cmp);
    if (channel && channel !== "qr" && !parsed.searchParams.has("utm_content")) {
      parsed.searchParams.set("utm_content", channel);
    }
  }

  return parsed.toString();
}

function detectClientInfo(channelParam) {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  const touchPoints = navigator.maxTouchPoints || 0;

  // OS detection (including iPadOS reporting MacIntel with touch)
  let os = "other";
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && touchPoints > 1) || (platform === "MacIntel" && touchPoints > 1)) {
    os = "ios";
  } else if (/android/i.test(ua)) {
    os = "android";
  } else if (/mac os x|macintosh/i.test(ua)) {
    os = "macos";
  } else if (/windows/i.test(ua)) {
    os = "windows";
  } else if (/linux|cros/i.test(ua)) {
    os = "linux";
  }

  // Device detection
  let device = "desktop";
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua)) || (os === "ios" && !/iphone|ipod/i.test(ua))) {
    device = "tablet";
  } else if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)) {
    device = "mobile";
  }

  // Browser / In-App scanner detection (order matters!)
  let browser = "other";
  if (/micromessenger/i.test(ua)) browser = "wechat";
  else if (/whatsapp/i.test(ua)) browser = "whatsapp";
  else if (/\bline\//i.test(ua)) browser = "line";
  else if (/instagram/i.test(ua)) browser = "instagram";
  else if (/fban|fbav|fb_iab/i.test(ua)) browser = "facebook";
  else if (/edg|edga|edgios/i.test(ua)) browser = "edge";
  else if (/firefox|fxios/i.test(ua)) browser = "firefox";
  else if (/chrome|crios|chromium/i.test(ua)) browser = "chrome";
  else if (/safari/i.test(ua)) browser = "safari";

  // Primary browser language
  const rawLang = (navigator.languages && navigator.languages[0]) || navigator.language || "unknown";
  const lang = sanitizeKey(rawLang, "unknown", 16);

  // Referrer domain
  let referrer = "direct";
  if (document.referrer) {
    try {
      const refUrl = new URL(document.referrer);
      if (refUrl.origin !== window.location.origin) {
        referrer = refUrl.hostname.slice(0, 80);
      }
    } catch {
      referrer = "direct";
    }
  }

  let tz = "";
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    tz = "";
  }

  const screenStr = `${window.screen?.width || 0}x${window.screen?.height || 0}`;
  const channel = sanitizeKey(channelParam, "qr", 24);

  return { device, os, browser, lang, channel, referrer, tz: tz.slice(0, 60), screen: screenStr };
}

function incCounter(path) {
  return runTransaction(ref(db, path), (cur) => (typeof cur === "number" ? cur : 0) + 1).catch(() => {});
}

async function recordScan(qrId, channelParam) {
  const now = new Date();
  const ts = now.getTime();
  const date = localDateKey(now);
  const hour = pad2(now.getHours());

  // Prevent accidental double-count on rapid refresh within 15 seconds
  const recentKey = `kqr_recent_${qrId}`;
  try {
    const lastTs = Number(sessionStorage.getItem(recentKey) || 0);
    if (lastTs && ts - lastTs < 15000) {
      return;
    }
    sessionStorage.setItem(recentKey, String(ts));
  } catch {
    // storage disabled
  }

  // Unique visitor detection via localStorage
  const seenKey = `kqr_seen_${qrId}`;
  let isUnique = true;
  try {
    if (localStorage.getItem(seenKey)) {
      isUnique = false;
    } else {
      localStorage.setItem(seenKey, String(ts));
    }
  } catch {
    isUnique = true;
  }

  const client = detectClientInfo(channelParam);
  const base = `qrStats/${qrId}`;

  const writes = [
    incCounter(`${base}/totals/scans`),
    set(ref(db, `${base}/totals/lastScanAt`), ts).catch(() => {}),
    runTransaction(ref(db, `${base}/totals/firstScanAt`), (cur) => (typeof cur === "number" && cur > 0 ? cur : ts)).catch(() => {}),
    incCounter(`${base}/daily/${date}/scans`),
    incCounter(`${base}/hours/${hour}`),
    incCounter(`${base}/devices/${client.device}`),
    incCounter(`${base}/os/${client.os}`),
    incCounter(`${base}/browsers/${client.browser}`),
    incCounter(`${base}/langs/${client.lang}`),
    incCounter(`${base}/channels/${client.channel}`),
    set(push(ref(db, `qrScanLogs/${qrId}`)), {
      ts,
      date,
      hour,
      device: client.device,
      os: client.os,
      browser: client.browser,
      lang: client.lang,
      channel: client.channel,
      referrer: client.referrer,
      screen: client.screen,
      tz: client.tz,
      isUnique
    }).catch(() => {})
  ];

  if (isUnique) {
    writes.push(incCounter(`${base}/totals/unique`));
    writes.push(incCounter(`${base}/daily/${date}/unique`));
  }

  // Wait up to 1.1s for telemetry so redirects stay crisp even on slow networks
  await Promise.race([
    Promise.allSettled(writes),
    new Promise((resolve) => setTimeout(resolve, 1100))
  ]);
}

async function main() {
  const params = new URLSearchParams(window.location.search);
  const rawCode = params.get("c") || params.get("code") || window.location.hash.replace(/^#/, "");
  const code = sanitizeCode(rawCode);
  const channelParam = params.get("ch") || params.get("src") || "";
  const noTrack = params.get("notrack") === "1";

  if (!code) {
    showMessage({
      icon: "🔍",
      tone: "warn",
      titleEn: "Missing QR Code",
      titleZh: "缺少二維碼代碼",
      desc: "This QR link does not include a valid code. Please scan the QR code again."
    });
    return;
  }

  try {
    if (!auth.currentUser) {
      await signInAnonymously(auth);
    }

    const snap = await get(ref(db, `qrPublicLinks/${code}`));
    if (!snap.exists()) {
      showMessage({
        icon: "❓",
        tone: "danger",
        titleEn: "QR Code Not Found",
        titleZh: "找不到此二維碼",
        desc: `Code "${code}" does not exist or has been removed.`
      });
      return;
    }

    const link = snap.val() || {};
    const status = String(link.status || "active").toLowerCase();

    if (status === "paused" || status === "archived") {
      showMessage({
        icon: "⏸️",
        tone: "warn",
        titleEn: "This QR Code is Currently Paused",
        titleZh: "此二維碼目前已暫停使用",
        customMsg: link.pausedMessage || "",
        desc: link.pausedMessage ? "" : "Please check back later or contact your Kumon center for assistance."
      });
      return;
    }

    const nowMs = Date.now();
    const startsMs = parseTimestamp(link.startsAt);
    if (Number.isFinite(startsMs) && nowMs < startsMs) {
      showMessage({
        icon: "🗓️",
        tone: "warn",
        titleEn: "Coming Soon",
        titleZh: "活動即將開放",
        customMsg: link.pausedMessage || "",
        desc: `This link will become active on ${formatReadableTime(link.startsAt)}.`
      });
      return;
    }

    const expiresMs = parseTimestamp(link.expiresAt);
    if (Number.isFinite(expiresMs) && nowMs > expiresMs) {
      showMessage({
        icon: "⌛",
        tone: "danger",
        titleEn: "This QR Code Has Expired",
        titleZh: "此二維碼已過期",
        customMsg: link.expiredMessage || "",
        desc: link.expiredMessage ? "" : "This campaign or link is no longer active. Please contact your Kumon center."
      });
      return;
    }

    const maxScans = Number(link.maxScans || 0);
    if (maxScans > 0 && link.qrId) {
      try {
        const countSnap = await get(ref(db, `qrStats/${link.qrId}/totals/scans`));
        const currentScans = Number(countSnap.val() || 0);
        if (currentScans >= maxScans) {
          showMessage({
            icon: "🚫",
            tone: "danger",
            titleEn: "Scan Limit Reached",
            titleZh: "掃描次數已達上限",
            customMsg: link.expiredMessage || "",
            desc: link.expiredMessage ? "" : "This QR code has reached its maximum number of scans."
          });
          return;
        }
      } catch {
        // Proceed if counter read fails
      }
    }

    const targetUrl = buildSafeDestinationUrl(link.destinationUrl, link.utm, sanitizeKey(channelParam, "qr", 24));
    if (!targetUrl) {
      showMessage({
        icon: "⚠️",
        tone: "danger",
        titleEn: "Invalid Destination Link",
        titleZh: "目標連結無效",
        desc: "This QR code does not point to a valid web address. Please contact the center manager."
      });
      return;
    }

    if (link.title) {
      document.title = `${link.title} · Kumon`;
    }

    const manualLink = $("manualLink");
    const destPreview = $("destPreview");
    if (manualLink) {
      manualLink.href = targetUrl;
    }
    if (destPreview) {
      destPreview.textContent = targetUrl;
    }

    if (!noTrack && link.qrId) {
      await recordScan(link.qrId, channelParam);
    }

    // Show manual fallback button just in case browser blocks redirect (e.g., tel/mailto/in-app)
    manualLink?.classList.remove("hidden");
    destPreview?.classList.remove("hidden");
    if ($("loadingHint")) {
      $("loadingHint").textContent = "Redirecting now… Tap below if it does not open automatically.";
    }

    window.location.replace(targetUrl);
  } catch (err) {
    console.error("[QR Redirect]", err);
    const denied = /permission_denied|permission denied/i.test(String(err?.code || err?.message || ""));
    showMessage({
      icon: denied ? "🔒" : "⚠️",
      tone: "danger",
      titleEn: denied ? "QR Tracking Setup Required" : "Unable to Open Link",
      titleZh: denied ? "尚未啟用公開二維碼存取規則" : "暫時無法開啟連結",
      desc: denied
        ? "Public QR access rules need to be enabled in Firebase Realtime Database (see QR Code Studio → Tracking Setup)."
        : "Please check your internet connection and try scanning the QR code again."
    });
  }
}

main();
