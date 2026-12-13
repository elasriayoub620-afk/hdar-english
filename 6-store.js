// Everything lives on the device: one localStorage key for data, IndexedDB for audio.
const KEY = 'hdar_v1';

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'];
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function nowIso() { return new Date().toISOString(); }

export function dayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function keyToDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = keyToDate(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

export function daysBetween(aKey, bKey) {
  const a = keyToDate(aKey), b = keyToDate(bKey);
  return Math.round((b - a) / 86400000);
}

export function fmtArabicDate(d = new Date()) {
  return `${AR_DAYS[d.getDay()]} ${d.getDate()} ${AR_MONTHS[d.getMonth()]}`;
}

export function fmtShortDate(key) {
  const d = keyToDate(key);
  return `${d.getDate()} ${AR_MONTHS[d.getMonth()]}`;
}

export function defaultState() {
  const t = dayKey();
  return {
    v: 1,
    createdAt: t,
    settings: {
      provider: 'gemini',
      geminiKey: '',
      geminiModel: '',
      groqKey: '',
      groqModel: ''
    },
    days: {},        // 'YYYY-MM-DD': { sessions: n }
    sessions: [],    // { id, date, promptEn, promptHint, transcript, correction, hasAudio, createdAt }
    mistakes: [],    // { id, key, target, original, note, createdAt, reps, passes, lastSeenAt, retired }
    reviews: []      // { id, date, count, passed }
  };
}

export function loadState() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
  if (!raw) return defaultState();
  try {
    const s = JSON.parse(raw);
    const base = defaultState();
    return {
      ...base,
      ...s,
      settings: { ...base.settings, ...(s.settings || {}) },
      days: s.days || {},
      sessions: Array.isArray(s.sessions) ? s.sessions : [],
      mistakes: Array.isArray(s.mistakes) ? s.mistakes : [],
      reviews: Array.isArray(s.reviews) ? s.reviews : []
    };
  } catch (e) {
    return defaultState();
  }
}

export function saveState(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); return true; }
  catch (e) { console.error('save failed', e); return false; }
}

export function resetState() {
  try { localStorage.removeItem(KEY); } catch (e) {}
}

export function computeStreak(days) {
  let streak = 0;
  let cursor = dayKey();
  // A day counts if it has at least one session. Streak may start yesterday.
  if (!days[cursor] || !days[cursor].sessions) {
    cursor = addDays(cursor, -1);
    if (!days[cursor] || !days[cursor].sessions) return 0;
  }
  while (days[cursor] && days[cursor].sessions > 0) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function totalPracticeDays(days) {
  return Object.keys(days).filter((k) => days[k] && days[k].sessions > 0).length;
}

export function promptForDate(state, key) {
  // Deterministic: prompt 1 on the first day, then one per day, cycling through the pool.
  const pool = state.__poolSize || 40;
  const offset = Math.max(0, daysBetween(state.createdAt, key));
  return offset % pool;
}

/* ---------------- audio (IndexedDB) ---------------- */
const DB_NAME = 'hdar_audio';
const STORE = 'clips';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putAudio(id, blob) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(blob, id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (e) { console.warn('audio save failed', e); return false; }
}

export async function getAudio(id) {
  try {
    const db = await openDb();
    const blob = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return blob;
  } catch (e) { return null; }
}

export async function clearAudio() {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
    db.close();
  } catch (e) {}
}
