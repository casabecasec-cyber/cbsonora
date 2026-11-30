/* SONARA · Separación local de pistas (DSP en el navegador)
 * Técnica: STFT estéreo + HPSS (separación armónico/percusiva por filtros de mediana)
 * + máscara de canal central (voz) + máscaras espectrales por banda (bajo).
 * Produce 4 pistas: vocals, drums, bass, other (estéreo, misma longitud que el original).
 */
'use strict';

function makeFFT(N) {
  const levels = Math.round(Math.log2(N));
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
  const rev = new Uint32Array(N);
  for (let i = 0; i < N; i++) { let r = 0, x = i; for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  return function transform(re, im, inverse) {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const c = cos[k], s = inverse ? sin[k] : -sin[k];
          const l = j + half;
          const tre = re[l] * c - im[l] * s;
          const tim = re[l] * s + im[l] * c;
          re[l] = re[j] - tre; im[l] = im[j] - tim;
          re[j] += tre; im[j] += tim;
        }
      }
    }
    if (inverse) { for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N; } }
  };
}

function medianOf(arr, n) {
  for (let i = 1; i < n; i++) { const v = arr[i]; let j = i - 1; while (j >= 0 && arr[j] > v) { arr[j + 1] = arr[j]; j--; } arr[j + 1] = v; }
  return (n & 1) ? arr[n >> 1] : 0.5 * (arr[(n >> 1) - 1] + arr[n >> 1]);
}
const sigmoid = x => 1 / (1 + Math.exp(-x));

