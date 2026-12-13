import { PROMPTS } from './prompts.js';
import {
  loadState, saveState, resetState, dayKey, addDays, daysBetween, fmtArabicDate,
  computeStreak, totalPracticeDays, newId, nowIso, putAudio, getAudio, clearAudio
} from './store.js';
import { Recorder, SpeechRecognizer } from './speech.js';
import * as api from './api.js';

const MAX_REC_MS = 90000;
const MAX_REVIEW_MS = 30000;
const REVIEW_SIZE = 5;
const PASSES_TO_RETIRE = 2;

let S = loadState();

const view = document.getElementById('view');
const topbar = document.getElementById('topbar');
const topbarTitle = document.getElementById('topbarTitle');
const tabbar = document.getElementById('tabbar');

/* ------------------------------- helpers ------------------------------- */

function esc(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function truncate(str, n) {
  const s = String(str || '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// Arabic/Moroccan plural shapes: 1, 2, 3-10, 11+
function plural(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return few;
  return many;
}
function streakWord(n) {
  if (n === 1) return 'أول يوم';
  if (n === 2) return 'يومين متتاليين';
  if (n >= 3 && n <= 10) return `${n} أيام متتالية`;
  return `${n} يوم متتالي`;
}
function streakLabel(n) {
  if (n === 2) return 'يومين متتاليين';
  if (n >= 3 && n <= 10) return 'أيام متتالية';
  return 'يوم متتالي';
}

function persist() {
  if (!saveState(S)) console.warn('could not save state');
}

function providerKey(provider = S.settings.provider) {
  return provider === 'gemini' ? S.settings.geminiKey : S.settings.groqKey;
}

function providerModel(provider = S.settings.provider) {
  return provider === 'gemini' ? S.settings.geminiModel : S.settings.groqModel;
}

function hasKey() { return !!providerKey().trim(); }

function promptToday() {
  const offset = Math.max(0, daysBetween(S.createdAt, dayKey()));
  return PROMPTS[offset % PROMPTS.length];
}

function mistakeQueue() {
  return S.mistakes
    .filter((m) => !m.retired)
    .sort((a, b) => (a.passes - b.passes) || String(a.lastSeenAt || a.createdAt).localeCompare(String(b.lastSeenAt || b.createdAt)))
    .slice(0, REVIEW_SIZE);
}

function mistakeKey(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

function addMistakes(correction, sessionId) {
  let added = 0;
  for (const n of correction.notes) {
    if (!n.right) continue;
    const key = mistakeKey(n.right);
    if (!key) continue;
    const existing = S.mistakes.find((m) => m.key === key);
    if (existing) {
      existing.lastSeenAt = nowIso();
      if (existing.retired) { existing.retired = false; existing.passes = 0; added++; }
      continue;
    }
    S.mistakes.push({
      id: newId(), key, target: n.right, original: n.wrong, note: n.why,
      createdAt: nowIso(), reps: 0, passes: 0, lastSeenAt: null, retired: false, from: sessionId
    });
    added++;
  }
  return added;
}

function go(name, params) {
  const qs = params ? '?' + new URLSearchParams(params).toString() : '';
  location.hash = '#/' + name + qs;
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('in'), 10);
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 250); }, 2600);
}

/* -------------------------------- router ------------------------------- */

const routes = {
  today: { render: viewToday, tab: 'today', chrome: 'tabs' },
  record: { render: viewRecord, chrome: 'back', title: 'سجل' },
  card: { render: viewCard, chrome: 'back', title: 'التصحيح' },
  mistakes: { render: viewMistakes, chrome: 'back', title: 'غلطاتك' },
  progress: { render: viewProgress, tab: 'progress', chrome: 'tabs' },
  settings: { render: viewSettings, tab: 'settings', chrome: 'tabs' }
};

let currentCleanup = null;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, qs] = raw.split('?');
  return { name: routes[name] ? name : 'today', params: new URLSearchParams(qs || '') };
}

function setChrome(route) {
  const isTabs = route.chrome === 'tabs';
  tabbar.hidden = !isTabs;
  topbar.hidden = isTabs;
  if (!isTabs) topbarTitle.textContent = route.title || '';
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', isTabs && t.dataset.tab === route.tab);
  });
  document.body.classList.toggle('no-tabs', !isTabs);
}

function render() {
  const { name, params } = parseHash();
  const route = routes[name];
  if (typeof currentCleanup === 'function') { try { currentCleanup(); } catch (e) {} }
  currentCleanup = null;
  view.innerHTML = '';
  setChrome(route);
  window.scrollTo(0, 0);
  const cleanup = route.render(view, params);
  if (typeof cleanup === 'function') currentCleanup = cleanup;
}

