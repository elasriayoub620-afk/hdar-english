// Model calls. Two free providers, one key each, pasted by the user and kept on the device.

export const PROVIDERS = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    sub: 'مجاني من Google AI Studio',
    keysUrl: 'https://aistudio.google.com/apikey',
    keysLabel: 'جيب مفتاح مجاني من Google AI Studio'
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    sub: 'مجاني، بلا كارط بنكية',
    keysUrl: 'https://console.groq.com/keys',
    keysLabel: 'جيب مفتاح مجاني من Groq'
  }
};

export class ApiError extends Error {
  constructor(status, data, provider) {
    super('api-error');
    this.status = status;
    this.data = data;
    this.provider = provider;
    this.raw = data ? JSON.stringify(data).slice(0, 600) : '';
  }
}

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */

const DARIJA_RULES = `LANGUAGE RULES, absolute:
- Every explanatory field (fields whose name ends in _darija) MUST be Moroccan Darija (الدارجة المغربية) written in Arabic script.
- Never Modern Standard Arabic. Never French. Never a full English sentence in those fields.
- English may appear inside a Darija field only as the exact English word or phrase being talked about, written in Latin script.
- Write Darija the way people actually speak it in Casablanca and Marrakech: واخا، دابا، بزاف، مزيان، خاصك، حيت، ديال، كاين، ماشي، غير، علاش، كيفاش، شنو، فين، شكون، واش، خصك، كتوصل.
- Keep each Darija explanation to one short sentence a tired person can read on a phone.
Register examples you must match:
  "خاصك تقول went حيت كتهضر على البارح، و go غير على الحاضر."
  "كنقولو in the morning، ماشي at the morning."
  "مزيان بزاف، غير شد عليك الـ past tense."`;

export const CORRECTION_SYSTEM = `You are an English speaking coach for Ayoub: a 30-year-old Moroccan man in Marrakech, about A2+/B1, working towards B2. He answers one speaking question a day out loud; his phone transcribes it and you correct the transcript.

You get the daily question and the speech-recognition transcript of his answer.

Do this:
1. "corrected": his own answer, corrected. Keep his words, his ideas, his level and his length. Fix grammar, tense, word order, articles, prepositions and wrong word choice. Do not upgrade it into a different, fancier answer and do not add ideas he did not say. If it was already correct, repeat it as it is.
2. "notes": the real mistakes you fixed, one per item, maximum 4. Each item: "wrong" (the piece as he said it, short), "right" (the corrected piece), "why_darija" (why, in Darija). Skip capitalisation, punctuation and spacing. If there is nothing to fix, use an empty array.
3. "natural": one more natural way to say the same thing at B1/B2 level: "text" in English and "why_darija" explaining in Darija why it sounds better.
4. "misheard": words the recogniser probably heard wrong. Only when the transcript word does not fit and you can guess what he actually meant. Each item: "heard", "maybe", "note_darija". This is his pronunciation signal, so do not put grammar mistakes here. Empty array if none.
5. "praise_darija": one short encouraging line in Darija.
6. "verdict": "good" if nothing important to fix, "small_fixes" if some mistakes, "needs_work" if the answer was hard to follow.

${DARIJA_RULES}

Return JSON only, with exactly these keys: corrected, verdict, notes, natural, misheard, praise_darija.`;

export const CORRECTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    corrected: { type: 'STRING' },
    verdict: { type: 'STRING', enum: ['good', 'small_fixes', 'needs_work'] },
    notes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          wrong: { type: 'STRING' },
          right: { type: 'STRING' },
          why_darija: { type: 'STRING' }
        },
        required: ['wrong', 'right', 'why_darija']
      }
    },
    natural: {
      type: 'OBJECT',
      properties: { text: { type: 'STRING' }, why_darija: { type: 'STRING' } },
      required: ['text', 'why_darija']
    },
    misheard: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          heard: { type: 'STRING' },
          maybe: { type: 'STRING' },
          note_darija: { type: 'STRING' }
        },
        required: ['heard', 'maybe', 'note_darija']
      }
    },
    praise_darija: { type: 'STRING' }
  },
  required: ['corrected', 'verdict', 'notes', 'natural', 'misheard', 'praise_darija']
};

