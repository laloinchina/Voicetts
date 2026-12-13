import { joinChunks, encodeWav } from './wav.js?v=3';
window.__ttsStarted = true;

// ===== Settings you may want to change =====
const DEFAULT_VOICE = 'af_heart';
// Voices shown in the menu, best sounding first in each group.
const VOICES = [
  { group: 'American English, female', items: [
    ['af_heart', 'Heart (most natural)'], ['af_bella', 'Bella'], ['af_nicole', 'Nicole (soft, close mic)'],
    ['af_sarah', 'Sarah'], ['af_kore', 'Kore'], ['af_aoede', 'Aoede'] ] },
  { group: 'American English, male', items: [
    ['am_michael', 'Michael'], ['am_fenrir', 'Fenrir'], ['am_puck', 'Puck'] ] },
  { group: 'British English', items: [
    ['bf_emma', 'Emma (female)'], ['bm_george', 'George (male)'], ['bm_fable', 'Fable (male)'] ] },
];
const STORAGE_KEY = 'tts-settings-v1';
// ===========================================

const $ = (id) => document.getElementById(id);
const els = {
  text: $('text'), count: $('count'), clear: $('clear'), voice: $('voice'), speed: $('speed'),
  speedVal: $('speedVal'), quality: $('quality'), engine: $('engine'), gap: $('gap'), speak: $('speak'), stop: $('stop'),
  status: $('status'), progress: $('progress'), result: $('result'), player: $('player'),
  download: $('download'), share: $('share'), resultInfo: $('resultInfo'),
};

// ---- Voice menu ----
for (const { group, items } of VOICES) {
  const og = document.createElement('optgroup');
  og.label = group;
  for (const [id, name] of items) og.append(new Option(name, id));
  els.voice.append(og);
}

// ---- Saved settings ----
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    els.text.value = s.text ?? 'Hi there! This is a quick test of the text to speech page. It runs entirely in your browser, and you can download what you hear as a WAV file.';
    els.voice.value = s.voice || DEFAULT_VOICE;
    if (!els.voice.value) els.voice.value = DEFAULT_VOICE;
    if (s.speed) els.speed.value = s.speed;
    if (s.engine) els.engine.value = s.engine;
    if (s.quality) els.quality.value = s.quality;
    if (s.gap) els.gap.value = s.gap;
  } catch { els.voice.value = DEFAULT_VOICE; }
}
function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      text: els.text.value, voice: els.voice.value, speed: els.speed.value,
      engine: els.engine.value, quality: els.quality.value, gap: els.gap.value,
    }));
  } catch { /* storage full or blocked */ }
}
function updateMeta() {
  els.count.textContent = `${els.text.value.length.toLocaleString()} characters`;
  els.speedVal.textContent = `${Number(els.speed.value).toFixed(2)}×`;
}
loadSettings();
updateMeta();
for (const el of [els.text, els.voice, els.speed, els.quality, els.engine, els.gap]) {
  if (el) el.addEventListener('input', () => { updateMeta(); saveSettings(); });
}
els.clear.addEventListener('click', () => { els.text.value = ''; updateMeta(); saveSettings(); els.text.focus(); });

// ---- Status helpers ----
function setStatus(msg, kind = '') {
  els.status.textContent = msg;
  els.status.className = `status ${kind}`;
}
function setProgress(value, max = 100) {
  if (value == null) { els.progress.classList.add('hidden'); return; }
  els.progress.classList.remove('hidden');
  els.progress.max = max;
  els.progress.value = value;
}
const mb = (b) => (b / 1048576).toFixed(0);

// Automatic uses the graphics card when the browser offers WebGPU, otherwise the standard engine.
function resolveEngine() {
  const choice = els.engine.value;
  if (choice !== 'auto') return choice;
  return 'gpu' in navigator ? 'webgpu' : 'wasm';
}

// ---- Worker ----
let worker = null;
let busy = false;
let chunks = [];
let sampleRate = 24000;
let total = 0;
let currentUrl = null;
let pending = null;
let loadedInfo = null; // generation request waiting for the model to load

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js?v=3', import.meta.url), { type: 'module' });
  worker.addEventListener('message', onWorkerMessage);
  worker.addEventListener('error', (e) => {
    finish();
    setStatus(`Something went wrong loading the voice engine: ${e.message || 'unknown error'}`, 'error');
  });
  return worker;
}

