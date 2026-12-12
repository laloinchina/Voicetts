// Runs the Kokoro voice model off the main thread so the page stays responsive.
import { KokoroTTS, TextSplitterStream } from './vendor/kokoro.web.js';

// ===== Settings you may want to change =====
const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
// Longest piece (in characters) sent to the model at once. Longer sentences
// are split at commas/semicolons so nothing gets cut off.
const MAX_PIECE_CHARS = 350;
// ===========================================

let tts = null;
let loadedEngine = null;
let cancelled = false;

async function hasWebGPU() {
  try {
    if (!('gpu' in navigator)) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return !!adapter;
  } catch {
    return false;
  }
}

function makeProgress() {
  const files = new Map();
  return (p) => {
    if (p.status === 'progress' && p.file) {
      files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
      let loaded = 0, total = 0;
      for (const f of files.values()) { loaded += f.loaded; total += f.total; }
      postMessage({ type: 'load-progress', loaded, total });
    }
  };
}

async function load(engine) {
  // engine: 'auto' | 'webgpu' | 'wasm'
  let device = 'wasm';
  if (engine === 'webgpu') {
    device = (await hasWebGPU()) ? 'webgpu' : 'wasm';
  }
  const dtype = device === 'webgpu' ? 'fp32' : 'q8';
  const key = `${device}/${dtype}`;
  if (tts && loadedEngine === key) {
    postMessage({ type: 'ready', device, dtype });
    return;
  }
  postMessage({ type: 'loading', device, dtype });
  try {
    tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype, device, progress_callback: makeProgress() });
  } catch (err) {
    if (device !== 'webgpu') throw err;
    // Fall back to the CPU engine if the graphics engine fails.
    postMessage({ type: 'loading', device: 'wasm', dtype: 'q8', fallback: true });
    tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm', progress_callback: makeProgress() });
    loadedEngine = 'wasm/q8';
    postMessage({ type: 'ready', device: 'wasm', dtype: 'q8' });
    return;
  }
  loadedEngine = key;
  postMessage({ type: 'ready', device, dtype });
}

/** Split text into sentences, then break very long sentences at pauses. */
export function splitText(text) {
  const splitter = new TextSplitterStream();
  splitter.push(text);
  splitter.close();
  const pieces = [];
  for (const sentence of splitter.sentences) {
    if (sentence.length <= MAX_PIECE_CHARS) { pieces.push(sentence); continue; }
    let current = '';
    for (const part of sentence.split(/(?<=[,;:—])\s+/)) {
      if ((current + ' ' + part).trim().length > MAX_PIECE_CHARS && current) {
        pieces.push(current.trim());
        current = part;
      } else {
        current = (current + ' ' + part).trim();
      }
    }
    // A single run with no pauses that is still too long gets cut at word breaks.
    while (current.length > MAX_PIECE_CHARS) {
      const cut = current.lastIndexOf(' ', MAX_PIECE_CHARS);
      const at = cut > 0 ? cut : MAX_PIECE_CHARS;
      pieces.push(current.slice(0, at).trim());
      current = current.slice(at).trim();
    }
    if (current) pieces.push(current);
  }
  return pieces.filter((p) => /[\p{L}\p{N}]/u.test(p));
}

async function generate({ text, voice, speed }) {
  cancelled = false;
  const pieces = splitText(text);
  postMessage({ type: 'start', total: pieces.length });
  for (let i = 0; i < pieces.length; i++) {
    if (cancelled) { postMessage({ type: 'cancelled' }); return; }
    const audio = await tts.generate(pieces[i], { voice, speed });
    const samples = audio.audio; // Float32Array
    postMessage({ type: 'chunk', index: i, total: pieces.length, sampleRate: audio.sampling_rate, samples }, [samples.buffer]);
  }
  postMessage({ type: 'done' });
}

self.addEventListener('message', async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') await load(msg.engine);
    else if (msg.type === 'generate') await generate(msg);
    else if (msg.type === 'cancel') cancelled = true;
  } catch (err) {
    postMessage({ type: 'error', message: err && err.message ? err.message : String(err) });
  }
});