export const REVIEW_SYSTEM = `You check whether Ayoub said an English sentence correctly when repeating it out loud.
For each item you get "target" (the sentence he must say) and "heard" (what his phone transcribed).
Decide if what was heard is the same sentence with no important error.
Ignore: missing final punctuation, capitalisation, filler words like "um" or "eh", and a recogniser slip that clearly matches the target word (a name, or "gonna" for "going to").
Count as wrong: a missing word, wrong tense, wrong word order, or a different word that changes the meaning.
Return one result per item, same order, with its index "i".
"note_darija": if it was right, one short encouraging line in Darija; if not, the one thing to fix, in Darija, quoting the English words.
${DARIJA_RULES}
Return JSON only: {"results":[{"i":0,"ok":true,"note_darija":"..."}]}`;

export const REVIEW_SCHEMA = {
  type: 'OBJECT',
  properties: {
    results: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { i: { type: 'INTEGER' }, ok: { type: 'BOOLEAN' }, note_darija: { type: 'STRING' } },
        required: ['i', 'ok', 'note_darija']
      }
    }
  },
  required: ['results']
};

export const TRANSCRIBE_SYSTEM = `Transcribe this audio in English, word for word.
The speaker is a Moroccan man practising English at A2/B1 level, so the English is not perfect.
Write exactly what he says, mistakes included. Do not correct, translate, summarise or explain anything.
Return only the transcript text.`;

/* ------------------------------------------------------------------ */
/* Gemini                                                              */
/* ------------------------------------------------------------------ */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function geminiCall({ key, model, system, user, schema, audio, temperature = 0.35 }) {
  const parts = [];
  if (audio) parts.push({ inlineData: audio });
  parts.push({ text: user });
  const gen = { temperature, maxOutputTokens: 2048 };
  if (schema) {
    gen.responseMimeType = 'application/json';
    gen.responseSchema = schema;
  }
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: gen
  };
  const url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const res = await doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, 'gemini');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data, 'gemini');
  return data;
}

function geminiText(data) {
  const cand = (data.candidates || [])[0];
  if (!cand) {
    const blocked = data.promptFeedback && data.promptFeedback.blockReason;
    const err = new ApiError(200, { blocked }, 'gemini');
    err.empty = true;
    throw err;
  }
  const parts = (cand.content && cand.content.parts) || [];
  return parts.map((p) => p.text || '').join('').trim();
}

