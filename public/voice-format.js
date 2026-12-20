'use strict';

// Shared recorder and server format. Mono 16-bit PCM without metadata.
(() => {
  const rate = 16000;
  const maxSamples = rate * 120;
  const minSamples = rate / 2;

  function header(samples) {
    const bytes = new Uint8Array(44);
    const view = new DataView(bytes.buffer);
    const text = (pos, str) => [...str].forEach((ch, i) => { bytes[pos + i] = ch.charCodeAt(0); });
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples * 2, true);
    text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, samples * 2, true);
    return bytes;
  }

  function describe(bytes) {
    const samples = (bytes.byteLength - 44) / 2;
    if (!Number.isInteger(samples) || samples < minSamples || samples > maxSamples ||
        !header(samples).every((v, i) => v === bytes[i])) return null;
    const pcm = new DataView(bytes.buffer, bytes.byteOffset + 44, samples * 2);
    const peaks = Array(48).fill(0);
    for (let i = 0; i < samples; i++) {
      const bucket = Math.floor(i * peaks.length / samples);
      peaks[bucket] = Math.max(peaks[bucket], Math.abs(pcm.getInt16(i * 2, true)));
    }
    const scale = Math.max(1000, ...peaks);
    return { durationMs: Math.round(samples * 1000 / rate), peaks: peaks.map(p => Math.round(100 * Math.sqrt(p / scale))) };
  }

  const format = { rate, maxSamples, minSamples, header, describe };
  if (typeof module !== 'undefined') module.exports = format;
  else window.voiceFormat = format;
})();
