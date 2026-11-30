/* SONARA · Análisis musical (acordes, tonalidad, tempo, notas)
 * Entrada: audio mono remuestreado (normalmente 11025 Hz).
 */
'use strict';

function makeFFT(N) {
  const levels = Math.round(Math.log2(N));
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
  const rev = new Uint32Array(N);
  for (let i = 0; i < N; i++) { let r = 0, x = i; for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  return function (re, im) {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) for (let j = i, k = 0; j < i + half; j++, k += step) {
        const c = cos[k], s = -sin[k], l = j + half;
        const tre = re[l] * c - im[l] * s, tim = re[l] * s + im[l] * c;
        re[l] = re[j] - tre; im[l] = im[j] - tim; re[j] += tre; im[j] += tim;
      }
    }
  };
}
function stftMag(x, N, hop, cb, progress) {
  const fft = makeFFT(N), B = N / 2 + 1;
  const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const re = new Float64Array(N), im = new Float64Array(N), mag = new Float32Array(B);
  const nF = Math.max(1, Math.floor((x.length - N) / hop) + 1);
  for (let t = 0; t < nF; t++) {
    const s = t * hop;
    for (let n = 0; n < N; n++) { const v = x[s + n]; re[n] = (v === undefined ? 0 : v) * w[n]; im[n] = 0; }
    fft(re, im);
    for (let k = 0; k < B; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    cb(t, mag);
    if (progress && (t & 255) === 0) progress(t / nF);
  }
  return nF;
}

/* ---------------- ACORDES / TONALIDAD / TEMPO ---------------- */
const QUALITIES = [
  { q: '', iv: [0, 4, 7], w: [1, 0.9, 0.85], bias: 1.0 },
  { q: 'm', iv: [0, 3, 7], w: [1, 0.9, 0.85], bias: 1.0 },
  { q: '7', iv: [0, 4, 7, 10], w: [1, 0.85, 0.8, 0.65], bias: 0.955 },
  { q: 'm7', iv: [0, 3, 7, 10], w: [1, 0.85, 0.8, 0.65], bias: 0.955 },
  { q: 'maj7', iv: [0, 4, 7, 11], w: [1, 0.85, 0.8, 0.6], bias: 0.94 },
  { q: 'dim', iv: [0, 3, 6], w: [1, 0.9, 0.85], bias: 0.92 },
  { q: 'sus4', iv: [0, 5, 7], w: [1, 0.85, 0.85], bias: 0.93 },
];
const KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return num / Math.sqrt(da * db + 1e-12);
}

function tempo(perc, sr, progress) {
  const N = 1024, hop = 256, fps = sr / hop;
  let prev = null; const flux = [];
  const cur = new Float32Array(N / 2 + 1);
  stftMag(perc, N, hop, (t, mag) => {
    let s = 0;
    for (let k = 0; k < mag.length; k++) { cur[k] = Math.log1p(100 * mag[k]); if (prev) { const d = cur[k] - prev[k]; if (d > 0) s += d; } }
    if (!prev) prev = new Float32Array(cur.length);
    prev.set(cur); flux.push(s);
  }, progress);
  const n = flux.length;
  if (n < fps * 4) return { bpm: 0, beats: [] };
  const o = new Float32Array(n);
  const A = 16; let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += flux[i]; if (i >= A) acc -= flux[i - A];
    const avg = acc / Math.min(i + 1, A);
    o[i] = Math.max(0, flux[i] - avg);
  }
  let mx = 0; for (let i = 0; i < n; i++) if (o[i] > mx) mx = o[i];
  if (mx <= 0) return { bpm: 0, beats: [] };
  for (let i = 0; i < n; i++) o[i] /= mx;
  const lagMin = Math.floor(fps * 60 / 200), lagMax = Math.ceil(fps * 60 / 55);
  const r = new Float32Array(lagMax + 2);
  for (let l = lagMin - 1; l <= lagMax + 1; l++) {
    let s = 0; for (let i = 0; i + l < n; i++) s += o[i] * o[i + l]; r[l] = s / (n - l);
  }
  let best = lagMin, bestS = -1;
  for (let l = lagMin; l <= lagMax; l++) {
    const bpm = 60 * fps / l;
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.75, 2));
    const s = r[l] * w;
    if (s > bestS) { bestS = s; best = l; }
  }
  const y0 = r[best - 1], y1 = r[best], y2 = r[best + 1];
  const den = y0 - 2 * y1 + y2;
  const lag = best + (den !== 0 ? 0.5 * (y0 - y2) / den : 0);
  const bpm = 60 * fps / lag;
  let bestPh = 0, bestPS = -1;
  for (let ph = 0; ph < lag; ph += 0.5) {
    let s = 0; for (let p = ph; p < n; p += lag) s += o[Math.round(p)] || 0;
    if (s > bestPS) { bestPS = s; bestPh = ph; }
  }
  const beats = [];
  for (let p = bestPh; p < n; p += lag) beats.push((p * hop + N / 2) / sr);
  return { bpm: Math.round(bpm * 10) / 10, beats };
}