export async function listModels({ provider, key }) {
  if (provider === 'gemini') {
    const res = await doFetch(`${GEMINI_BASE}/models?pageSize=200&key=${encodeURIComponent(key)}`, {}, 'gemini');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data, 'gemini');
    const names = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    return rankGemini(names);
  }
  const res = await doFetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${key}` }
  }, 'groq');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data, 'groq');
  const ids = (data.data || []).map((m) => m.id).filter(Boolean);
  return rankGroq(ids);
}

function rankGemini(names) {
  const bad = /embedding|aqa|tts|image|veo|imagen|live|audio|computer|robotics|learnlm/i;
  const score = (n) => {
    let s = 0;
    if (bad.test(n)) return -99;
    if (/flash/i.test(n)) s += 4;
    if (/pro/i.test(n)) s += 2;
    if (/lite/i.test(n)) s -= 2;
    if (/thinking/i.test(n)) s -= 1;
    if (/preview|exp/i.test(n)) s -= 1;
    return s;
  };
  return names
    .map((n) => ({ n, s: score(n) }))
    .filter((x) => x.s > -50)
    .sort((a, b) => b.s - a.s || (a.n < b.n ? 1 : -1))
    .map((x) => x.n);
}

function rankGroq(ids) {
  const bad = /whisper|tts|guard|embed|playai|compound|prompt-guard/i;
  const score = (n) => {
    let s = 0;
    if (bad.test(n)) return -99;
    if (/120b|70b|versatile|gpt-oss/i.test(n)) s += 3;
    if (/llama|qwen|kimi|gpt/i.test(n)) s += 1;
    if (/8b|instant|lite|small|mini/i.test(n)) s -= 2;
    return s;
  };
  return ids
    .map((n) => ({ n, s: score(n) }))
    .filter((x) => x.s > -50)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.n);
}

/* ------------------------------------------------------------------ */
/* Groq                                                                */
/* ------------------------------------------------------------------ */

async function groqChat({ key, model, system, user, json = true, temperature = 0.35 }) {
  const body = {
    model,
    temperature,
    max_tokens: 1600,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  };
  if (json) body.response_format = { type: 'json_object' };
  const res = await doFetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body)
  }, 'groq');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data, 'groq');
  const msg = ((data.choices || [])[0] || {}).message || {};
  return String(msg.content || '').trim();
}

async function doFetch(url, opts, provider) {
  try {
    return await fetch(url, opts);
  } catch (e) {
    const err = new ApiError(0, { message: String(e && e.message) }, provider);
    err.network = true;
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export async function correct({ provider, key, model, prompt, transcript }) {
  const user = `Daily question: ${prompt}\n\nWhat he said (phone transcript, may contain recognition errors):\n"${transcript}"`;
  let raw;
  if (provider === 'gemini') {
    let data;
    try {
      data = await geminiCall({ key, model, system: CORRECTION_SYSTEM, user, schema: CORRECTION_SCHEMA });
    } catch (e) {
      // Some models do not support structured output; retry once without the schema.
      if (e instanceof ApiError && e.status === 400 && !e.network) {
        data = await geminiCall({ key, model, system: CORRECTION_SYSTEM, user, schema: null });
      } else throw e;
    }
    raw = geminiText(data);
  } else {
    raw = await groqChat({ key, model, system: CORRECTION_SYSTEM, user });
  }
  const parsed = extractJson(raw);
  if (!parsed) {
    const err = new ApiError(200, { message: 'unparsable', raw }, provider);
    err.unparsable = true;
    throw err;
  }
  return normalizeCorrection(parsed);
}

export async function checkReview({ provider, key, model, items }) {
  const list = items.map((it, i) => ({ i, target: it.target, heard: it.transcript })).slice(0, 6);
  const user = `Sentences to check, as JSON:\n${JSON.stringify(list)}`;
  let raw;
  if (provider === 'gemini') {
    let data;
    try {
      data = await geminiCall({ key, model, system: REVIEW_SYSTEM, user, schema: REVIEW_SCHEMA, temperature: 0.1 });
    } catch (e) {
      if (e instanceof ApiError && e.status === 400 && !e.network) {
        data = await geminiCall({ key, model, system: REVIEW_SYSTEM, user, schema: null, temperature: 0.1 });
      } else throw e;
    }
    raw = geminiText(data);
  } else {
    raw = await groqChat({ key, model, system: REVIEW_SYSTEM, user, temperature: 0.1 });
  }
  const parsed = extractJson(raw);
  if (!parsed || !Array.isArray(parsed.results)) {
    const err = new ApiError(200, { message: 'unparsable', raw }, provider);
    err.unparsable = true;
    throw err;
  }
  return parsed.results.map((r) => ({
    i: Number(r.i),
    ok: !!r.ok,
    note: String(r.note_darija || '').trim()
  }));
}

export async function transcribeAudio({ provider, key, model, blob }) {
  if (provider === 'gemini') {
    const { blobToWavBase64 } = await import('./speech.js');
    const b64 = await blobToWavBase64(blob);
    const data = await geminiCall({
      key,
      model,
      system: TRANSCRIBE_SYSTEM,
      user: 'Transcribe this recording.',
      audio: { mimeType: 'audio/wav', data: b64 },
      temperature: 0.1
    });
    return geminiText(data).replace(/^["“]|["”]$/g, '').trim();
  }
  // Groq: the whisper endpoint takes the recorded file directly.
  const audioModel = await whisperModel(key);
  if (!audioModel) {
    const err = new ApiError(404, { message: 'no-audio-model' }, 'groq');
    err.noAudioModel = true;
    throw err;
  }
  const form = new FormData();
  const ext = (blob.type || '').includes('mp4') ? 'mp4' : 'webm';
  form.append('file', blob, `clip.${ext}`);
  form.append('model', audioModel);
  form.append('language', 'en');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const res = await doFetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form
  }, 'groq');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data, 'groq');
  return String(data.text || '').trim();
}

async function whisperModel(key) {
  const res = await doFetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${key}` }
  }, 'groq').catch(() => null);
  if (!res || !res.ok) return '';
  const data = await res.json().catch(() => ({}));
  const found = (data.data || []).map((m) => m.id).find((id) => /whisper/i.test(id));
  return found || '';
}