function onWorkerMessage(e) {
  const m = e.data;
  switch (m.type) {
    case 'loading':
      setStatus(`Loading the ${m.dtype === 'fp32' ? 'high quality' : 'standard'} voice model (${m.device === 'webgpu' ? 'graphics card' : 'standard'} engine). The first time can take a minute...`);
      setProgress(0);
      break;
    case 'fallback':
      setStatus(m.dtype === 'q8'
        ? 'This device could not run the high quality model, so I switched to the standard one...'
        : 'The graphics engine did not work here, so I switched to the standard engine...');
      break;
    case 'load-progress':
      if (m.total) {
        setProgress(m.loaded, m.total);
        setStatus(`Downloading the voice model: ${mb(m.loaded)} of ${mb(m.total)} MB (only needed once)`);
      }
      break;
    case 'ready':
      loadedInfo = m;
      if (pending) { const p = pending; pending = null; worker.postMessage({ type: 'generate', ...p }); }
      break;
    case 'start':
      total = m.total;
      setStatus(total ? `Generating speech: 0 of ${total} parts` : 'Nothing to read.');
      setProgress(0, Math.max(total, 1));
      if (!total) finish();
      break;
    case 'chunk':
      sampleRate = m.sampleRate;
      chunks.push(m.samples);
      setProgress(m.index + 1, m.total);
      setStatus(`Generating speech: ${m.index + 1} of ${m.total} parts`);
      break;
    case 'done':
      buildResult();
      finish();
      break;
    case 'cancelled':
      if (chunks.length) { buildResult(true); } else { setStatus('Stopped.'); }
      finish();
      break;
    case 'error':
      finish();
      setStatus(`Error: ${m.message}`, 'error');
      break;
  }
}

function fileName() {
  const words = els.text.value.trim().toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean).slice(0, 6);
  return `${words.join('-') || 'speech'}.wav`;
}

function buildResult(partial = false) {
  const gap = Number(els.gap.value) || 0.15;
  const samples = joinChunks(chunks, sampleRate, gap);
  const blob = new Blob([encodeWav(samples, sampleRate)], { type: 'audio/wav' });
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(blob);
  const name = fileName();
  els.player.src = currentUrl;
  els.download.href = currentUrl;
  els.download.download = name;
  els.download.setAttribute('aria-disabled', 'false');
  const seconds = samples.length / sampleRate;
  els.resultInfo.textContent = `${name} · ${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')} · ${(blob.size / 1048576).toFixed(1)} MB`;
  els.result.classList.remove('hidden');
  lastBlob = { blob, name };
  const canShare = navigator.canShare && navigator.canShare({ files: [new File([blob], name, { type: 'audio/wav' })] });
  els.share.classList.toggle('hidden', !canShare);
  const q = loadedInfo && loadedInfo.dtype === 'fp32' ? 'high quality' : 'standard';
  setStatus(partial ? 'Stopped early. What was made so far is ready below.' : `Done (${q} model). Press play or download the WAV file.`, 'ok');
  els.player.play().catch(() => { /* autoplay blocked; user can press play */ });
}
let lastBlob = null;

function finish() {
  busy = false;
  pending = null;
  els.speak.disabled = false;
  els.speak.textContent = 'Generate speech';
  els.stop.classList.add('hidden');
  setProgress(null);
}

els.speak.addEventListener('click', () => {
  const text = els.text.value.trim();
  if (!text) { setStatus('Type some text first.', 'error'); els.text.focus(); return; }
  if (busy) return;
  busy = true;
  chunks = [];
  els.speak.disabled = true;
  els.speak.textContent = 'Working...';
  els.stop.classList.remove('hidden');
  pending = { text, voice: els.voice.value, speed: Number(els.speed.value) };
  ensureWorker().postMessage({ type: 'load', engine: resolveEngine(), quality: els.quality.value });
});

els.stop.addEventListener('click', () => {
  if (!worker || !busy) return;
  if (pending) { // still loading the model: nothing to keep yet
    worker.terminate(); worker = null; finish(); setStatus('Stopped.'); return;
  }
  worker.postMessage({ type: 'cancel' });
  setStatus('Stopping after the current sentence...');
});

els.share.addEventListener('click', async () => {
  if (!lastBlob) return;
  try {
    await navigator.share({ files: [new File([lastBlob.blob], lastBlob.name, { type: 'audio/wav' })], title: lastBlob.name });
  } catch { /* user closed the share sheet */ }
});