function harmony(x, perc, sr, progress) {
  const N = 4096, hop = 2048, B = N / 2 + 1;
  const binPc = new Int8Array(B).fill(-1), binW = new Float32Array(B), isBass = new Uint8Array(B);
  for (let k = 1; k < B - 1; k++) {
    const f = k * sr / N;
    if (f >= 50 && f <= 2400) {
      const m = 69 + 12 * Math.log2(f / 440), r = Math.round(m), d = Math.abs(m - r);
      if (d < 0.45) { binPc[k] = ((r % 12) + 12) % 12; binW[k] = 1 - d * 1.6; isBass[k] = f <= 200 ? 1 : 0; }
    }
  }
  const chroma = [], bassC = [], energy = [];
  stftMag(x, N, hop, (t, mag) => {
    const c = new Float32Array(12), b = new Float32Array(12); let e = 0;
    for (let k = 1; k < B - 1; k++) {
      const v = mag[k]; e += v * v;
      const pc = binPc[k];
      if (pc >= 0 && v > mag[k - 1] && v >= mag[k + 1]) { const val = v * binW[k]; c[pc] += val; if (isBass[k]) b[pc] += val; }
    }
    chroma.push(c); bassC.push(b); energy.push(e);
  }, p => progress && progress(p * 0.5));
  const T = chroma.length;
  let maxE = 0; for (const e of energy) if (e > maxE) maxE = e;
  const silent = energy.map(e => e < maxE * 1e-4);
  // compresión + suavizado + normalización
  const C = [];
  for (let t = 0; t < T; t++) {
    const c = new Float32Array(12);
    for (let d = -1; d <= 1; d++) { const tt = Math.min(T - 1, Math.max(0, t + d)); const src = chroma[tt]; const w = d === 0 ? 0.5 : 0.25; for (let i = 0; i < 12; i++) c[i] += w * Math.sqrt(src[i]); }
    let m = 0; for (let i = 0; i < 12; i++) if (c[i] > m) m = c[i];
    if (m > 0) for (let i = 0; i < 12; i++) c[i] /= m;
    C.push(c);
  }
  // plantillas
  const temps = [];
  for (let root = 0; root < 12; root++) for (let qi = 0; qi < QUALITIES.length; qi++) {
    const Q = QUALITIES[qi]; const v = new Float32Array(12);
    Q.iv.forEach((iv, j) => { v[(root + iv) % 12] = Q.w[j]; });
    let nrm = 0; for (let i = 0; i < 12; i++) nrm += v[i] * v[i]; nrm = Math.sqrt(nrm);
    for (let i = 0; i < 12; i++) v[i] /= nrm;
    temps.push({ root, qi, v, bias: Q.bias });
  }
  const S = temps.length + 1; // + "N" (sin acorde)
  const em = new Float32Array(S);
  const K = 12, stay = Math.log(0.92), sw = Math.log(0.08 / (S - 1));
  let prev = new Float32Array(S), cur = new Float32Array(S);
  const back = [];
  for (let t = 0; t < T; t++) {
    const c = C[t];
    let cn = 0; for (let i = 0; i < 12; i++) cn += c[i] * c[i]; cn = Math.sqrt(cn) || 1;
    const bc = bassC[t]; let bm = 0; for (let i = 0; i < 12; i++) if (bc[i] > bm) bm = bc[i];
    for (let s = 0; s < S - 1; s++) {
      const tp = temps[s]; let dot = 0;
      for (let i = 0; i < 12; i++) dot += c[i] * tp.v[i];
      let sc = (dot / cn) * tp.bias;
      if (bm > 0) sc += 0.07 * (bc[tp.root] / bm);
      em[s] = silent[t] ? 0 : K * sc;
    }
    em[S - 1] = silent[t] ? K : K * 0.5;
    const bp = new Int16Array(S);
    if (t === 0) { for (let s = 0; s < S; s++) cur[s] = em[s]; }
    else {
      let bestPrev = 0; for (let s = 1; s < S; s++) if (prev[s] > prev[bestPrev]) bestPrev = s;
      for (let s = 0; s < S; s++) {
        const a = prev[s] + stay, b = prev[bestPrev] + sw;
        if (a >= b) { cur[s] = a + em[s]; bp[s] = s; } else { cur[s] = b + em[s]; bp[s] = bestPrev; }
      }
    }
    back.push(bp);
    const tmp = prev; prev = cur; cur = tmp;
  }
  let st = 0; for (let s = 1; s < S; s++) if (prev[s] > prev[st]) st = s;
  const path = new Int16Array(T);
  for (let t = T - 1; t >= 0; t--) { path[t] = st; st = back[t][st]; }
  const frameTime = t => (t * hop + N / 2 - hop / 2) / sr;
  let segs = [];
  for (let t = 0; t < T; t++) {
    const s = path[t];
    if (!segs.length || segs[segs.length - 1].s !== s) segs.push({ s, t0: frameTime(t), t1: frameTime(t + 1) });
    else segs[segs.length - 1].t1 = frameTime(t + 1);
  }
  segs[0].t0 = 0;
  // fusionar segmentos muy cortos
  let changed = true;
  while (changed && segs.length > 1) {
    changed = false;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].t1 - segs[i].t0 < 0.45) {
        if (i > 0) segs[i - 1].t1 = segs[i].t1; else segs[i + 1].t0 = segs[i].t0;
        segs.splice(i, 1); changed = true; break;
      }
    }
    for (let i = 1; i < segs.length; i++) if (segs[i].s === segs[i - 1].s) { segs[i - 1].t1 = segs[i].t1; segs.splice(i, 1); i--; changed = true; }
  }
  // tempo y rejilla de pulsos
  const tm = tempo(perc, sr, p => progress && progress(0.5 + p * 0.5));
  if (tm.beats.length > 4) {
    for (let i = 1; i < segs.length; i++) {
      const b = segs[i].t0; let best = null, bd = 0.2;
      for (const bt of tm.beats) { const dd = Math.abs(bt - b); if (dd < bd) { bd = dd; best = bt; } }
      if (best !== null && best > segs[i - 1].t0 + 0.2 && best < segs[i].t1 - 0.2) { segs[i - 1].t1 = best; segs[i].t0 = best; }
    }
  }
  const chords = segs.map(g => {
    if (g.s === S - 1) return { t0: g.t0, t1: g.t1, root: -1, q: 'N' };
    const tp = temps[g.s]; return { t0: g.t0, t1: g.t1, root: tp.root, q: QUALITIES[tp.qi].q };
  });
  // tonalidad
  const tot = new Float32Array(12);
  for (let t = 0; t < T; t++) if (!silent[t]) for (let i = 0; i < 12; i++) tot[i] += C[t][i];
  let bestK = { root: 0, mode: 'major', score: -2 };
  const rot = (p, r) => p.map((_, i) => p[(i - r + 12) % 12]);
  const ranking = [];
  for (let r = 0; r < 12; r++) {
    const a = pearson(Array.from(tot), rot(KK_MAJ, r)), b = pearson(Array.from(tot), rot(KK_MIN, r));
    ranking.push({ root: r, mode: 'major', score: a }, { root: r, mode: 'minor', score: b });
    if (a > bestK.score) bestK = { root: r, mode: 'major', score: a };
    if (b > bestK.score) bestK = { root: r, mode: 'minor', score: b };
  }
  ranking.sort((a, b) => b.score - a.score);
  return { chords, key: bestK, keyAlt: ranking[1], bpm: tm.bpm, beats: tm.beats, chroma: Array.from(tot) };
}