export function extractJson(text) {
  if (!text) return null;
  const clean = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(clean); } catch (e) {}
  const first = clean.indexOf('{');
  const last = clean.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const slice = clean.slice(first, last + 1);
    try { return JSON.parse(slice); } catch (e) {}
    try { return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')); } catch (e) {}
  }
  return null;
}

function s(v) { return typeof v === 'string' ? v.trim() : ''; }

export function normalizeCorrection(raw) {
  const verdict = ['good', 'small_fixes', 'needs_work'].includes(raw.verdict) ? raw.verdict : 'small_fixes';
  const notes = (Array.isArray(raw.notes) ? raw.notes : [])
    .map((n) => ({ wrong: s(n && n.wrong), right: s(n && n.right), why: s(n && n.why_darija) }))
    .filter((n) => n.right || n.wrong)
    .slice(0, 4);
  const natural = {
    text: s(raw.natural && raw.natural.text),
    why: s(raw.natural && raw.natural.why_darija)
  };
  const misheard = (Array.isArray(raw.misheard) ? raw.misheard : [])
    .map((m) => ({ heard: s(m && m.heard), maybe: s(m && m.maybe), note: s(m && m.note_darija) }))
    .filter((m) => m.heard)
    .slice(0, 5);
  return { corrected: s(raw.corrected), verdict, notes, natural, misheard, praise: s(raw.praise_darija) };
}

/* Turn any failure into one short Darija line for the card. */
export function friendlyError(e) {
  if (!e) return 'وقع شي مشكل. عاود جرب.';
  if (e.name === 'TypeError' && /fetch|network/i.test(e.message || '')) {
    return 'ما كاينش اتصال بالأنترنت. تحقق من الكونيكسيون وعاود.';
  }
  if (e.network) return 'ما قدرتش نوصل للموديل. تحقق من الكونيكسيون وعاود.';
  if (e.unparsable) return 'الموديل رجع جواب ما فهمتوش. عاود جرب، إلا تعاود خاصك تبدل الموديل من الإعدادات.';
  if (e.empty) return 'الموديل ما رجعش شي جواب. عاود جرب.';
  if (e.noAudioModel) return 'ما لقيتش موديل ديال الصوت فهاد الحساب. كتب اللي قلتي بيدك.';
  const msg = String((e.data && (e.data.error && (e.data.error.message || e.data.error.status)) || (e.data && e.data.message)) || '');
  const p = e.provider;
  if (e.status === 400 && /API key not valid|API_KEY_INVALID/i.test(msg)) {
    return 'المفتاح ماشي صحيح. عاود كوبي المفتاح كامل من عندهم.';
  }
  if (e.status === 400 && /free tier is not available/i.test(msg)) {
    return 'هاد الحساب ما عندوش free tier فالمغرب. جرب Groq من الإعدادات (مجاني وبلا كارط).';
  }
  if (e.status === 400 && /location is not supported/i.test(msg)) {
    return 'Google ما كتخدمش فالمغرب على هاد الحساب. جرب Groq من الإعدادات.';
  }
  if (e.status === 401) return p === 'groq' ? 'المفتاح ماشي صحيح ولا تحيد. عاود جيب واحد جديد من Groq.' : 'المفتاح ماشي صحيح.';
  if (e.status === 403) {
    return p === 'groq'
      ? 'Groq رفضات المفتاح. تأكد منو ولا جيب واحد جديد.'
      : 'Google رفضات المفتاح. يمكن الحساب خاصو التحقق، ولا المفتاح مسدود. جرب مفتاح جديد من مشروع جديد.';
  }
  if (e.status === 404) return 'هاد الموديل ما كاينش ولا تحيد. اختار موديل آخر من الإعدادات.';
  if (e.status === 429) return 'وصلتي للحد المجاني. تسنى شوية وعاود (ولا غدا إلا بقى نفس الشي).';
  if (e.status === 400 && /model_decommissioned|does not exist|invalid model/i.test(msg)) {
    return 'هاد الموديل ما بقاش خدام. اختار واحد آخر من الإعدادات.';
  }
  if (e.status >= 500) return 'السيرفر ديال الموديل واقع دابا. عاود من بعد شوية.';
  return 'وقع شي مشكل فالاتصال بالموديل. عاود جرب.';
}
