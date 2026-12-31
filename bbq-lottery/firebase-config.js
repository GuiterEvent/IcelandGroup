/**
 * 冰島研究社・戶外烤肉即時同步抽獎系統 - Firebase 設定與資料層模組
 *
 * 【使用方式】
 * 1. 前往 Firebase Console 建立專案並啟用 Realtime Database。
 * 2. 將專案的 Web App 設定貼入下方 `firebaseConfig`。
 * 3. 修改下方 `EVENT_CONFIG.adminPin`（或改填 `adminPinSha256` / 啟用 Firebase Auth）。
 *
 * 【本機測試模式說明】
 * 當 `firebaseConfig` 仍為預設預留值（YOUR_...）時，系統會自動啟用「本機測試預覽模式」，
 * 使用 localStorage + BroadcastChannel 讓同一瀏覽器的 index.html 與 admin.html 分頁即時同步，
 * 方便在設定 Firebase 前先行測試畫面、動畫、音效與抽獎流程。
 */

import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase,
  ref,
  onValue,
  get,
  update
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

// ============================================================================
// 1. Firebase 專案設定（請替換為你的實際 Firebase Web App 設定）
// ============================================================================
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  databaseURL: "https://YOUR_PROJECT_ID-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// ============================================================================
// 2. 活動與主持人驗證設定
// ============================================================================
export const EVENT_CONFIG = {
  /** 活動標題 */
  eventTitle: "冰島研究社・戶外烤肉抽獎",
  eventSubtitle: "ICELAND GROUP OUTDOOR BBQ",

  /**
   * 主持人控場端驗證方式：
   * - "pin"      ：使用自訂 PIN 碼登入（預設，快速好上手）
   * - "firebase" ：使用 Firebase Authentication（Email / 密碼）登入（正式活動最安全）
   */
  adminAuthMode: "pin",

  /**
   * 主持人 PIN 碼（測試預設值：2026）
   * 正式活動前建議更改，或改用下方 `adminPinSha256` 存入 SHA-256 雜湊值以避免明碼曝光於公開 Git 儲存庫。
   */
  adminPin: "2026",

  /**
   * 選填：若填入小寫 64 碼 SHA-256 雜湊值，系統會優先以雜湊比對並忽略上方 `adminPin`。
   * 可在瀏覽器 Console 執行：
   *   crypto.subtle.digest('SHA-256', new TextEncoder().encode('你的PIN'))
   *     .then(b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2,'0')).join(''))
   */
  adminPinSha256: "",

  /** Realtime Database 根節點路徑（同一個 Firebase 專案可改路徑辦不同場次） */
  dbRootPath: "lottery",

  /** 預設抽獎滾動動畫時間（毫秒） */
  defaultSpinDurationMs: 2600
};

// ============================================================================
// 3. 共用工具函式（號碼正規化、比對、SHA-256、安全亂數）
// ============================================================================