/* ---------------- NOTAS ---------------- */
const LO = 28, HI = 96, NN = HI - LO + 1; // Mi1 .. Do7

function activation(x, sr, progress) {
  const N = 4096, hop = 512, B = N / 2 + 1;
  const k0 = new Int32Array(NN), k1 = new Int32Array(NN), kf = new Float32Array(NN);
  for (let i = 0; i < NN; i++) {
    const m = LO + i, f = 440 * Math.pow(2, (m - 69) / 12);
    let a = Math.floor(f * Math.pow(2, -1 / 24) * N / sr), b = Math.ceil(f * Math.pow(2, 1 / 24) * N / sr);
    a = Math.max(1, Math.min(B - 1, a)); b = Math.max(a, Math.min(B - 1, b));
    k0[i] = a; k1[i] = b; kf[i] = f * N / sr;
  }
  const frames = [];
  stftMag(x, N, hop, (t, mag) => {
    const a = new Float32Array(NN);
    for (let i = 0; i < NN; i++) {
      let mx = 0;
      if (kf[i] < 40) { const k = Math.floor(kf[i]), fr = kf[i] - k; mx = mag[k] * (1 - fr) + mag[k + 1] * fr; }
      else for (let k = k0[i]; k <= k1[i]; k++) if (mag[k] > mx) mx = mag[k];
      a[i] = Math.log1p(40 * mx);
    }
    frames.push(a);
  }, progress);
  const sample = [];
  for (let t = 0; t < frames.length; t += 3) for (let i = 0; i < NN; i += 2) sample.push(frames[t][i]);
  sample.sort((a, b) => a - b);
  const ref = sample[Math.floor(sample.length * 0.997)] || 1;
  const T = frames.length;
  const act = new Uint8Array(T * NN);
  const actF = [];
  for (let t = 0; t < T; t++) {
    const f = new Float32Array(NN);
    for (let i = 0; i < NN; i++) { const v = Math.min(1, frames[t][i] / ref); f[i] = v; act[t * NN + i] = Math.round(v * 255); }
    actF.push(f);
  }
  return { act, actF, fps: sr / hop, offset: N / 2 / sr, T };
}

