// Joins audio chunks and encodes them as a 16-bit PCM mono WAV file.

/**
 * Join Float32Array chunks with a short silence between them.
 * @param {Float32Array[]} chunks
 * @param {number} sampleRate
 * @param {number} gapSeconds silence inserted between chunks
 * @returns {Float32Array}
 */
export function joinChunks(chunks, sampleRate, gapSeconds = 0.12) {
  const gap = Math.round(sampleRate * gapSeconds);
  const total = chunks.reduce((n, c) => n + c.length, 0) + gap * Math.max(chunks.length - 1, 0);
  const out = new Float32Array(total);
  let offset = 0;
  chunks.forEach((c, i) => {
    out.set(c, offset);
    offset += c.length + (i < chunks.length - 1 ? gap : 0);
  });
  return out;
}

/**
 * Encode mono float samples (-1..1) as a WAV file.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {ArrayBuffer}
 */
export function encodeWav(samples, sampleRate) {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeString = (pos, s) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)); };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);            // fmt chunk size
  view.setUint16(20, 1, true);             // PCM
  view.setUint16(22, 1, true);             // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // byte rate
  view.setUint16(32, bytesPerSample, true); // block align
  view.setUint16(34, 16, true);            // bits per sample
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i++, pos += 2) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}
