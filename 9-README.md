# هضر (Hdar) — English speaking practice, in Moroccan Darija

A personal web app for one user: a daily speaking prompt, a 90-second recording, a correction
with explanations in Moroccan Darija, a loop that makes you re-say your old mistakes, and a
30-week progress wall.

Static site. No build step, no server, no analytics, no tracking. Everything the app learns about
you (recordings, corrections, mistakes, API key) stays in the browser on your own device.

## Run it

Any static host, or locally:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

`hdar.html` is a single-file build of the same app (CSS and JS inlined). It is handy for a quick
look on a desktop, but the microphone needs a real origin: `file://` blocks `getUserMedia`, so
practice from a hosted URL or `localhost`, not from a downloaded file.

## Screens

- **اليوم** — today's prompt (English question + Darija hint), the streak, what is waiting.
- **سجل** — tap once, speak up to 90 seconds, listen back, correct.
- **التصحيح** — the corrected sentence, each mistake with the reason in Darija, a more natural
  version, and the words the recogniser misheard (the pronunciation signal).
- **غلطاتك** — five past mistakes to say out loud again before today's prompt.
- **التقدم** — streak, totals, 30-week wall.
- **الإعدادات** — the API key, the model, export, wipe.

## The model, and the free constraint

Correction runs on a free API key that the user pastes into Settings and that is stored only in
that browser (`localStorage`). Two providers are supported:

- **Google Gemini** — key from <https://aistudio.google.com/apikey>. Morocco is on Google's list
  of supported regions for AI Studio and the Gemini API.
- **Groq** — key from <https://console.groq.com/keys>. Free tier, no card.

The app asks the provider which models the key can use and picks one, so a model rename does not
break it. Only text is sent for correction: the transcript comes from the browser's own
`SpeechRecognition`, so no audio leaves the device. If the browser has no speech recognition, the
app offers to send the recording to Gemini for transcription instead, or lets the user type what
they said.

## Not in this version (stage 2)

Blind listening with a speed ladder, a word-capture bank, idioms.

## Files

```
index.html      shell + tab bar
styles.css      all styling
js/app.js       screens, recording flow, mistake loop, progress
js/api.js       Gemini + Groq calls, prompts, error messages in Darija
js/speech.js    MediaRecorder, SpeechRecognition, WAV encoding
js/store.js     localStorage state + IndexedDB audio
js/prompts.js   40 prompts with Darija hints
hdar.html       single-file build of the above
manifest.json   home-screen install
icons/          app icons
```