const HARM = [[12, 0.85], [19, 0.8], [24, 0.8], [28, 0.75], [31, 0.75], [34, 0.75], [36, 0.75]];
function polyNotes(A) {
  const { actF, fps, offset, T } = A;
  const notes = [];
  const active = new Int32Array(NN).fill(-1), sum = new Float32Array(NN), prevV = new Float32Array(NN);
  const on = new Uint8Array(NN);
  const close = (i, t) => {
    const st = active[i]; const len = t - st;
    if (len >= 2) notes.push({ t0: st / fps + offset - 0.5 / fps, t1: t / fps + offset - 0.5 / fps, m: LO + i, v: Math.min(1, sum[i] / len) });
    active[i] = -1; sum[i] = 0;
  };
  for (let t = 0; t < T; t++) {
    const a = actF[t]; let fmax = 0; for (let i = 0; i < NN; i++) if (a[i] > fmax) fmax = a[i];
    for (let i = 0; i < NN; i++) {
      const v = a[i];
      let o = v > 0.42 && v >= 0.55 * fmax && (i === 0 || v > a[i - 1]) && (i === NN - 1 || v >= a[i + 1]);
      if (o) for (let h = 0; h < HARM.length; h++) {
        const j = i - HARM[h][0];
        if (j >= 0 && a[j] > 0.42 && a[j] >= v * HARM[h][1]) { o = false; break; }
      }
      on[i] = o ? 1 : 0;
      if (o) {
        if (active[i] >= 0 && v - prevV[i] > 0.22 && t - active[i] >= 3) { close(i, t); }
        if (active[i] < 0) { active[i] = t; sum[i] = 0; }
        sum[i] += v;
      } else if (active[i] >= 0) close(i, t);
      prevV[i] = v;
    }
  }
  for (let i = 0; i < NN; i++) if (active[i] >= 0) close(i, T);
  notes.sort((a, b) => a.t0 - b.t0 || a.m - b.m);
  return notes;
}