/** 將全形數字轉為半形，移除空白與常見前綴／後綴（如 #、＃、No.、號） */
export function normalizeTicketInput(raw) {
  if (raw === null || raw === undefined) return "";
  const halfWidth = String(raw).replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
  return halfWidth
    .trim()
    .replace(/^(#|＃|no\.?\s*)/i, "")
    .replace(/號$/, "")
    .replace(/\s+/g, "");
}

/** 判斷是否為純數字字串 */
export function isPureDigits(str) {
  return /^\d+$/.test(String(str || ""));
}

/** 依補零位數格式化純數字號碼（例如 padLength=3 時，7 -> "007"） */
export function formatTicketNumber(raw, padLength = 0) {
  const clean = normalizeTicketInput(raw);
  if (!clean) return "";
  if (padLength > 0 && isPureDigits(clean)) {
    const canonical = clean.replace(/^0+/, "") || "0";
    return canonical.padStart(padLength, "0");
  }
  return clean;
}

/**
 * 比對兩個抽獎號碼是否相同：
 * - 若兩者皆為純數字，以數值語意比對（"007" === "7" === "07"），避免參加者漏打前導零而錯過中獎！
 * - 若含英文字母等自訂名單，採不分大小寫精準比對。
 */
export function isSameTicket(a, b) {
  const na = normalizeTicketInput(a);
  const nb = normalizeTicketInput(b);
  if (!na || !nb) return false;
  if (isPureDigits(na) && isPureDigits(nb)) {
    const ca = na.replace(/^0+/, "") || "0";
    const cb = nb.replace(/^0+/, "") || "0";
    return ca === cb;
  }
  return na.toUpperCase() === nb.toUpperCase();
}

/** 產生加密安全隨機整數 [0, maxExclusive) */
export function secureRandomInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const maxUint32 = 0xffffffff;
    const limit = maxUint32 - (maxUint32 % maxExclusive);
    const buf = new Uint32Array(1);
    let value;
    do {
      crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

/** 產生唯一的抽獎事件 ID */
export function generateDrawId() {
  const ts = Date.now();
  const rand = secureRandomInt(0xffffff).toString(36).padStart(5, "0");
  return `draw_${ts}_${rand}`;
}

/** 純 JS SHA-256 備援（供非 HTTPS 本機 LAN IP 測試時使用） */
function sha256Fallback(ascii) {
  const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = "";
  const words = [];
  const utf8 = unescape(encodeURIComponent(ascii));
  const asciiBitLength = utf8.length * 8;

  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  let padded = utf8 + "\x80";
  while ((padded.length % 64) - 56) padded += "\x00";
  for (let i = 0; i < padded.length; i++) {
    const j = padded.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

/** 計算字串 SHA-256 小寫 Hex */
export async function sha256Hex(text) {
  const input = String(text ?? "");
  if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
    try {
      const bytes = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch (_) {
      return sha256Fallback(input);
    }
  }
  return sha256Fallback(input);
}

/** 驗證主持人 PIN 碼 */
export async function verifyAdminPin(inputPin) {
  const candidate = String(inputPin ?? "").trim();
  if (!candidate) return false;
  const targetHash = String(EVENT_CONFIG.adminPinSha256 || "").trim().toLowerCase();
  if (targetHash) {
    const hashed = await sha256Hex(candidate);
    return hashed === targetHash;
  }
  const expectedHash = await sha256Hex(String(EVENT_CONFIG.adminPin ?? "").trim());
  const actualHash = await sha256Hex(candidate);
  return actualHash === expectedHash;
}

/** 判斷是否已填入有效的 Firebase 設定 */
export function isFirebaseConfigured() {
  const apiKey = String(firebaseConfig?.apiKey || "").trim();
  const dbUrl = String(firebaseConfig?.databaseURL || "").trim();
  if (!apiKey || !dbUrl) return false;
  if (apiKey.includes("YOUR_") || dbUrl.includes("YOUR_")) return false;
  return /^https:\/\/.+/.test(dbUrl);
}

/** 將陣列或 Firebase Object 正規化為字串陣列 */
export function toStringArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((x) => x !== null && x !== undefined).map(String);
  if (typeof val === "object") {
    return Object.keys(val)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => val[k])
      .filter((x) => x !== null && x !== undefined)
      .map(String);
  }
  return [];
}

/** 將 history 物件轉成依時間新到舊排序的陣列 */
export function toSortedHistory(historyObj) {
  if (!historyObj || typeof historyObj !== "object") return [];
  return Object.entries(historyObj)
    .filter(([, item]) => item && typeof item === "object")
    .map(([key, item]) => ({
      drawId: item.drawId || key,
      round: Number(item.round) || 0,
      prizeName: String(item.prizeName || "神秘獎項"),
      number: String(item.number || ""),
      drawnAt: Number(item.drawnAt) || 0
    }))
    .sort((a, b) => (b.drawnAt - a.drawnAt) || (b.round - a.round));
}

/** 建立預設初始資料結構（與 Firebase JSON Schema 完全一致） */
export function createInitialLotteryData() {
  const defaultNumbers = Array.from({ length: 100 }, (_, i) => String(i + 1));
  const now = Date.now();
  return {
    meta: {
      eventTitle: EVENT_CONFIG.eventTitle,
      padLength: 0,
      updatedAt: now
    },
    state: {
      status: "idle",
      prizeName: "頭獎：冰島極光限定好禮",
      currentNumber: "",
      drawId: "",
      spinDurationMs: EVENT_CONFIG.defaultSpinDurationMs,
      spinStartedAt: 0,
      drawnAt: 0,
      remainingCount: defaultNumbers.length,
      totalPoolCount: defaultNumbers.length,
      padLength: 0,
      displayMin: 1,
      displayMax: 100,
      previewSamples: ["7", "18", "25", "42", "56", "68", "77", "88", "95", "100"]
    },
    pool: {
      mode: "range",
      rangeStart: 1,
      rangeEnd: 100,
      padLength: 0,
      totalCount: defaultNumbers.length,
      originalNumbers: defaultNumbers,
      remaining: defaultNumbers.slice()
    },
    history: {}
  };
}

/** 從號碼清單中抽出代表性樣本（供觀眾端滾動動畫使用，避免下載整個獎池） */
function buildPreviewSamples(numbers, limit = 24) {
  if (!Array.isArray(numbers) || numbers.length === 0) return [];
  if (numbers.length <= limit) return numbers.slice();
  const samples = [];
  const step = numbers.length / limit;
  for (let i = 0; i < limit; i++) {
    samples.push(numbers[Math.floor(i * step)]);
  }
  return samples;
}

// ============================================================================
// 4. 資料同步 Client（自動切換 Firebase Realtime Database 或本機測試模式）
// ============================================================================

const DEMO_STORAGE_KEY = "iceland_bbq_lottery_demo_db_v1";
const DEMO_CHANNEL_NAME = "iceland_bbq_lottery_demo_channel_v1";

function createLocalDemoClient() {
  const listeners = {
    state: new Set(),
    history: new Set(),
    pool: new Set(),
    connection: new Set()
  };

  let channel = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(DEMO_CHANNEL_NAME);
    } catch (_) {
      channel = null;
    }
  }

  function readDb() {
    try {
      const raw = localStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.state && parsed.pool) {
          if (!parsed.history) parsed.history = {};
          return parsed;
        }
      }
    } catch (_) {
      // ignore corrupted storage
    }
    const initial = createInitialLotteryData();
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(initial));
    } catch (_) {}
    return initial;
  }

  function notifyAll(data) {
    const state = data.state || createInitialLotteryData().state;
    const history = toSortedHistory(data.history);
    const pool = normalizePoolObject(data.pool);
    listeners.state.forEach((cb) => cb(state));
    listeners.history.forEach((cb) => cb(history));
    listeners.pool.forEach((cb) => cb(pool));
  }

  function writeDb(data) {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(data));
    notifyAll(data);
    if (channel) {
      try {
        channel.postMessage({ type: "sync", updatedAt: Date.now() });
      } catch (_) {}
    }
  }

  if (channel) {
    channel.addEventListener("message", () => {
      notifyAll(readDb());
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key === DEMO_STORAGE_KEY) {
      notifyAll(readDb());
    }
  });

  return {
    isDemoMode: true,
    authMode: "pin",

    subscribeConnection(cb) {
      listeners.connection.add(cb);
      cb(true);
      return () => listeners.connection.delete(cb);
    },

    subscribeState(cb) {
      listeners.state.add(cb);
      cb(readDb().state);
      return () => listeners.state.delete(cb);
    },

    subscribeHistory(cb) {
      listeners.history.add(cb);
      cb(toSortedHistory(readDb().history));
      return () => listeners.history.delete(cb);
    },

    subscribePool(cb) {
      listeners.pool.add(cb);
      cb(normalizePoolObject(readDb().pool));
      return () => listeners.pool.delete(cb);
    },

    async getSnapshot() {
      const db = readDb();
      return {
        meta: db.meta,
        state: db.state,
        pool: normalizePoolObject(db.pool),
        history: toSortedHistory(db.history)
      };
    },

    async savePool(config) {
      const db = readDb();
      const { poolObj, statePatch, metaPatch } = buildPoolUpdatePayload(config, db.state);
      db.pool = poolObj;
      db.state = { ...db.state, ...statePatch };
      db.meta = { ...(db.meta || {}), ...metaPatch };
      writeDb(db);
    },

    async updatePrizeName(prizeName) {
      const db = readDb();
      db.state = { ...db.state, prizeName: String(prizeName || "").trim() };
      writeDb(db);
    },

    async startSpin({ prizeName, spinDurationMs }) {
      const db = readDb();
      const now = Date.now();
      db.state = {
        ...db.state,
        status: "spinning",
        prizeName: String(prizeName || "神秘獎項").trim(),
        currentNumber: "",
        spinDurationMs: Number(spinDurationMs) || EVENT_CONFIG.defaultSpinDurationMs,
        spinStartedAt: now
      };
      writeDb(db);
    },

    async commitWinner({ drawId, prizeName, winnerNumber, remaining, round, drawnAt }) {
      const db = readDb();
      const ts = Number(drawnAt) || Date.now();
      db.state = {
        ...db.state,
        status: "winner",
        prizeName: String(prizeName || "神秘獎項").trim(),
        currentNumber: String(winnerNumber),
        drawId: String(drawId),
        drawnAt: ts,
        remainingCount: remaining.length
      };
      db.pool = {
        ...normalizePoolObject(db.pool),
        remaining: remaining.slice()
      };
      if (!db.history || typeof db.history !== "object") db.history = {};
      db.history[drawId] = {
        drawId: String(drawId),
        round: Number(round) || 1,
        prizeName: String(prizeName || "神秘獎項").trim(),
        number: String(winnerNumber),
        drawnAt: ts
      };
      writeDb(db);
    },

    async undoLastDraw({ lastRecord, restoreToPool }) {
      const db = readDb();
      if (!lastRecord || !lastRecord.drawId) return;
      if (db.history && db.history[lastRecord.drawId]) {
        delete db.history[lastRecord.drawId];
      }
      const pool = normalizePoolObject(db.pool);
      const nextRemaining = pool.remaining.slice();
      if (restoreToPool && lastRecord.number) {
        const exists = nextRemaining.some((n) => isSameTicket(n, lastRecord.number));
        if (!exists) nextRemaining.push(String(lastRecord.number));
      }
      db.pool = { ...pool, remaining: nextRemaining };
      db.state = {
        ...db.state,
        status: "idle",
        prizeName: lastRecord.prizeName || db.state.prizeName,
        currentNumber: "",
        drawId: "",
        drawnAt: 0,
        remainingCount: nextRemaining.length
      };
      writeDb(db);
    },

    async resetAll() {
      const db = readDb();
      const pool = normalizePoolObject(db.pool);
      const restored =
        pool.originalNumbers.length > 0
          ? pool.originalNumbers.slice()
          : buildDefaultPoolFromMeta(pool);
      db.history = {};
      db.pool = {
        ...pool,
        totalCount: restored.length,
        originalNumbers: restored.slice(),
        remaining: restored.slice()
      };
      db.state = {
        ...db.state,
        status: "idle",
        currentNumber: "",
        drawId: "",
        spinStartedAt: 0,
        drawnAt: 0,
        remainingCount: restored.length,
        totalPoolCount: restored.length,
        previewSamples: buildPreviewSamples(restored)
      };
      writeDb(db);
    },

    onAdminAuthChanged(cb) {
      cb(null);
      return () => {};
    },
    async signInWithEmail() {
      throw new Error("本機測試模式僅支援 PIN 碼登入。");
    },
    async signOutAdmin() {}
  };
}