function separate(L, R, sr, opts, progress) {
  const N = 2048, hop = 512, B = N / 2 + 1;
  const HW = 8, W = 2 * HW + 1;      // mediana temporal (17 cuadros ≈ 0.2 s)
  const FH = 8, FW = 2 * FH + 1;     // mediana frecuencial (17 bins)
  const vocalFocus = opts.vocalFocus ?? 8; // exponente de la máscara central
  const bassCut = opts.bassCut ?? 220;
  const len = L.length;
  const fft = makeFFT(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const nFrames = Math.ceil((len + N) / hop);

  // ¿mono? (L≈R)
  let d = 0, tot = 0;
  for (let i = 0; i < len; i += 7) { const a = L[i] - R[i]; d += a * a; tot += L[i] * L[i] + R[i] * R[i]; }
  const mono = tot === 0 || d < 1e-5 * tot;

  const ringMag = [], rLr = [], rLi = [], rRr = [], rRi = [];
  for (let i = 0; i < W; i++) {
    ringMag.push(new Float32Array(B)); rLr.push(new Float32Array(B)); rLi.push(new Float32Array(B));
    rRr.push(new Float32Array(B)); rRi.push(new Float32Array(B));
  }
  const NAMES = ['vocals', 'drums', 'bass', 'other'];
  const outL = NAMES.map(() => new Float32Array(len));
  const outR = NAMES.map(() => new Float32Array(len));
  const re = new Float64Array(N), im = new Float64Array(N);
  const ore = new Float64Array(N), oim = new Float64Array(N);
  const lw = new Float32Array(B), vw = new Float32Array(B);
  for (let k = 0; k < B; k++) {
    const f = k * sr / N;
    lw[k] = 1 / (1 + Math.exp((f - bassCut) / 30));
    vw[k] = sigmoid((f - 160) / 30) * (1 - sigmoid((f - 10000) / 1500));
  }
  const H = new Float32Array(B), P = new Float32Array(B), tmp = new Float32Array(Math.max(W, FW));
  const masks = NAMES.map(() => new Float32Array(B));
  const prevCm = new Float32Array(B);
  const norm = 1 / 1.5; // suma de hann² con salto N/4

  for (let j = 0; j < nFrames + HW; j++) {
    if (j < nFrames) {
      const slot = j % W, start = j * hop - N;
      for (let n = 0; n < N; n++) {
        const idx = start + n;
        if (idx >= 0 && idx < len) { re[n] = L[idx] * win[n]; im[n] = R[idx] * win[n]; }
        else { re[n] = 0; im[n] = 0; }
      }
      fft(re, im, false);
      const M = ringMag[slot], Lr = rLr[slot], Li = rLi[slot], Rr = rRr[slot], Ri = rRi[slot];
      for (let k = 0; k < B; k++) {
        const nk = (N - k) % N;
        const zr = re[k], zi = im[k], wr = re[nk], wi = im[nk];
        const lr = (zr + wr) * 0.5, li = (zi - wi) * 0.5;
        const rr = (zi + wi) * 0.5, ri = (wr - zr) * 0.5;
        Lr[k] = lr; Li[k] = li; Rr[k] = rr; Ri[k] = ri;
        const mr = (lr + rr) * 0.5, mi = (li + ri) * 0.5;
        M[k] = Math.sqrt(mr * mr + mi * mi);
      }
    }
    const t = j - HW;
    if (t < 0) continue;
    if (t >= nFrames) break;
    const slot = t % W;
    const t0 = Math.max(0, t - HW), t1 = Math.min(nFrames - 1, t + HW);
    const M = ringMag[slot];
    for (let k = 0; k < B; k++) {
      let c = 0;
      for (let tt = t0; tt <= t1; tt++) tmp[c++] = ringMag[tt % W][k];
      H[k] = medianOf(tmp, c);
    }
    for (let k = 0; k < B; k++) {
      const k0 = Math.max(0, k - FH), k1 = Math.min(B - 1, k + FH);
      let c = 0;
      for (let kk = k0; kk <= k1; kk++) tmp[c++] = M[kk];
      P[k] = medianOf(tmp, c);
    }
    const Lr = rLr[slot], Li = rLi[slot], Rr = rRr[slot], Ri = rRi[slot];
    const mV = masks[0], mD = masks[1], mB = masks[2], mO = masks[3];
    for (let k = 0; k < B; k++) {
      const h2 = H[k] * H[k], p2 = P[k] * P[k];
      const mp = p2 / (h2 + p2 + 1e-12), mh = 1 - mp;
      let cm;
      if (mono) cm = 1;
      else {
        const a2 = Lr[k] * Lr[k] + Li[k] * Li[k], b2 = Rr[k] * Rr[k] + Ri[k] * Ri[k];
        const s = 2 * (Lr[k] * Rr[k] + Li[k] * Ri[k]) / (a2 + b2 + 1e-12);
        cm = s > 0 ? Math.pow(s, vocalFocus) : 0;
        cm = 0.6 * cm + 0.4 * prevCm[k]; // suavizado temporal (menos "ruido musical")
        prevCm[k] = cm;
      }
      const vc = cm * vw[k];
      mB[k] = mh * lw[k];
      mV[k] = mh * (1 - lw[k]) * vc;
      mO[k] = mh * (1 - lw[k]) * (1 - vc);
      mD[k] = mp;
    }
    const base = t * hop - N;
    for (let s = 0; s < 4; s++) {
      const m = masks[s];
      for (let k = 0; k < B; k++) {
        const g = m[k];
        const yLr = Lr[k] * g, yLi = Li[k] * g, yRr = Rr[k] * g, yRi = Ri[k] * g;
        ore[k] = yLr - yRi; oim[k] = yLi + yRr;
        if (k > 0 && k < N / 2) { ore[N - k] = yLr + yRi; oim[N - k] = yRr - yLi; }
      }
      fft(ore, oim, true);
      const oL = outL[s], oR = outR[s];
      for (let n = 0; n < N; n++) {
        const idx = base + n;
        if (idx >= 0 && idx < len) { const w = win[n] * norm; oL[idx] += ore[n] * w; oR[idx] += oim[n] * w; }
      }
    }
    if ((t & 127) === 0) progress(t / nFrames);
  }
  progress(1);
  const stems = {};
  NAMES.forEach((n, i) => { stems[n] = [outL[i], outR[i]]; });
  return { stems, mono };
}


/* División espectral genérica de una pista estéreo ya separada.
 * maskFn(k, f, Lr, Li, Rr, Ri, out) escribe en out[] la ganancia de cada sub-pista (suma = 1). */
function stftSplit(L, R, sr, nOut, maskFn, progress) {
  const N = 2048, hop = 512, B = N / 2 + 1, len = L.length;
  const fft = makeFFT(N);
  const win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const nFrames = Math.ceil((len + N) / hop);
  const outs = []; for (let s = 0; s < nOut; s++) outs.push([new Float32Array(len), new Float32Array(len)]);
  const re = new Float64Array(N), im = new Float64Array(N), ore = new Float64Array(N), oim = new Float64Array(N);
  const Lr = new Float64Array(B), Li = new Float64Array(B), Rr = new Float64Array(B), Ri = new Float64Array(B);
  const masks = []; for (let s = 0; s < nOut; s++) masks.push(new Float32Array(B));
  const g = new Float32Array(nOut), norm = 1 / 1.5;
  for (let t = 0; t < nFrames; t++) {
    const start = t * hop - N;
    for (let n = 0; n < N; n++) { const idx = start + n; if (idx >= 0 && idx < len) { re[n] = L[idx] * win[n]; im[n] = R[idx] * win[n]; } else { re[n] = 0; im[n] = 0; } }
    fft(re, im, false);
    for (let k = 0; k < B; k++) {
      const nk = (N - k) % N, zr = re[k], zi = im[k], wr = re[nk], wi = im[nk];
      Lr[k] = (zr + wr) * 0.5; Li[k] = (zi - wi) * 0.5; Rr[k] = (zi + wi) * 0.5; Ri[k] = (wr - zr) * 0.5;
      maskFn(k, k * sr / N, Lr[k], Li[k], Rr[k], Ri[k], g, t);
      for (let s = 0; s < nOut; s++) masks[s][k] = g[s];
    }
    for (let s = 0; s < nOut; s++) {
      const m = masks[s];
      for (let k = 0; k < B; k++) {
        const gg = m[k], yLr = Lr[k] * gg, yLi = Li[k] * gg, yRr = Rr[k] * gg, yRi = Ri[k] * gg;
        ore[k] = yLr - yRi; oim[k] = yLi + yRr;
        if (k > 0 && k < N / 2) { ore[N - k] = yLr + yRi; oim[N - k] = yRr - yLi; }
      }
      fft(ore, oim, true);
      const [oL, oR] = outs[s];
      for (let n = 0; n < N; n++) { const idx = start + n; if (idx >= 0 && idx < len) { const w = win[n] * norm; oL[idx] += ore[n] * w; oR[idx] += oim[n] * w; } }
    }
    if ((t & 255) === 0) progress(t / nFrames);
  }
  progress(1);
  return outs;
}

/* Voz principal (centro) vs coros (laterales/estéreo) sobre la pista de voz limpia */
function splitVocals(L, R, sr, progress) {
  const B = 1025; const prev = new Float32Array(B);
  return stftSplit(L, R, sr, 2, (k, f, lr, li, rr, ri, g) => {
    const a2 = lr * lr + li * li, b2 = rr * rr + ri * ri;
    const s = 2 * (lr * rr + li * ri) / (a2 + b2 + 1e-12);
    let c = s > 0 ? s * s * s * s * s * s : 0;
    c = 0.5 * c + 0.5 * prev[k]; prev[k] = c;
    g[0] = c; g[1] = 1 - c;
  }, progress);
}

/* Batería: bombo (graves), caja/toms (medios) y platillos/hi-hat (agudos) */
function splitDrums(L, R, sr, progress) {
  return stftSplit(L, R, sr, 3, (k, f, lr, li, rr, ri, g) => {
    const kick = 1 / (1 + Math.pow(f / 140, 6));
    const cym = 1 / (1 + Math.pow(5500 / Math.max(f, 1), 4));
    const kk = kick * (1 - cym), cc = cym * (1 - kick);
    g[0] = kk; g[2] = cc; g[1] = Math.max(0, 1 - kk - cc);
  }, progress);
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof module === 'undefined') {
  self.onmessage = (e) => {
    const { L, R, sr, opts, op } = e.data;
    try {
      if (op === 'vocals' || op === 'drums') {
        const outs = (op === 'vocals' ? splitVocals : splitDrums)(L, R, sr, p => self.postMessage({ type: 'progress', p }));
        const names = op === 'vocals' ? ['vocals', 'backing'] : ['kick', 'snare', 'cymbals'];
        const stems = {}; const tr = [];
        outs.forEach(([a, b], i) => { stems[names[i]] = [a, b]; tr.push(a.buffer, b.buffer); });
        self.postMessage({ type: 'done', stems }, tr);
        return;
      }
      const res = separate(L, R, sr, opts || {}, p => self.postMessage({ type: 'progress', p }));
      const transfers = [];
      Object.values(res.stems).forEach(([a, b]) => transfers.push(a.buffer, b.buffer));
      self.postMessage({ type: 'done', stems: res.stems, mono: res.mono }, transfers);
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err && err.message || err) });
    }
  };
}
if (typeof module !== 'undefined') module.exports = { separate, makeFFT, splitVocals, splitDrums };
