# هضر (Hdar)

Daily English speaking practice for one learner, with every correction explained in Moroccan
Darija (Arabic script). English appears only as the thing being practised.

Live: https://elasriayoub620-afk.github.io/hdar-english/

## What it does

- **One question a day** in English, with a short Darija hint. 40 questions, one per day, in order.
- **Record up to 90 seconds** with one tap. Listen back. The transcript comes from the browser's own
  speech recognition, and it is editable, so a misheard word can be fixed before correcting.
- **A correction card**: the corrected sentence, each mistake as wrong/right with the reason in
  Darija, a more natural way to say the same thing, and the words the recogniser misheard (the
  pronunciation signal).
- **The mistake loop**: every correction's mistakes become items. Each new session opens with five
  of them to say out loud again; two clean passes retire an item.
- **A streak and a 30-week wall** of 210 days.

## The key (it costs nothing)

Correction needs a free API key, pasted in Settings and stored only in that browser:

- **Google Gemini** — https://aistudio.google.com/apikey
- **Groq** — https://console.groq.com/keys (free tier, no card)

Press "جرب المفتاح وجيب الموديلات" once: the app asks the provider which models the key can use
and picks one, so a model rename cannot break it. If Google refuses a free-tier project, switch to
Groq.

## Privacy

No server, no analytics, no tracking. Recordings, transcripts, corrections, mistakes and the key
live in the phone's browser storage (localStorage plus IndexedDB). The only network request is to
the model provider the user chose, and it carries text, not audio. No audio is sent unless the
browser has no speech recognition at all and the user explicitly asks for that fallback.

## About this file

`index.html` is a self-contained build: CSS and JS are inlined, so the whole app is one file and
GitHub Pages serves it as is. There is no build step and nothing to install. The development copy
of the app (one file per job: `app.js`, `api.js`, `speech.js`, `store.js`, `prompts.js`,
`styles.css`) is kept outside this repo; the two are the same app, and this build is produced from
it.

Stage 2 (blind listening with a speed ladder, a word-capture bank, idioms) is not in this version.