document.getElementById('backBtn').addEventListener('click', () => {
  if (history.length > 1) history.back(); else go('today');
});

/* -------------------------------- today -------------------------------- */

function viewToday(root) {
  const t = dayKey();
  const streak = computeStreak(S.days);
  const todaySessions = S.sessions.filter((s) => s.date === t);
  const last = todaySessions[todaySessions.length - 1];
  const queue = mistakeQueue();
  const p = promptToday();

  root.innerHTML = `
  <section class="screen">
    <div class="dayline">
      <span class="date">${esc(fmtArabicDate(new Date()))}</span>
      ${streak > 0 ? `<span class="streak">${streakWord(streak)}</span>` : ''}
    </div>

    ${!hasKey() ? `
    <button class="notice" data-go="settings">
      <span class="notice-title">باقي ما حطيتيش المفتاح</span>
      <span class="notice-sub">التسجيل خدام دابا. التصحيح خاصو مفتاح مجاني كيتحط غير فهاد التيليفون.</span>
    </button>` : ''}

    <div class="card prompt-card">
      <div class="label">سؤال اليوم</div>
      <p class="en prompt">${esc(p.en)}</p>
      <p class="hint">${p.hint}</p>
    </div>

    ${queue.length ? `
    <button class="row-card" data-go="mistakes">
      <span class="row-main">
        <span class="row-title">غلطات باش تعاودهم</span>
        <span class="row-sub">${queue.length} ${plural(queue.length, 'جملة', 'جملتين', 'جمل', 'جملة')} من التسجيلات اللي فاتو</span>
      </span>
      <span class="chev">›</span>
    </button>` : ''}

    ${last ? `
    <button class="row-card" data-go="card" data-id="${esc(last.id)}">
      <span class="row-main">
        <span class="row-title">التصحيح ديال اليوم</span>
        <span class="row-sub en-inline" dir="ltr">${esc(truncate(last.correction.corrected, 64))}</span>
      </span>
      <span class="chev">›</span>
    </button>` : ''}

    <div class="spacer"></div>
    <div class="cta">
      <button class="btn primary big" id="startBtn">${last ? 'عاود سجل' : 'سجل دابا'}</button>
      <p class="tiny center">${last ? 'سجلتي اليوم. عاود إلا بغيتي.' : 'دقيقة ونص كافية. اهضر بصوت عالي.'}</p>
    </div>
  </section>`;

  root.querySelectorAll('[data-go]').forEach((b) => {
    b.addEventListener('click', () => {
      const name = b.dataset.go;
      go(name, b.dataset.id ? { id: b.dataset.id } : null);
    });
  });
  const start = root.querySelector('#startBtn');
  if (start) start.addEventListener('click', () => go('record'));
}

/* -------------------------------- record ------------------------------- */

