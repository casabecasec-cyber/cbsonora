/* SONARA · Separación con IA en el navegador (HT-Demucs vía ONNX Runtime Web)
 * Modelos ONNX públicos (MIT) de StemSplit en Hugging Face. Se descargan una vez y se guardan
 * en la caché del navegador (Cache Storage).
 * Entrada del modelo: "mix" [1, 2, 343980] (estéreo 44.1 kHz, 7.8 s)
 * Salida: "stems" [1, S, 2, 343980] — orden: drums, bass, other, vocals, (guitar, piano)
 */
'use strict';
importScripts('ort/ort.wasm.min.js');

const BASE = new URL('ort/', self.location.href).href;
ort.env.wasm.wasmPaths = BASE;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) : 1;

const MODELS = {
  '6s': { url: 'https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/htdemucs_6s_fp16weights.onnx', mb: 136, label: 'HT-Demucs 6 pistas' },
  '4s': { url: 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx', mb: 166, label: 'HT-Demucs 4 pistas' },
  'ftv': { url: 'https://huggingface.co/StemSplitio/htdemucs-ft-vocals-onnx/resolve/main/htdemucs_ft_vocals_fp16weights.onnx', mb: 166, label: 'HT-Demucs FT (voz)' },
};
const ROWS = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'];
const N = 343980, OVERLAP = Math.floor(N / 4), STRIDE = N - OVERLAP;
const CACHE = 'sonara-models-v1';

const post = (m, t) => self.postMessage(m, t || []);

async function cachedUrl(url) {
  try { const c = await caches.open(CACHE); return !!(await c.match(url)); } catch { return false; }
}

async function getModel(key, override) {
  const url = override || MODELS[key].url;
  let cache = null;
  try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) { post({ type: 'status', phase: 'load', text: `Cargando ${MODELS[key].label} desde la caché…` }); return await hit.arrayBuffer(); } } catch { cache = null; }
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`No se pudo descargar el modelo (${res.status}). Revisa tu conexión.`);
  const total = +res.headers.get('content-length') || MODELS[key].mb * 1e6;
  const reader = res.body.getReader();
  const chunks = []; let got = 0, last = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    const now = Date.now();
    if (now - last > 250) { last = now; post({ type: 'download', key, got, total, label: MODELS[key].label }); }
  }
  const buf = new Uint8Array(got); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  if (cache) { try { await cache.put(url, new Response(buf.slice(0), { headers: { 'content-type': 'application/octet-stream' } })); } catch (e) { post({ type: 'warn', text: 'No se pudo guardar el modelo en caché (espacio insuficiente); se volverá a descargar la próxima vez.' }); } }
  return buf.buffer;
}

function windowFor(len, first, last) {
  const w = new Float32Array(len).fill(1);
  for (let i = 0; i < OVERLAP && i < len; i++) {
    const v = i / OVERLAP;
    if (!first) w[i] = Math.min(w[i], v);
    if (!last) w[len - 1 - i] = Math.min(w[len - 1 - i], v);
  }
  return w;
}

async function runModel(key, L, R, wanted, override, progBase, progSpan) {
  const buf = await getModel(key, override);
  post({ type: 'status', phase: 'init', text: `Iniciando ${MODELS[key].label}${ort.env.wasm.numThreads > 1 ? ` · ${ort.env.wasm.numThreads} hilos` : ''}…` });
  const session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false });
  const inName = session.inputNames.includes('mix') ? 'mix' : session.inputNames[0];
  const outName = session.outputNames.includes('stems') ? 'stems' : session.outputNames[0];
  const total = L.length;
  const nChunks = Math.max(1, Math.ceil(Math.max(0, total - OVERLAP) / STRIDE));
  const out = {}; const weight = new Float32Array(total);
  const inp = new Float32Array(2 * N);
  const t0 = Date.now();
  let S = 0;
  for (let i = 0; i < nChunks; i++) {
    const start = i * STRIDE, end = Math.min(start + N, total), len = end - start;
    inp.fill(0); inp.set(L.subarray(start, end), 0); inp.set(R.subarray(start, end), N);
    const res = await session.run({ [inName]: new ort.Tensor('float32', inp, [1, 2, N]) });
    const tensor = res[outName];
    const d = tensor.data, dims = tensor.dims; // [1,S,2,N]
    S = dims[1]; const T = dims[3];
    if (i === 0) {
      for (let s = 0; s < S; s++) { const name = ROWS[s] || `stem${s}`; if (!wanted || wanted.includes(name)) out[name] = [new Float32Array(total), new Float32Array(total)]; }
    }
    const w = windowFor(len, i === 0, i === nChunks - 1);
    for (let s = 0; s < S; s++) {
      const name = ROWS[s] || `stem${s}`; const o = out[name]; if (!o) continue;
      for (let c = 0; c < 2; c++) {
        const base = (s * 2 + c) * T, oc = o[c];
        for (let k = 0; k < len; k++) oc[start + k] += d[base + k] * w[k];
      }
    }
    for (let k = 0; k < len; k++) weight[start + k] += w[k];
    try { tensor.dispose && tensor.dispose(); } catch { }
    const el = (Date.now() - t0) / 1000, eta = el / (i + 1) * (nChunks - i - 1);
    post({ type: 'progress', p: progBase + progSpan * (i + 1) / nChunks, chunk: i + 1, chunks: nChunks, eta, label: MODELS[key].label });
  }
  for (const [, [a, b]] of Object.entries(out)) for (let k = 0; k < total; k++) { const wv = weight[k] > 1e-8 ? 1 / weight[k] : 0; a[k] *= wv; b[k] *= wv; }
  try { await session.release(); } catch { }
  return out;
}

self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === 'check') {
      const res = {}; for (const k of Object.keys(MODELS)) res[k] = await cachedUrl(MODELS[k].url);
      post({ type: 'check', cached: res, threads: ort.env.wasm.numThreads, isolated: !!self.crossOriginIsolated });
      return;
    }
    if (d.type === 'clear') { try { await caches.delete(CACHE); } catch { } post({ type: 'cleared' }); return; }
    if (d.type === 'run') {
      const { L, R, model, hqVocals, overrides = {} } = d;
      const span = hqVocals ? 0.5 : 1;
      const stems = await runModel(model, L, R, null, overrides[model], 0, span);
      if (hqVocals) {
        const v = await runModel('ftv', L, R, ['vocals'], overrides.ftv, 0.5, 0.5);
        if (v.vocals && stems.vocals) {
          // la voz FT reemplaza a la voz del modelo principal; la diferencia vuelve a "otros"
          const [nl, nr] = v.vocals, [ol, or] = stems.vocals;
          if (stems.other) { const [xl, xr] = stems.other; for (let k = 0; k < nl.length; k++) { xl[k] += ol[k] - nl[k]; xr[k] += or[k] - nr[k]; } }
          stems.vocals = v.vocals;
        }
      }
      const transfers = []; Object.values(stems).forEach(([a, b]) => transfers.push(a.buffer, b.buffer));
      post({ type: 'done', stems }, transfers);
    }
  } catch (err) {
    post({ type: 'error', message: String(err && err.message || err) });
  }
};