function yinNotes(x, sr, progress) {
  const W = 512, hop = 256, tauMin = Math.floor(sr / 1100), tauMax = Math.ceil(sr / 65);
  const nF = Math.max(0, Math.floor((x.length - W - tauMax) / hop));
  const d = new Float64Array(tauMax + 1);
  const pitch = new Float32Array(nF), rmsA = new Float32Array(nF);
  let rmsMax = 0;
  for (let t = 0; t < nF; t++) {
    const s = t * hop; let e = 0;
    for (let j = 0; j < W; j++) e += x[s + j] * x[s + j];
    rmsA[t] = Math.sqrt(e / W); if (rmsA[t] > rmsMax) rmsMax = rmsA[t];
  }
  for (let t = 0; t < nF; t++) {
    pitch[t] = 0;
    if (rmsA[t] < rmsMax * 0.04) continue;
    const s = t * hop;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let j = 0; j < W; j++) { const df = x[s + j] - x[s + j + tau]; sum += df * df; }
      d[tau] = sum;
    }
    let run = 0, found = -1, gmin = 1e9, gtau = -1;
    const dp = new Float64Array(tauMax + 1); dp[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; dp[tau] = run > 0 ? d[tau] * tau / run : 1; }
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (dp[tau] < gmin) { gmin = dp[tau]; gtau = tau; }
      if (found < 0 && dp[tau] < 0.15) { while (tau + 1 < tauMax && dp[tau + 1] < dp[tau]) tau++; found = tau; break; }
    }
    let tau = found >= 0 ? found : (gmin < 0.3 ? gtau : -1);
    if (tau < 0) continue;
    let ft = tau;
    if (tau > 1 && tau < tauMax) { const a = dp[tau - 1], b = dp[tau], c = dp[tau + 1]; const den = a - 2 * b + c; if (den !== 0) ft = tau + 0.5 * (a - c) / den; }
    const f = sr / ft;
    pitch[t] = 69 + 12 * Math.log2(f / 440);
    if (progress && (t & 511) === 0) progress(t / nF);
  }
  // mediana 5 sobre tramos sonoros
  const pm = new Float32Array(nF);
  for (let t = 0; t < nF; t++) {
    if (!pitch[t]) continue;
    const arr = [];
    for (let k = -2; k <= 2; k++) { const v = pitch[t + k]; if (v) arr.push(v); }
    arr.sort((a, b) => a - b); pm[t] = arr[arr.length >> 1];
  }
  const fps = sr / hop, off = W / 2 / sr;
  const notes = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.n >= 4) { cur.vals.sort((a, b) => a - b); const m = Math.round(cur.vals[cur.vals.length >> 1]); notes.push({ t0: cur.s / fps + off, t1: (cur.e + 1) / fps + off, m, v: Math.min(1, cur.rms / cur.n / (rmsMax * 0.5)) }); }
    cur = null;
  };
  for (let t = 0; t < nF; t++) {
    const p = pm[t];
    if (!p) { flush(); continue; }
    if (cur && Math.abs(p - cur.ref) <= 0.6) { cur.e = t; cur.n++; cur.vals.push(p); cur.rms += rmsA[t]; cur.ref = cur.ref * 0.8 + p * 0.2; }
    else { flush(); cur = { s: t, e: t, n: 1, vals: [p], ref: p, rms: rmsA[t] }; }
  }
  flush();
  // fusionar huecos cortos con la misma nota
  const merged = [];
  for (const n of notes) {
    const last = merged[merged.length - 1];
    if (last && last.m === n.m && n.t0 - last.t1 < 0.06) last.t1 = n.t1; else merged.push(n);
  }
  return merged.filter(n => n.m >= LO && n.m <= HI);
}

function notes(x, sr, mode, progress) {
  const A = activation(x, sr, p => progress && progress(p * (mode === 'mono' ? 0.4 : 0.9)));
  const list = mode === 'mono' ? yinNotes(x, sr, p => progress && progress(0.4 + p * 0.6)) : polyNotes(A);
  return { notes: list, act: A.act, fps: A.fps, offset: A.offset, T: A.T, lo: LO, hi: HI };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof module === 'undefined') {
  self.onmessage = (e) => {
    const d = e.data;
    const progress = p => self.postMessage({ type: 'progress', id: d.id, p });
    try {
      if (d.type === 'harmony') {
        const r = harmony(d.x, d.perc || d.x, d.sr, progress);
        self.postMessage({ type: 'harmony', id: d.id, result: r });
      } else if (d.type === 'notes') {
        const r = notes(d.x, d.sr, d.mode, progress);
        self.postMessage({ type: 'notes', id: d.id, result: r }, [r.act.buffer]);
      }
    } catch (err) {
      self.postMessage({ type: 'error', id: d.id, message: String(err && err.message || err) });
    }
  };
}
if (typeof module !== 'undefined') module.exports = { harmony, notes };