function viewRecord(root) {
  const p = promptToday();
  const supported = SpeechRecognizer.supported();
  let recorder = null;
  let recognizer = null;
  let raf = 0;
  let ticker = 0;
  let blob = null;
  let blobUrl = '';
  let busy = false;
  let recording = false;

  root.innerHTML = `
  <section class="screen record">
    <div class="mini-prompt">
      <div class="label">سؤال اليوم</div>
      <p class="en small">${esc(p.en)}</p>
    </div>

    <div class="recwrap">
      <div class="meter" id="meter" aria-hidden="true">${'<span></span>'.repeat(21)}</div>
      <div class="timer" id="timer">0:00</div>
      <button class="rec" id="recBtn" aria-label="سجل">
        <span class="rec-core"></span>
        <span class="rec-ring"></span>
      </button>
      <div class="rechint" id="rechint">دوس على الدائرة وابدا الهضرة</div>
    </div>

    <div class="after" id="after"></div>
    <div class="error-slot" id="err"></div>
    ${supported ? '' : `<p class="tiny center mt">المتصفح ديالك ما فيهش التعرف على الصوت. سجل عادي، ومن بعد كتب اللي قلتي بيدك.</p>`}
  </section>`;

  const recBtn = root.querySelector('#recBtn');
  const timerEl = root.querySelector('#timer');
  const meterEl = root.querySelector('#meter');
  const hintEl = root.querySelector('#rechint');
  const afterEl = root.querySelector('#after');
  const errEl = root.querySelector('#err');

  const bars = Array.from(meterEl.children);

  function fmt(ms) {
    const total = Math.floor(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function loop() {
    if (!recording || !recorder) return;
    const ms = recorder.elapsedMs;
    timerEl.textContent = fmt(ms);
    const lvl = recorder.level();
    bars.forEach((b, i) => {
      const centre = 1 - Math.abs(i - (bars.length - 1) / 2) / bars.length;
      const h = Math.max(3, Math.min(26, 3 + lvl * 30 * (0.35 + centre)));
      b.style.height = h + 'px';
      b.style.opacity = String(0.35 + lvl * 0.65);
    });
    if (ms >= MAX_REC_MS) { stopRecording(); return; }
    raf = requestAnimationFrame(loop);
  }

  function resetBars() {
    bars.forEach((b) => { b.style.height = '3px'; b.style.opacity = '0.25'; });
  }
  resetBars();

  async function startRecording() {
    if (busy || recording) return;
    errEl.innerHTML = '';
    afterEl.innerHTML = '';
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = ''; }
    blob = null;
    recording = true;
    recBtn.classList.add('on');
    meterEl.classList.add('on');
    hintEl.textContent = 'كنسمع ليك... دوس باش توقف';
    timerEl.textContent = '0:00';

    // Transcription first: some phones only allow one microphone client at a time.
    if (supported) {
      recognizer = new SpeechRecognizer({ lang: 'en-US' });
      try { recognizer.start(); } catch (e) { recognizer = null; }
    }
    try {
      recorder = new Recorder();
      await recorder.start();
    } catch (e) {
      recorder = null;
      recording = false;
      recBtn.classList.remove('on');
      hintEl.textContent = 'دوس على الدائرة وابدا الهضرة';
      showMicError(e);
      return;
    }
    loop();
  }

  function showMicError(e) {
    const name = (e && (e.name || e.message)) || '';
    let msg = 'ما قدرتش نفتح المايكرو.';
    if (/NotAllowed|Permission/i.test(name)) msg = 'المايكرو مسدود. عطي الإذن للمايكرو من إعدادات المتصفح، من بعد عاود جرب.';
    else if (/NotFound|Devices/i.test(name)) msg = 'ما لقيتش مايكرو فهاد الجهاز.';
    else if (/NotReadable|Track/i.test(name)) msg = 'المايكرو مستعمل من تطبيق آخر. سدو وعاود.';
    else if (/unsupported/i.test(name)) msg = 'هاد المتصفح ما كيعطيش الوصول للمايكرو. جرب كروم.';
    errEl.innerHTML = `<div class="card error"><p>${esc(msg)}</p></div>`;
  }

  async function stopRecording() {
    if (!recording) return;
    recording = false;
    cancelAnimationFrame(raf);
    recBtn.classList.remove('on');
    meterEl.classList.remove('on');
    resetBars();
    hintEl.textContent = 'كنحضر التسجيل...';

    let transcript = '';
    if (recognizer) {
      try { transcript = await recognizer.stop(); } catch (e) {}
      recognizer = null;
    }
    let result = null;
    if (recorder) {
      try { result = await recorder.stop(); } catch (e) { result = null; }
      recorder = null;
    }
    if (result && result.blob && result.blob.size > 800) {
      blob = result.blob;
      blobUrl = URL.createObjectURL(blob);
    }
    timerEl.textContent = fmt(result ? result.durationMs : 0);
    hintEl.textContent = 'سجلتي. سمع راسك، ومن بعد صحح.';
    showAfter(transcript.trim());
  }

  function showAfter(transcript) {
    const wrap = root.querySelector('.recwrap');
    if (wrap) wrap.classList.add('compact');
    afterEl.innerHTML = `
      ${blobUrl ? `<div class="card player"><audio id="audio" controls src="${blobUrl}"></audio></div>` : `<p class="tiny center">ما تسجلش الصوت، غير الكلام اللي سمعت.</p>`}
      <div class="field">
        <label class="label" for="tr">شنو سمعت منك</label>
        <textarea id="tr" class="en" dir="ltr" rows="4" placeholder="Type what you said...">${esc(transcript)}</textarea>
        <p class="tiny">إلا كان شي كلمة غالطة، صلحها بيدك قبل ما نصححو. هادشي كيعاون التصحيح يبقى دقيق.</p>
      </div>
      <div class="cta">
        <button class="btn primary big" id="correctBtn">صحح ليا</button>
        <div class="row-btns">
          ${blob && hasKey() && S.settings.provider === 'gemini' ? `<button class="btn ghost" id="listenBtn">خلي الموديل يسمع</button>` : ''}
          <button class="btn ghost" id="againBtn">عاود سجل</button>
        </div>
      </div>`;

    root.querySelector('#correctBtn').addEventListener('click', () => {
      const text = root.querySelector('#tr').value.trim();
      if (!text) { toast('كتب اللي قلتي، ولا عاود سجل.'); return; }
      runCorrection(text);
    });
    const again = root.querySelector('#againBtn');
    if (again) again.addEventListener('click', () => { afterEl.innerHTML = ''; if (wrap) wrap.classList.remove('compact'); startRecording(); });
    const listen = root.querySelector('#listenBtn');
    if (listen) listen.addEventListener('click', () => runAudioTranscript());
  }

  async function runAudioTranscript() {
    if (!blob) return;
    const btn = root.querySelector('#listenBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'كنسمع...'; }
    errEl.innerHTML = '';
    try {
      const text = await api.transcribeAudio({
        provider: S.settings.provider, key: providerKey(), model: providerModel(), blob
      });
      const ta = root.querySelector('#tr');
      if (ta) ta.value = text;
      toast('هذا اللي سمعت منك. تحقق منو قبل التصحيح.');
    } catch (e) {
      errEl.innerHTML = `<div class="card error"><p>${esc(api.friendlyError(e))}</p></div>`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'خلي الموديل يسمع'; }
    }
  }

  async function runCorrection(transcript) {
    if (busy) return;
    if (!hasKey()) {
      errEl.innerHTML = `<div class="card error"><p>خاصك مفتاح مجاني باش نصصح ليك. دوس هنا باش تحطو فالإعدادات.</p><button class="btn primary" id="toSet">الإعدادات</button></div>`;
      const b = root.querySelector('#toSet');
      if (b) b.addEventListener('click', () => go('settings'));
      return;
    }
    busy = true;
    const btn = root.querySelector('#correctBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'كنصحح...'; }
    errEl.innerHTML = `<div class="card working"><span class="dot"></span><span class="dot"></span><span class="dot"></span><p>كنصحح الجملة ديالك...</p></div>`;
    try {
      const correction = await api.correct({
        provider: S.settings.provider, key: providerKey(), model: providerModel(),
        prompt: p.en, transcript
      });
      const id = newId();
      const t = dayKey();
      const session = {
        id, date: t, promptEn: p.en, promptHint: p.hint, transcript,
        correction, hasAudio: !!blob, createdAt: nowIso()
      };
      S.sessions.push(session);
      S.days[t] = { sessions: ((S.days[t] && S.days[t].sessions) || 0) + 1 };
      const added = addMistakes(correction, id);
      session.addedMistakes = added;
      persist();
      if (blob) await putAudio(id, blob);
      errEl.innerHTML = '';
      go('card', { id });
    } catch (e) {
      errEl.innerHTML = `<div class="card error"><p>${esc(api.friendlyError(e))}</p><button class="btn ghost" id="retry">عاود جرب</button></div>`;
      const r = root.querySelector('#retry');
      if (r) r.addEventListener('click', () => { errEl.innerHTML = ''; runCorrection(transcript); });
      const b2 = root.querySelector('#correctBtn');
      if (b2) { b2.disabled = false; b2.textContent = 'صحح ليا'; }
    } finally {
      busy = false;
    }
  }

  recBtn.addEventListener('click', () => { recording ? stopRecording() : startRecording(); });

  return function cleanup() {
    cancelAnimationFrame(raf);
    if (recognizer) { try { recognizer.stop(); } catch (e) {} }
    if (recorder) recorder.cancel();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  };
}

/* --------------------------------- card -------------------------------- */

function viewCard(root, params) {
  const id = params.get('id');
  const session = S.sessions.find((s) => s.id === id) || S.sessions[S.sessions.length - 1];
  if (!session) {
    root.innerHTML = `<section class="screen"><div class="card empty"><p>ما لقيتش هاد التصحيح.</p></div><div class="cta"><button class="btn primary big" data-go="today">رجع لليوم</button></div></section>`;
    root.querySelector('[data-go]').addEventListener('click', () => go('today'));
    return;
  }
  const c = session.correction;
  const verdictLabel = c.verdict === 'good' ? 'بلا غلطات' : c.verdict === 'needs_work' ? 'خاصك تعاود' : 'شوية ديال الغلطات';

  root.innerHTML = `
  <section class="screen">
    <div class="card verdict-card ${esc(c.verdict)}">
      <div class="verdict-top">
        <span class="badge ${esc(c.verdict)}">${esc(verdictLabel)}</span>
        <span class="tiny">${esc(fmtArabicDate(new Date(session.createdAt)))}</span>
      </div>
      <div class="label">الجملة الصحيحة</div>
      <p class="en corrected">${esc(c.corrected)}</p>
    </div>

    ${session.transcript ? `
    <div class="card quiet">
      <div class="label">اللي قلتي</div>
      <p class="en said" dir="ltr">${esc(session.transcript)}</p>
    </div>` : ''}

    ${c.notes.length ? `
    <div class="card">
      <div class="label">شنو كان غالط</div>
      <div class="notes">
        ${c.notes.map((n) => `
          <div class="note">
            <div class="fix">
              ${n.wrong ? `<span class="fixline wrong"><span class="mk">✗</span><span class="en-inline" dir="ltr">${esc(n.wrong)}</span></span>` : ''}
              <span class="fixline right"><span class="mk">✓</span><span class="en-inline" dir="ltr">${esc(n.right)}</span></span>
            </div>
            <p class="why">${esc(n.why)}</p>
          </div>`).join('')}
      </div>
    </div>` : `
    <div class="card">
      <div class="label">شنو كان غالط</div>
      <p class="plain">والو. الجملة كانت مزيانة من الأول.</p>
    </div>`}

    ${c.natural.text ? `
    <div class="card">
      <div class="label">طريقة أحسن باش تقولها</div>
      <p class="en natural" dir="ltr">${esc(c.natural.text)}</p>
      ${c.natural.why ? `<p class="why">${esc(c.natural.why)}</p>` : ''}
    </div>` : ''}

    ${c.misheard.length ? `
    <div class="card">
      <div class="label">كلمات ما سمعتهاش مزيان</div>
      <p class="tiny mb">هاذي كتعاونا نعرفو النطق: الميكرو سمع كلمة، ويمكن نتا قلتي وحدة أخرى.</p>
      <div class="notes">
        ${c.misheard.map((m) => `
          <div class="note">
            <div class="fix">
              <span class="fixline wrong"><span class="mk">✗</span><span class="en-inline" dir="ltr">${esc(m.heard)}</span></span>
              <span class="fixline right"><span class="mk">✓</span><span class="en-inline" dir="ltr">${esc(m.maybe)}</span></span>
            </div>
            ${m.note ? `<p class="why">${esc(m.note)}</p>` : ''}
          </div>`).join('')}
      </div>
    </div>` : ''}

    ${c.praise ? `<p class="praise">${esc(c.praise)}</p>` : ''}
    ${session.addedMistakes ? `<p class="tiny center">زدت ${session.addedMistakes} ${plural(session.addedMistakes, 'غلطة', 'غلطتين', 'غلطات', 'غلطة')} للليستة اللي غادي تعاودهم.</p>` : ''}

    <div class="cta">
      <button class="btn primary big" data-go="today">صافي، سجلتها</button>
      <div class="row-btns">
        ${session.hasAudio ? `<button class="btn ghost" id="playBtn">سمع التسجيل</button>` : ''}
        <button class="btn ghost" data-go="record">عاود سجل</button>
      </div>
    </div>
    <div id="playerSlot"></div>
  </section>`;

  root.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  const play = root.querySelector('#playBtn');
  if (play) {
    play.addEventListener('click', async () => {
      const slot = root.querySelector('#playerSlot');
      const b = await getAudio(session.id);
      if (!b) { toast('التسجيل ما بقاش فالجهاز.'); return; }
      const url = URL.createObjectURL(b);
      slot.innerHTML = `<div class="card player"><audio controls autoplay src="${url}"></audio></div>`;
    });
  }
}

/* ------------------------------- mistakes ------------------------------ */

function viewMistakes(root, params) {
  const queue = mistakeQueue();
  if (!queue.length) {
    root.innerHTML = `
    <section class="screen">
      <div class="card empty">
        <div class="label">غلطاتك</div>
        <p class="plain">ما عندك حتى غلطة باش تعاودها دابا. منين نصححو تسجيل، الغلطات كيدخلو هنا.</p>
      </div>
      <div class="cta"><button class="btn primary big" id="toToday">دخل لسؤال اليوم</button></div>
    </section>`;
    root.querySelector('#toToday').addEventListener('click', () => go('today'));
    return;
  }

  const items = queue.map((m) => ({ ...m }));
  const results = items.map(() => null);
  let index = 0;
  let recorder = null;
  let recognizer = null;
  let raf = 0;
  let recording = false;
  let phase = 'run'; // run | checking | done

  root.innerHTML = `<section class="screen" id="revScreen"></section>`;
  const screen = root.querySelector('#revScreen');

  function header() {
    const done = results.filter((r) => r).length;
    return `
      <div class="progressline">
        <div class="progressbar"><span style="width:${(done / items.length) * 100}%"></span></div>
        <span class="tiny">${done} من ${items.length}</span>
      </div>`;
  }

  function renderItem() {
    if (index >= items.length) { runCheck(); return; }
    const m = items[index];
    screen.innerHTML = `
      ${header()}
      <div class="card target-card">
        <div class="label">عاود قول هاد الجملة</div>
        <p class="en target">${esc(m.target)}</p>
        ${m.note ? `<p class="why">${esc(m.note)}</p>` : ''}
      </div>
      <div class="recwrap small">
        <div class="timer" id="timer">0:00</div>
        <button class="rec" id="recBtn" aria-label="سجل"><span class="rec-core"></span><span class="rec-ring"></span></button>
        <div class="rechint" id="rechint">دوس واهضر</div>
      </div>
      <div class="error-slot" id="err"></div>
      <div class="cta">
        <button class="btn ghost" id="skipBtn">دوز هاد الوحدة</button>
      </div>`;

    const recBtn = screen.querySelector('#recBtn');
    const timerEl = screen.querySelector('#timer');
    const hintEl = screen.querySelector('#rechint');
    const errEl = screen.querySelector('#err');
    screen.querySelector('#skipBtn').addEventListener('click', () => {
      results[index] = { ok: false, skipped: true, note: '' };
      index++;
      renderItem();
    });

    recBtn.addEventListener('click', () => { recording ? stopIt() : startIt(); });

    async function startIt() {
      if (recording) return;
      recording = true;
      recBtn.classList.add('on');
      hintEl.textContent = 'كنسمع...';
      timerEl.textContent = '0:00';
      errEl.innerHTML = '';
      if (SpeechRecognizer.supported()) {
        recognizer = new SpeechRecognizer({ lang: 'en-US' });
        try { recognizer.start(); } catch (e) { recognizer = null; }
      }
      try {
        recorder = new Recorder();
        await recorder.start();
      } catch (e) {
        recording = false;
        recBtn.classList.remove('on');
        hintEl.textContent = 'دوس واهضر';
        errEl.innerHTML = `<div class="card error"><p>ما قدرتش نفتح المايكرو. تحقق من الإذن ديال المايكرو.</p></div>`;
        return;
      }
      const tick = () => {
        if (!recording || !recorder) return;
        const ms = recorder.elapsedMs;
        timerEl.textContent = `${Math.floor(ms / 1000)}s`;
        if (ms >= MAX_REVIEW_MS) { stopIt(); return; }
        raf = requestAnimationFrame(tick);
      };
      tick();
    }

    async function stopIt() {
      if (!recording) return;
      recording = false;
      cancelAnimationFrame(raf);
      recBtn.classList.remove('on');
      hintEl.textContent = 'كنشوف...';
      let transcript = '';
      if (recognizer) { try { transcript = await recognizer.stop(); } catch (e) {} recognizer = null; }
      if (recorder) { try { await recorder.stop(); } catch (e) {} recorder = null; }
      if (!transcript && SpeechRecognizer.supported()) {
        // Nothing heard: let him type it instead of losing the item.
        const typed = window.prompt('ما سمعتش والو. كتب اللي قلتي:');
        transcript = (typed || '').trim();
      }
      items[index].transcript = transcript;
      items[index].reps = (items[index].reps || 0) + 1;
      index++;
      renderItem();
    }
  }

  async function runCheck() {
    phase = 'checking';
    screen.innerHTML = `
      ${header()}
      <div class="card working"><span class="dot"></span><span class="dot"></span><span class="dot"></span><p>كنشوف واش قلتيهم مزيان...</p></div>`;

    const local = items.map((it) => {
      const a = mistakeKey(it.target);
      const b = mistakeKey(it.transcript || '');
      if (!b) return { i: 0, ok: false, note: 'ما سمعتش والو. عاودها المرة الجاية.' };
      const same = a === b;
      return { i: 0, ok: same, note: '' };
    });

    let out = local;
    if (hasKey() && items.some((it) => it.transcript)) {
      try {
        const apiOut = await api.checkReview({
          provider: S.settings.provider, key: providerKey(), model: providerModel(),
          items: items.map((it) => ({ target: it.target, transcript: it.transcript || '' }))
        });
        out = items.map((it, i) => {
          const found = apiOut.find((r) => r.i === i);
          return found || local[i];
        });
      } catch (e) {
        out = local;
      }
    }

    // Update the stored mistakes.
    let passed = 0;
    items.forEach((it, i) => {
      const m = S.mistakes.find((x) => x.id === it.id);
      const res = out[i] || { ok: false, note: '' };
      results[i] = res;
      if (m) {
        m.lastSeenAt = nowIso();
        m.reps = (m.reps || 0) + 1;
        if (res.ok) {
          m.passes = (m.passes || 0) + 1;
          passed++;
          if (m.passes >= PASSES_TO_RETIRE) m.retired = true;
        }
      }
    });
    S.reviews.push({ id: newId(), date: dayKey(), count: items.length, passed, createdAt: nowIso() });
    persist();
    renderResults(passed);
  }

  function renderResults(passed) {
    screen.innerHTML = `
      <div class="card verdict-card">
        <div class="label">النتيجة</div>
        <p class="big-count">${passed} من ${items.length}</p>
        <p class="plain">${passed === items.length ? 'كلشي مزيان. هادو غادي يطلعو من الليستة من بعد مرة أخرى.' : 'اللي ما مشاوش مزيان غادي يعاودو يجيو فالجلسة الجاية.'}</p>
      </div>
      <div class="card">
        <div class="label">واحد بواحد</div>
        <div class="notes">
          ${items.map((it, i) => {
            const r = results[i] || {};
            return `<div class="note">
              <div class="resline">
                <span class="tick ${r.ok ? 'ok' : 'no'}">${r.ok ? '✓' : '×'}</span>
                <span class="en resline-text" dir="ltr">${esc(it.target)}</span>
              </div>
              ${r.note ? `<p class="why">${esc(r.note)}</p>` : ''}
            </div>`;
          }).join('')}
        </div>
      </div>
      <div class="cta">
        <button class="btn primary big" data-go="record">دخل لسؤال اليوم</button>
        <button class="btn ghost" data-go="today">رجع للبداية</button>
      </div>`;
    screen.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  }

  renderItem();

  return function cleanup() {
    cancelAnimationFrame(raf);
    if (recognizer) { try { recognizer.stop(); } catch (e) {} }
    if (recorder) recorder.cancel();
  };
}

/* ------------------------------- progress ------------------------------ */

function viewProgress(root) {
  const streak = computeStreak(S.days);
  const days = totalPracticeDays(S.days);
  const sessions = S.sessions.length;
  const retired = S.mistakes.filter((m) => m.retired).length;
  const activeMistakes = S.mistakes.filter((m) => !m.retired).length;

  const start = S.createdAt;
  const today = dayKey();
  const cells = [];
  for (let i = 0; i < 210; i++) {
    const d = addDays(start, i);
    const info = S.days[d];
    const done = !!(info && info.sessions > 0);
    const isToday = d === today;
    const future = d > today;
    cells.push(`<span class="cell ${done ? 'done' : ''} ${isToday ? 'today' : ''} ${future ? 'future' : ''}" title="${esc(d)}"></span>`);
  }

  const rows = [];
  for (let w = 0; w < 30; w++) {
    const label = [0, 4, 9, 14, 19, 24, 29].includes(w) ? `${w + 1}` : '';
    rows.push(`<div class="wrow"><span class="wlabel">${label}</span>${cells.slice(w * 7, w * 7 + 7).join('')}</div>`);
  }

  root.innerHTML = `
  <section class="screen">
    <div class="hero">
      <div class="hero-num">${streak}</div>
      <div class="hero-label">${streakLabel(streak)}</div>
    </div>

    <div class="tiles">
      <div class="tile"><span class="tile-num">${days}</span><span class="tile-label">أيام تمرين</span></div>
      <div class="tile"><span class="tile-num">${sessions}</span><span class="tile-label">تسجيلات</span></div>
      <div class="tile"><span class="tile-num">${retired}</span><span class="tile-label">غلطات تعلمتها</span></div>
    </div>

    ${activeMistakes ? `<p class="tiny center">باقي عندك ${activeMistakes} ${plural(activeMistakes, 'غلطة', 'غلطتين', 'غلطات', 'غلطة')} فطريق التعلم. كل جملة كتعاودها جوج مرات مزيان كتخرج من الليستة.</p>` : ''}

    <div class="card grid-card">
      <div class="label">30 أسبوع</div>
      <div class="grid">
        ${rows.join('')}
      </div>
      <div class="legend"><span class="cell done"></span><span class="tiny">نهار تمرين</span><span class="cell today"></span><span class="tiny">اليوم</span></div>
    </div>
  </section>`;
}

/* ------------------------------- settings ------------------------------ */

function viewSettings(root) {
  const provider = S.settings.provider;
  const P = api.PROVIDERS[provider];
  const key = providerKey();
  const model = providerModel();

  root.innerHTML = `
  <section class="screen">
    <div class="card">
      <div class="label">المفتاح</div>
      <p class="plain">التصحيح كيتم بموديل مجاني. المفتاح ديالك كيتخزن غير فهاد التيليفون، وما كيتصيفطش لحتى شي سيرفر آخر.</p>

      <div class="seg">
        <button class="seg-btn ${provider === 'gemini' ? 'on' : ''}" data-p="gemini">Google Gemini</button>
        <button class="seg-btn ${provider === 'groq' ? 'on' : ''}" data-p="groq">Groq</button>
      </div>
      <p class="tiny">${esc(P.sub)}. <a href="${P.keysUrl}" target="_blank" rel="noopener">جيب المفتاح من هنا</a></p>

      <div class="field">
        <label class="label" for="key">المفتاح ديال ${esc(P.label)}</label>
        <input id="key" class="mono" dir="ltr" type="password" autocomplete="off" spellcheck="false" placeholder="paste your key here" value="${esc(key)}">
      </div>

      <div class="field">
        <label class="label" for="model">الموديل</label>
        <input id="model" class="mono" type="text" dir="ltr" list="modelList" autocomplete="off" spellcheck="false" placeholder="press the button below" value="${esc(model)}">
        <datalist id="modelList"></datalist>
      </div>

      <button class="btn primary" id="testBtn">جرب المفتاح وجيب الموديلات</button>
      <div id="status" class="status"></div>
    </div>

    <div class="card">
      <div class="label">البيانات</div>
      <p class="plain">كلشي (التسجيلات، التصحيحات، الغلطات) كيتسجل غير فهاد الجهاز. ما كاين حتى شي سيرفر، حتى شي تتبع.</p>
      <div class="row-btns">
        <button class="btn ghost" id="exportBtn">صدّر البيانات</button>
        <button class="btn ghost danger" id="wipeBtn">حيد كلشي</button>
      </div>
    </div>

    <div class="card quiet">
      <div class="label">على التطبيق</div>
      <p class="tiny">هضر — أداة شخصية ديال تدريب النطق. سؤال كل نهار، تسجيل، تصحيح، وغلطات كتعاودهم حتى يتعلمو. النسخة 1.</p>
    </div>
  </section>`;

  const keyInput = root.querySelector('#key');
  const modelInput = root.querySelector('#model');
  const statusEl = root.querySelector('#status');
  const listEl = root.querySelector('#modelList');

  function saveKey(v) {
    if (provider === 'gemini') S.settings.geminiKey = v; else S.settings.groqKey = v;
    persist();
  }
  function saveModel(v) {
    if (provider === 'gemini') S.settings.geminiModel = v; else S.settings.groqModel = v;
    persist();
  }

  keyInput.addEventListener('input', () => saveKey(keyInput.value.trim()));
  modelInput.addEventListener('input', () => saveModel(modelInput.value.trim()));

  root.querySelectorAll('.seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      S.settings.provider = b.dataset.p;
      persist();
      render();
    });
  });

  root.querySelector('#testBtn').addEventListener('click', async () => {
    const k = keyInput.value.trim();
    if (!k) { statusEl.innerHTML = `<span class="bad">حط المفتاح الأول.</span>`; return; }
    saveKey(k);
    statusEl.innerHTML = `<span class="muted">كنجرب...</span>`;
    try {
      const models = await api.listModels({ provider, key: k });
      if (!models.length) {
        statusEl.innerHTML = `<span class="bad">المفتاح خدام، ولكن ما لقيتش حتى موديل كيدير التوليد. جرب حساب آخر.</span>`;
        return;
      }
      listEl.innerHTML = models.slice(0, 40).map((m) => `<option value="${esc(m)}"></option>`).join('');
      if (!modelInput.value.trim() || !models.includes(modelInput.value.trim())) {
        modelInput.value = models[0];
        saveModel(models[0]);
      }
      statusEl.innerHTML = `<span class="ok">المفتاح خدام ✓</span> <span class="muted">لقيت ${models.length} موديل. الموديل المختار: <span dir="ltr">${esc(modelInput.value)}</span></span>`;
    } catch (e) {
      statusEl.innerHTML = `<span class="bad">${esc(api.friendlyError(e))}</span>`;
    }
  });

  root.querySelector('#exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `hdar-backup-${dayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });

  root.querySelector('#wipeBtn').addEventListener('click', async () => {
    const ok = window.confirm('غادي يتحيد كلشي: التسجيلات، التصحيحات، الغلطات، والمفتاح. متأكد؟');
    if (!ok) return;
    resetState();
    await clearAudio();
    S = loadState();
    go('today');
    render();
  });
}

/* --------------------------------- boot -------------------------------- */

window.addEventListener('hashchange', render);
if (!location.hash) location.replace('#/today');
render();