function normalizePoolObject(raw) {
  const fallback = createInitialLotteryData().pool;
  if (!raw || typeof raw !== "object") return fallback;
  const remaining = toStringArray(raw.remaining);
  const originalNumbers = toStringArray(raw.originalNumbers);
  const totalCount =
    Number(raw.totalCount) ||
    originalNumbers.length ||
    remaining.length ||
    0;
  return {
    mode: raw.mode === "manual" ? "manual" : "range",
    rangeStart: Number.isFinite(Number(raw.rangeStart)) ? Number(raw.rangeStart) : 1,
    rangeEnd: Number.isFinite(Number(raw.rangeEnd)) ? Number(raw.rangeEnd) : 100,
    padLength: Number(raw.padLength) || 0,
    totalCount,
    originalNumbers,
    remaining
  };
}

function buildDefaultPoolFromMeta(pool) {
  if (pool.mode === "range" && pool.rangeEnd >= pool.rangeStart) {
    const list = [];
    for (let i = pool.rangeStart; i <= pool.rangeEnd; i++) {
      list.push(formatTicketNumber(String(i), pool.padLength));
    }
    return list;
  }
  return Array.from({ length: 100 }, (_, i) => String(i + 1));
}

function buildPoolUpdatePayload(config, currentState) {
  const {
    mode = "range",
    rangeStart = 1,
    rangeEnd = 100,
    padLength = 0,
    originalNumbers = [],
    remainingNumbers = []
  } = config;

  const numericValues = originalNumbers.filter(isPureDigits).map(Number);
  const displayMin =
    mode === "range"
      ? Number(rangeStart)
      : numericValues.length > 0
        ? Math.min(...numericValues)
        : 1;
  const displayMax =
    mode === "range"
      ? Number(rangeEnd)
      : numericValues.length > 0
        ? Math.max(...numericValues)
        : Math.max(originalNumbers.length, 100);

  const poolObj = {
    mode,
    rangeStart: Number(rangeStart) || 1,
    rangeEnd: Number(rangeEnd) || 100,
    padLength: Number(padLength) || 0,
    totalCount: originalNumbers.length,
    originalNumbers: originalNumbers.slice(),
    remaining: remainingNumbers.slice()
  };

  const statePatch = {
    status: currentState?.status === "spinning" ? "idle" : (currentState?.status || "idle"),
    remainingCount: remainingNumbers.length,
    totalPoolCount: originalNumbers.length,
    padLength: Number(padLength) || 0,
    displayMin,
    displayMax,
    previewSamples: buildPreviewSamples(originalNumbers)
  };

  const metaPatch = {
    eventTitle: EVENT_CONFIG.eventTitle,
    padLength: Number(padLength) || 0,
    updatedAt: Date.now()
  };

  return { poolObj, statePatch, metaPatch };
}

