# Text to Speech

A mobile friendly web page that turns text into natural sounding speech and lets you download it as a `.wav` file.

It uses the [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M) voice model through [kokoro-js](https://www.npmjs.com/package/kokoro-js). Everything runs in your browser, so the text is never sent to a server and there is no API key or cost.

## Using it

1. Open the page (GitHub Pages link in the repo's About section once Pages is on).
2. Type or paste text, pick a voice and speed.
3. Press **Generate speech**. The first time, the browser downloads the voice model once (about 330 MB with High quality, or about 90 MB with Standard) and keeps it cached.
4. Press play, **Download WAV**, or **Share** (on phones).

The WAV is 24 kHz, 16-bit, mono. Long text is split into sentences, generated one at a time, and joined with a short pause (Advanced > Pause between sentences).

## Files

| File | What it does |
| --- | --- |
| `index.html` | The page and its styling |
| `app.js` | Page logic, voice list, WAV download and share. Settings block at the top. |
| `worker.js` | Runs the voice model in a background thread. Settings block at the top. |
| `wav.js` | Joins audio pieces and writes the WAV file |
| `vendor/kokoro.web.js` | kokoro-js 1.2.1 browser bundle (Apache 2.0) |

## Hosting on GitHub Pages

Settings > Pages > Build and deployment > Source: **Deploy from a branch**, Branch: `main`, folder `/ (root)`.

## Running locally

Any static web server works, for example `python3 -m http.server 8000` in this folder, then open http://localhost:8000.
