/* Codifica a MP3 en segundo plano (para enviar a la nube con poco peso). */
'use strict';
let ok = false;
for (const u of ['vendor-lame.min.js', 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js', 'https://unpkg.com/lamejs@1.2.1/lame.min.js']) {
  try { importScripts(u); ok = typeof lamejs !== 'undefined'; if (ok) break; } catch (e) { /* siguiente */ }
}
self.onmessage = (e) => {
  if (!ok) { self.postMessage({ type: 'error', message: 'No se pudo cargar el codificador MP3 (sin conexión al CDN).' }); return; }
  const { L, R, sr, kbps } = e.data;
  try {
    const to16 = (f) => { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return o; };
    const l = to16(L), r = to16(R);
    const enc = new lamejs.Mp3Encoder(2, sr, kbps);
    const block = 1152, chunks = [];
    for (let i = 0; i < l.length; i += block) {
      const b = enc.encodeBuffer(l.subarray(i, i + block), r.subarray(i, i + block));
      if (b.length) chunks.push(new Uint8Array(b));
      if ((i / block) % 400 === 0) self.postMessage({ type: 'progress', p: i / l.length });
    }
    const end = enc.flush(); if (end.length) chunks.push(new Uint8Array(end));
    self.postMessage({ type: 'done', blob: new Blob(chunks, { type: 'audio/mpeg' }) });
  } catch (err) { self.postMessage({ type: 'error', message: String(err.message || err) }); }
};