function createFirebaseRealtimeClient() {
  const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  const db = getDatabase(app);
  let authInstance = null;
  const ensureAuth = () => {
    if (EVENT_CONFIG.adminAuthMode !== "firebase") return null;
    if (!authInstance) authInstance = getAuth(app);
    return authInstance;
  };
  const root = String(EVENT_CONFIG.dbRootPath || "lottery").replace(/^\/+|\/+$/g, "");

  const pathOf = (sub) => `${root}/${sub}`;

  return {
    isDemoMode: false,
    authMode: EVENT_CONFIG.adminAuthMode === "firebase" ? "firebase" : "pin",
    app,
    db,

    subscribeConnection(cb) {
      const connRef = ref(db, ".info/connected");
      return onValue(connRef, (snap) => cb(Boolean(snap.val())));
    },

    subscribeState(cb) {
      const stateRef = ref(db, pathOf("state"));
      return onValue(stateRef, (snap) => {
        const val = snap.val();
        if (!val) {
          cb({
            ...createInitialLotteryData().state,
            remainingCount: 0,
            totalPoolCount: 0,
            prizeName: "等待主持人設定獎池與獎項"
          });
          return;
        }
        cb({
          status: val.status || "idle",
          prizeName: String(val.prizeName || ""),
          currentNumber: String(val.currentNumber || ""),
          drawId: String(val.drawId || ""),
          spinDurationMs: Number(val.spinDurationMs) || EVENT_CONFIG.defaultSpinDurationMs,
          spinStartedAt: Number(val.spinStartedAt) || 0,
          drawnAt: Number(val.drawnAt) || 0,
          remainingCount: Number(val.remainingCount) || 0,
          totalPoolCount: Number(val.totalPoolCount) || 0,
          padLength: Number(val.padLength) || 0,
          displayMin: Number.isFinite(Number(val.displayMin)) ? Number(val.displayMin) : 1,
          displayMax: Number.isFinite(Number(val.displayMax)) ? Number(val.displayMax) : 100,
          previewSamples: toStringArray(val.previewSamples)
        });
      });
    },

    subscribeHistory(cb) {
      const histRef = ref(db, pathOf("history"));
      return onValue(histRef, (snap) => {
        cb(toSortedHistory(snap.val()));
      });
    },

    subscribePool(cb) {
      const poolRef = ref(db, pathOf("pool"));
      return onValue(poolRef, (snap) => {
        const raw = snap.val();
        if (!raw) {
          cb({
            mode: "range",
            rangeStart: 1,
            rangeEnd: 100,
            padLength: 0,
            totalCount: 0,
            originalNumbers: [],
            remaining: []
          });
          return;
        }
        cb(normalizePoolObject(raw));
      });
    },

    async getSnapshot() {
      const snap = await get(ref(db, root));
      const val = snap.val() || {};
      return {
        meta: val.meta || createInitialLotteryData().meta,
        state: val.state || createInitialLotteryData().state,
        pool: normalizePoolObject(val.pool),
        history: toSortedHistory(val.history)
      };
    },

    async savePool(config) {
      const currentStateSnap = await get(ref(db, pathOf("state")));
      const currentState = currentStateSnap.val() || createInitialLotteryData().state;
      const { poolObj, statePatch, metaPatch } = buildPoolUpdatePayload(config, currentState);
      const updates = {
        [pathOf("pool")]: poolObj,
        [pathOf("meta")]: metaPatch
      };
      Object.entries(statePatch).forEach(([k, v]) => {
        updates[pathOf(`state/${k}`)] = v;
      });
      await update(ref(db), updates);
    },

    async updatePrizeName(prizeName) {
      await update(ref(db, pathOf("state")), {
        prizeName: String(prizeName || "").trim()
      });
    },

    async startSpin({ prizeName, spinDurationMs }) {
      await update(ref(db, pathOf("state")), {
        status: "spinning",
        prizeName: String(prizeName || "神秘獎項").trim(),
        currentNumber: "",
        spinDurationMs: Number(spinDurationMs) || EVENT_CONFIG.defaultSpinDurationMs,
        spinStartedAt: Date.now()
      });
    },

    async commitWinner({ drawId, prizeName, winnerNumber, remaining, round, drawnAt }) {
      const ts = Number(drawnAt) || Date.now();
      const cleanPrize = String(prizeName || "神秘獎項").trim();
      const updates = {
        [pathOf("state/status")]: "winner",
        [pathOf("state/prizeName")]: cleanPrize,
        [pathOf("state/currentNumber")]: String(winnerNumber),
        [pathOf("state/drawId")]: String(drawId),
        [pathOf("state/drawnAt")]: ts,
        [pathOf("state/remainingCount")]: remaining.length,
        [pathOf("pool/remaining")]: remaining.length > 0 ? remaining.slice() : null,
        [pathOf(`history/${drawId}`)]: {
          drawId: String(drawId),
          round: Number(round) || 1,
          prizeName: cleanPrize,
          number: String(winnerNumber),
          drawnAt: ts
        }
      };
      await update(ref(db), updates);
    },

    async undoLastDraw({ lastRecord, restoreToPool, currentPool }) {
      if (!lastRecord || !lastRecord.drawId) return;
      const pool = currentPool || normalizePoolObject((await get(ref(db, pathOf("pool")))).val());
      const nextRemaining = pool.remaining.slice();
      if (restoreToPool && lastRecord.number) {
        const exists = nextRemaining.some((n) => isSameTicket(n, lastRecord.number));
        if (!exists) nextRemaining.push(String(lastRecord.number));
      }
      const updates = {
        [pathOf(`history/${lastRecord.drawId}`)]: null,
        [pathOf("pool/remaining")]: nextRemaining.length > 0 ? nextRemaining : null,
        [pathOf("state/status")]: "idle",
        [pathOf("state/prizeName")]: lastRecord.prizeName || "",
        [pathOf("state/currentNumber")]: "",
        [pathOf("state/drawId")]: "",
        [pathOf("state/drawnAt")]: 0,
        [pathOf("state/remainingCount")]: nextRemaining.length
      };
      await update(ref(db), updates);
    },

    async resetAll({ currentPool } = {}) {
      const pool = currentPool || normalizePoolObject((await get(ref(db, pathOf("pool")))).val());
      const restored =
        pool.originalNumbers.length > 0
          ? pool.originalNumbers.slice()
          : buildDefaultPoolFromMeta(pool);
      const updates = {
        [pathOf("history")]: null,
        [pathOf("pool/totalCount")]: restored.length,
        [pathOf("pool/originalNumbers")]: restored.length > 0 ? restored : null,
        [pathOf("pool/remaining")]: restored.length > 0 ? restored : null,
        [pathOf("state/status")]: "idle",
        [pathOf("state/currentNumber")]: "",
        [pathOf("state/drawId")]: "",
        [pathOf("state/spinStartedAt")]: 0,
        [pathOf("state/drawnAt")]: 0,
        [pathOf("state/remainingCount")]: restored.length,
        [pathOf("state/totalPoolCount")]: restored.length,
        [pathOf("state/previewSamples")]: buildPreviewSamples(restored)
      };
      await update(ref(db), updates);
    },

    onAdminAuthChanged(cb) {
      const auth = ensureAuth();
      if (!auth) {
        cb(null);
        return () => {};
      }
      return onAuthStateChanged(auth, cb);
    },

    async signInWithEmail(email, password) {
      const auth = ensureAuth();
      if (!auth) throw new Error("Firebase Authentication 尚未啟用。");
      return signInWithEmailAndPassword(auth, email, password);
    },

    async signOutAdmin() {
      const auth = ensureAuth();
      if (auth) await signOut(auth);
    }
  };
}

let singletonClient = null;

/** 取得單例抽獎資料同步客戶端 */
export function getLotteryClient() {
  if (!singletonClient) {
    singletonClient = isFirebaseConfigured()
      ? createFirebaseRealtimeClient()
      : createLocalDemoClient();
  }
  return singletonClient;
}
