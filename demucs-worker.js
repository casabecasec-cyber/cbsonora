/* SONARA · Separación con IA en el navegador (HT-Demucs vía ONNX Runtime Web)
 * Modelos ONNX públicos (MIT) de StemSplit en Hugging Face. Se descargan una vez y se guardan
 * en la caché del navegador (Cache Storage).
 * Entrada del modelo: "mix" [1, 2, 343980] (estéreo 44.1 kHz, 7.8 s)
 * Salida: "stems" [1, S, 2, 343980] — orden: drums, bass, other, vocals, (guitar, piano)
 */
'use strict';
importScripts('ort/ort.min.js');

const BASE = new URL('ort/', self.location.href).href;
ort.env.wasm.wasmPaths = BASE;
const AUTO_THREADS = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)) : 1;
ort.env.wasm.numThreads = AUTO_THREADS;
let MODE = { ep: 'wasm', opt: 'disabled' }; // se fija en el primer mensaje "run"

// El binario WASM se distribuye en 2 partes (<25 MB c/u, límite de subida web de GitHub) y se une aquí.
const WASM_PARTS = ['ort-wasm.part0.bin', 'ort-wasm.part1.bin'];
let ortReady = null;
function initOrt() {
  if (!ortReady) ortReady = (async () => {
    const parts = await Promise.all(WASM_PARTS.map(async f => {
      const r = await fetch(BASE + f);
      if (!r.ok) throw new Error(`No se pudo cargar el motor de IA (${f}: ${r.status})`);
      return new Uint8Array(await r.arrayBuffer());
    }));
    const total = parts.reduce((a, p) => a + p.length, 0);
    const bin = new Uint8Array(total); let o = 0;
    for (const p of parts) { bin.set(p, o); o += p.length; }
    ort.env.wasm.wasmBinary = bin.buffer;
  })();
  return ortReady;
}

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
  try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) { post({ type: 'status', phase: 'load', text: `Cargando ${MODELS[key].label} desde la caché…` }); return new Uint8Array(await hit.arrayBuffer()); } } catch { cache = null; }
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`No se pudo descargar el modelo (${res.status}). Revisa tu conexión.`);
  const total = +res.headers.get('content-length') || 0;
  let body = res.body, cacheDone = null;
  if (cache) {
    const [a, b] = res.body.tee(); body = a;
    cacheDone = cache.put(url, new Response(b, { headers: { 'content-type': 'application/octet-stream' } }))
      .catch(() => post({ type: 'warn', text: 'No se pudo guardar el modelo en caché (poco espacio); se descargará otra vez la próxima vez.' }));
  }
  const reader = body.getReader();
  let buf = new Uint8Array(total || MODELS[key].mb * 1.05e6), got = 0, last = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > buf.length) { const nb = new Uint8Array(Math.ceil((got + value.length) * 1.2)); nb.set(buf.subarray(0, got)); buf = nb; }
    buf.set(value, got); got += value.length;
    const now = Date.now();
    if (now - last > 250) { last = now; post({ type: 'download', key, got, total: total || MODELS[key].mb * 1e6, label: MODELS[key].label }); }
  }
  if (cacheDone) await cacheDone;
  return got === buf.length ? buf : buf.subarray(0, got);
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
  let buf = await getModel(key, override);
  const epLabel = MODE.ep === 'webgpu' ? 'tarjeta gráfica (WebGPU)' : `procesador · ${ort.env.wasm.numThreads} hilo${ort.env.wasm.numThreads > 1 ? 's' : ''}`;
  post({ type: 'status', phase: 'init', text: `Iniciando ${MODELS[key].label} en ${epLabel}…` });
  const opts = {
    executionProviders: MODE.ep === 'webgpu' ? ['webgpu'] : ['wasm'],
    graphOptimizationLevel: MODE.opt,
    enableCpuMemArena: false, enableMemPattern: false, executionMode: 'sequential',
  };
  await initOrt();
  const session = await ort.InferenceSession.create(buf, opts);
  buf = null; // liberar la copia JS del modelo (ORT ya tiene la suya)
  post({ type: 'engine', ep: MODE.ep, label: epLabel });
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
      let peakIn = 1e-6; for (let k = 0; k < 2 * N; k += 7) { const v = Math.abs(inp[k]); if (v > peakIn) peakIn = v; }
      let bad = false, peakOut = 0;
      for (let k = 0; k < d.length; k += 13) { const v = d[k]; if (!Number.isFinite(v)) { bad = true; break; } const a = Math.abs(v); if (a > peakOut) peakOut = a; }
      if (bad || peakOut > peakIn * 20 + 1) throw new Error('SALIDA_INVALIDA: el modelo devolvió valores no válidos en ' + MODE.ep);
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
      let gpu = false;
      try { if (navigator.gpu) { const ad = await navigator.gpu.requestAdapter(); gpu = !!ad; } } catch { gpu = false; }
      post({ type: 'check', cached: res, threads: AUTO_THREADS, isolated: !!self.crossOriginIsolated, gpu });
      return;
    }
    if (d.type === 'clear') { try { await caches.delete(CACHE); } catch { } post({ type: 'cleared' }); return; }
    if (d.type === 'run') {
      const { L, R, model, hqVocals, overrides = {} } = d;
      MODE = { ep: d.ep || 'wasm', opt: d.opt || 'disabled' };
      if (d.threads) ort.env.wasm.numThreads = d.threads;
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
