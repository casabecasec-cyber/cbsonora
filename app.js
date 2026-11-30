/* SONARA Studio · separación de pistas y visualización de notas
 * 100 % estático (Netlify). La IA en la nube usa funciones de Netlify + Replicate (Demucs).
 */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60), x = Math.floor(s % 60); return `${m}:${String(x).padStart(2, '0')}`; };
const fmt1 = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`; };

const STEM_META = {
  vocals: { label: 'Voz', icon: '🎤', color: '#f472b6', desc: 'Voz principal y coros' },
  backing: { label: 'Coros', icon: '👥', color: '#fb7185', desc: 'Voces de fondo y dobles' },
  drums: { label: 'Batería', icon: '🥁', color: '#f59e0b', desc: 'Percusión y golpes' },
  kick: { label: 'Bombo', icon: '🥁', color: '#f59e0b', desc: 'Bombo y golpes graves' },
  snare: { label: 'Caja y toms', icon: '🪘', color: '#fbbf24', desc: 'Caja, toms y percusión media' },
  cymbals: { label: 'Platillos', icon: '🔔', color: '#fde68a', desc: 'Hi-hat, crash y ride' },
  bass: { label: 'Bajo', icon: '🎸', color: '#22d3ee', desc: 'Bajo y graves' },
  guitar: { label: 'Guitarra', icon: '🎸', color: '#34d399', desc: 'Guitarras' },
  piano: { label: 'Piano', icon: '🎹', color: '#60a5fa', desc: 'Piano y teclados' },
  other: { label: 'Otros', icon: '🎻', color: '#a78bfa', desc: 'Resto de instrumentos' },
  original: { label: 'Original', icon: '♫', color: '#94a3b8', note: '#22d3ee', desc: 'Mezcla completa' },
};
const ORDER = ['vocals', 'backing', 'drums', 'kick', 'snare', 'cymbals', 'bass', 'guitar', 'piano', 'other', 'original'];
const VOCAL_IDS = ['vocals', 'backing'], DRUM_IDS = ['drums', 'kick', 'snare', 'cymbals'];
const NAMES = {
  latin: { sharp: ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'], flat: ['Do', 'Reb', 'Re', 'Mib', 'Mi', 'Fa', 'Solb', 'Sol', 'Lab', 'La', 'Sib', 'Si'] },
  anglo: { sharp: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], flat: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] },
};
const ANGLO_KEY = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const QUAL_IV = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], dim: [0, 3, 6], sus4: [0, 5, 7] };

const S = {
  ctx: null, engine: null, fileName: '', original: null,
  stems: {}, separated: false, engineUsed: '',
  harmony: null, notes: {}, notesPending: {},
  notation: localStorage.getItem('sonara.notation') || 'latin',
  flats: false, transpose: 0, tab: 'mixer',
  chordIdx: -2, noteZoom: 150, rollDrag: null, rollOffset: 0,
  loop: { a: null, b: null, on: false },
};

/* ============ utilidades ============ */
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); }
function busy(title, sub = '', pct = null, cancel = null) {
  const b = $('#busy');
  if (title === false) { b.hidden = true; return; }
  b.hidden = false; $('#busyTitle').textContent = title; $('#busySub').textContent = sub;
  $('#busyBar').style.width = pct == null ? '0%' : `${Math.round(pct * 100)}%`;
  $('#busyBar').parentElement.style.visibility = pct == null ? 'hidden' : 'visible';
  const c = $('#busyCancel'); c.hidden = !cancel; c.onclick = cancel;
}
function fitCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w: c.clientWidth, h: c.clientHeight };
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const baseName = () => (S.fileName || 'cancion').replace(/\.[^.]+$/, '');
const pcName = pc => NAMES[S.notation][S.flats ? 'flat' : 'sharp'][((pc % 12) + 12) % 12];
const noteName = m => pcName(m) + (Math.floor(m / 12) - 1);
function chordLabel(c, tr = S.transpose) {
  if (!c || c.root < 0) return '—';
  return pcName(c.root + tr) + c.q;
}

/* ============ audio ============ */
function getCtx() {
  if (!S.ctx) { S.ctx = new (window.AudioContext || window.webkitAudioContext)(); S.engine = new Engine(S.ctx); }
  return S.ctx;
}
function buildBuffer(L, R, sr) { const b = getCtx().createBuffer(2, L.length, sr); b.copyToChannel(L, 0); b.copyToChannel(R, 1); return b; }
function mixBuffers(bufs) {
  bufs = bufs.filter(Boolean); if (!bufs.length) return null;
  const len = Math.max(...bufs.map(b => b.length)), sr = bufs[0].sampleRate;
  const out = getCtx().createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const o = out.getChannelData(ch);
    for (const b of bufs) { const d = b.getChannelData(Math.min(ch, b.numberOfChannels - 1)); for (let i = 0; i < d.length; i++) o[i] += d[i]; }
  }
  return out;
}
async function toMono(buffer, sr = 11025) {
  try {
    const len = Math.max(1, Math.ceil(buffer.duration * sr));
    const oc = new OfflineAudioContext(1, len, sr);
    const s = oc.createBufferSource(); s.buffer = buffer; s.connect(oc.destination); s.start();
    return (await oc.startRendering()).getChannelData(0);
  } catch (e) {
    // respaldo: 22050 Hz + diezmado ×2
    const len = Math.max(1, Math.ceil(buffer.duration * 22050));
    const oc = new OfflineAudioContext(1, len, 22050);
    const s = oc.createBufferSource(); s.buffer = buffer; s.connect(oc.destination); s.start();
    const d = (await oc.startRendering()).getChannelData(0);
    const o = new Float32Array(Math.floor(d.length / 2)); for (let i = 0; i < o.length; i++) o[i] = 0.5 * (d[2 * i] + d[2 * i + 1]);
    return o;
  }
}
async function resampleStereo(buffer, sr) {
  const oc = new OfflineAudioContext(2, Math.ceil(buffer.duration * sr), sr);
  const s = oc.createBufferSource(); s.buffer = buffer; s.connect(oc.destination); s.start();
  return oc.startRendering();
}
function encodeWav(buffer) {
  const nCh = Math.min(2, buffer.numberOfChannels), len = buffer.length, sr = buffer.sampleRate;
  const ab = new ArrayBuffer(44 + len * nCh * 2), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + len * nCh * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nCh, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * nCh * 2, true); v.setUint16(32, nCh * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, len * nCh * 2, true);
  const out = new Int16Array(ab, 44); const chs = []; for (let c = 0; c < nCh; c++) chs.push(buffer.getChannelData(c));
  let o = 0;
  for (let i = 0; i < len; i++) for (let c = 0; c < nCh; c++) { const s = clamp(chs[c][i], -1, 1); out[o++] = s < 0 ? s * 0x8000 : s * 0x7fff; }
  return new Blob([ab], { type: 'audio/wav' });
}
function computePeaks(buffer, n = 1600) {
  const L = buffer.getChannelData(0), R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const step = Math.max(1, Math.floor(L.length / n)); const mn = new Float32Array(n), mx = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = 0; const s = i * step, e = Math.min(L.length, s + step);
    for (let j = s; j < e; j += 4) { const v = (L[j] + R[j]) * 0.5; if (v < lo) lo = v; if (v > hi) hi = v; }
    mn[i] = lo; mx[i] = hi;
  }
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, -mn[i], mx[i]);
  return { mn, mx, peak: peak || 1 };
}
function drawWave(canvas, peaks, color, opts = {}) {
  const { g, w, h } = fitCanvas(canvas);
  g.clearRect(0, 0, w, h);
  const n = peaks.mn.length, mid = h / 2, sc = (h / 2 - 2) / (opts.normalize ? peaks.peak : 1);
  if (opts.grad) { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#22d3ee'); gr.addColorStop(1, '#a78bfa'); g.fillStyle = gr; }
  else g.fillStyle = color;
  g.globalAlpha = opts.alpha ?? 0.9;
  const bw = w / n;
  for (let i = 0; i < n; i++) {
    const y1 = mid - peaks.mx[i] * sc, y2 = mid - peaks.mn[i] * sc;
    g.fillRect(i * bw, y1, Math.max(1, bw), Math.max(1, y2 - y1));
  }
  g.globalAlpha = 1;
}

class Engine {
  constructor(ctx) {
    this.ctx = ctx; this.master = ctx.createGain(); this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 512;
    this.master.connect(this.analyser); this.analyser.connect(ctx.destination);
    this.tracks = []; this.sources = []; this.playing = false; this.offset = 0; this.startAt = 0; this.rate = 1; this.duration = 0;
  }
  setTracks(list) {
    const was = this.playing, pos = this.position;
    if (was) this.pause();
    this.tracks.forEach(t => { try { t.pan.disconnect(); } catch { } });
    this.tracks = list.map(t => {
      const gain = this.ctx.createGain(), pan = this.ctx.createStereoPanner();
      gain.connect(pan); pan.connect(this.master);
      return Object.assign(t, { gain, pan });
    });
    this.duration = Math.max(0, ...this.tracks.map(t => t.buffer.duration));
    this.applyMix(true);
    this.offset = Math.min(pos, this.duration);
    if (was) this.play();
  }
  applyMix(now) {
    const anySolo = this.tracks.some(t => t.solo);
    for (const t of this.tracks) {
      const audible = !t.muted && (!anySolo || t.solo);
      const v = audible ? t.vol : 0;
      if (now) t.gain.gain.value = v; else t.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
      t.pan.pan.value = t.panV || 0;
    }
  }
  get position() {
    if (!this.playing) return this.offset;
    return Math.min(this.duration, this.offset + Math.max(0, this.ctx.currentTime - this.startAt) * this.rate);
  }
  play() {
    if (!this.tracks.length) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (this.offset >= this.duration - 0.05) this.offset = 0;
    const when = this.ctx.currentTime + 0.04;
    this.sources = this.tracks.map(t => {
      const s = this.ctx.createBufferSource(); s.buffer = t.buffer; s.playbackRate.value = this.rate; s.connect(t.gain);
      if (this.offset < t.buffer.duration) s.start(when, this.offset);
      return s;
    });
    this.startAt = when; this.playing = true;
  }
  stopSources() { this.sources.forEach(s => { try { s.stop(); } catch { } try { s.disconnect(); } catch { } }); this.sources = []; }
  pause() { if (!this.playing) return; this.offset = this.position; this.stopSources(); this.playing = false; }
  seek(t) { const was = this.playing; if (was) { this.stopSources(); this.playing = false; } this.offset = clamp(t, 0, this.duration); if (was) this.play(); }
  setRate(r) {
    const p = this.position; this.rate = r;
    if (this.playing) { this.offset = p; this.startAt = this.ctx.currentTime; this.sources.forEach(s => s.playbackRate.setValueAtTime(r, this.ctx.currentTime)); }
  }
}

/* ============ carga de archivos ============ */
async function loadFile(file) {
  if (!file) return;
  getCtx();
  S.engine.pause();
  busy('Decodificando audio…', file.name);
  try {
    const ab = await file.arrayBuffer();
    const buf = await new Promise((res, rej) => { const p = S.ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
    if (buf.duration > 15 * 60) toast('Canción muy larga: el análisis puede tardar y usar mucha memoria.', 5000);
    S.fileName = file.name; S.original = buf; S.stems = {}; S.separated = false; S.engineUsed = '';
    S.harmony = null; S.notes = {}; S.notesPending = {}; S.transpose = 0; S.chordIdx = -2;
    S.loop = { a: null, b: null, on: false };
    S.peaks = computePeaks(buf);
    $('#welcome').hidden = true; $('#studio').hidden = false; $('#transport').hidden = false;
    ['#btnNew', '#btnSeparate', '#exportWrap'].forEach(s => $(s).hidden = false);
    $('#songTitle').textContent = file.name;
    $('#tDur').textContent = fmt(buf.duration);
    document.title = `${baseName()} · SONARA`;
    setTracks();
    S.engine.seek(0);
    updateLoopUI();
    busy(false);
    runHarmony();
  } catch (e) {
    console.error(e); busy(false);
    toast('No se pudo leer el archivo. Prueba con MP3 o WAV.', 5000);
  }
}

function setTracks() {
  const list = [];
  const old = Object.fromEntries((S.engine.tracks || []).map(t => [t.id, t]));
  if (S.separated) {
    for (const id of ORDER) if (S.stems[id]) list.push({ id, buffer: S.stems[id], vol: old[id]?.vol ?? 1, panV: old[id]?.panV ?? 0, muted: old[id]?.muted ?? false, solo: false });
    list.push({ id: 'original', buffer: S.original, vol: 1, panV: 0, muted: true, solo: false });
  } else list.push({ id: 'original', buffer: S.original, vol: 1, panV: 0, muted: false, solo: false });
  list.forEach(t => { t.peaks = t.id === 'original' ? S.peaks : computePeaks(t.buffer, 900); });
  S.engine.setTracks(list);
  renderStems(); drawOverview(); fillNoteSources(); updateInfoChips();
}

/* ============ mezclador ============ */
function renderStems() {
  const box = $('#stems'); box.innerHTML = '';
  $('#sepBanner').hidden = S.separated;
  for (const t of S.engine.tracks) {
    const m = { ...STEM_META[t.id] };
    if (t.id === 'vocals' && S.stems.backing) { m.label = 'Voz principal'; m.desc = 'Voz solista (centro)'; }
    const row = document.createElement('div'); row.className = 'stem'; row.dataset.id = t.id;
    row.innerHTML = `
      <div class="stem-name"><div class="stem-ico" style="background:${m.color}22;color:${m.color}">${m.icon}</div>
        <div><b>${m.label}</b><small>${t.id === 'original' && S.separated ? 'Referencia (silenciada)' : m.desc}</small></div></div>
      <div class="stem-wave"><canvas></canvas><div class="playhead"></div></div>
      <div class="stem-ctl">
        <button class="ms m ${t.muted ? 'on' : ''}" title="Silenciar">M</button>
        <button class="ms s ${t.solo ? 'on' : ''}" title="Solo">S</button>
        <div class="sliders">
          <label>Vol <input type="range" class="vol" min="0" max="1.5" step="0.01" value="${t.vol}"></label>
          <label>Pan <input type="range" class="pan" min="-1" max="1" step="0.05" value="${t.panV}"></label>
        </div>
        <button class="ms dl" title="Descargar WAV">⇩</button>
      </div>`;
    box.appendChild(row);
    row.querySelector('.m').onclick = () => { t.muted = !t.muted; S.engine.applyMix(); refreshStemStates(); };
    row.querySelector('.s').onclick = () => { t.solo = !t.solo; S.engine.applyMix(); refreshStemStates(); };
    row.querySelector('.vol').oninput = e => { t.vol = +e.target.value; S.engine.applyMix(); };
    row.querySelector('.pan').oninput = e => { t.panV = +e.target.value; S.engine.applyMix(); };
    row.querySelector('.pan').ondblclick = e => { e.target.value = 0; t.panV = 0; S.engine.applyMix(); };
    row.querySelector('.dl').onclick = () => { download(encodeWav(t.buffer), `${baseName()} - ${m.label}.wav`); };
    row.querySelector('.stem-wave').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); S.engine.seek((e.clientX - r.left) / r.width * S.engine.duration); };
    t.row = row;
  }
  requestAnimationFrame(() => S.engine.tracks.forEach(t => t.row && drawWave(t.row.querySelector('canvas'), t.peaks, STEM_META[t.id].color, { normalize: true, alpha: .85 })));
  refreshStemStates();
}
function refreshStemStates() {
  const anySolo = S.engine.tracks.some(t => t.solo);
  for (const t of S.engine.tracks) {
    if (!t.row) continue;
    t.row.querySelector('.m').classList.toggle('on', t.muted);
    t.row.querySelector('.s').classList.toggle('on', t.solo);
    t.row.classList.toggle('off', t.muted || (anySolo && !t.solo));
  }
}
function applyPreset(p) {
  if (!S.separated && p !== 'all') { toast('Primero separa las pistas ✦'); return; }
  const on = {
    all: id => id !== 'original' || !S.separated,
    karaoke: id => !VOCAL_IDS.includes(id) && id !== 'original',
    acapella: id => VOCAL_IDS.includes(id),
    nodrums: id => !DRUM_IDS.includes(id) && id !== 'original',
    nobass: id => id !== 'bass' && id !== 'original',
    rhythm: id => DRUM_IDS.includes(id) || id === 'bass',
    leadonly: id => id === 'vocals',
  }[p];
  S.engine.tracks.forEach(t => { t.solo = false; t.muted = !on(t.id); });
  S.engine.applyMix(); refreshStemStates();
}

/* ============ vista general ============ */
function drawOverview() {
  if (!S.peaks) return;
  drawWave($('#ovCanvas'), S.peaks, '', { grad: true, normalize: true, alpha: .8 });
  drawChordStrip();
}
function drawChordStrip() {
  const c = $('#chordStrip'); const { g, w, h } = fitCanvas(c);
  g.clearRect(0, 0, w, h); g.fillStyle = '#0d1322'; g.fillRect(0, 0, w, h);
  const H = S.harmony, D = S.engine.duration || 1;
  if (!H) { g.fillStyle = '#6b7792'; g.font = '12px Inter'; g.fillText('Analizando acordes…', 8, 17); return; }
  g.font = '600 12px Inter'; g.textBaseline = 'middle';
  H.chords.forEach((ch, i) => {
    const x0 = ch.t0 / D * w, x1 = ch.t1 / D * w;
    g.fillStyle = ch.root < 0 ? '#11182a' : (i % 2 ? '#1a2440' : '#1f2b4c');
    if (i === S.chordIdx) g.fillStyle = '#3a3170';
    g.fillRect(x0, 0, Math.max(1, x1 - x0 - 1), h);
    const lab = chordLabel(ch);
    if (x1 - x0 > g.measureText(lab).width + 6 && ch.root >= 0) { g.fillStyle = i === S.chordIdx ? '#fff' : '#c4cce0'; g.fillText(lab, x0 + 4, h / 2); }
  });
}
function setupOverview() {
  const wrap = $('#ovWrap');
  let down = null;
  wrap.addEventListener('pointerdown', e => {
    const r = wrap.getBoundingClientRect(); down = { x: e.clientX, r, drag: false }; wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', e => {
    if (!down) return;
    if (Math.abs(e.clientX - down.x) > 6) down.drag = true;
    if (down.drag) {
      const D = S.engine.duration, a = (Math.min(down.x, e.clientX) - down.r.left) / down.r.width * D, b = (Math.max(down.x, e.clientX) - down.r.left) / down.r.width * D;
      S.loop = { a: clamp(a, 0, D), b: clamp(b, 0, D), on: true }; updateLoopUI();
    }
  });
  wrap.addEventListener('pointerup', e => {
    if (!down) return;
    if (!down.drag) S.engine.seek((e.clientX - down.r.left) / down.r.width * S.engine.duration);
    else if (S.loop.b - S.loop.a > 0.2) { S.engine.seek(S.loop.a); toast(`Bucle ${fmt1(S.loop.a)} → ${fmt1(S.loop.b)}`); }
    down = null;
  });
  $('#chordStrip').addEventListener('click', e => { const r = e.currentTarget.getBoundingClientRect(); S.engine.seek((e.clientX - r.left) / r.width * S.engine.duration); });
}
function updateLoopUI() {
  const L = S.loop, reg = $('#loopRegion'), D = S.engine?.duration || 1;
  $('#btnA').classList.toggle('on', L.a != null);
  $('#btnB').classList.toggle('on', L.b != null);
  $('#btnLoop').classList.toggle('on', L.on && L.a != null && L.b != null);
  if (L.a != null && L.b != null && L.b > L.a) {
    reg.hidden = false; reg.style.left = `${L.a / D * 100}%`; reg.style.width = `${(L.b - L.a) / D * 100}%`; reg.classList.toggle('off', !L.on);
  } else reg.hidden = true;
}
function updateInfoChips() {
  const H = S.harmony, ch = [];
  ch.push(`<span class="chip">Duración <b>${fmt(S.original?.duration)}</b></span>`);
  ch.push(`<span class="chip">${S.original?.sampleRate / 1000} kHz · ${S.original?.numberOfChannels > 1 ? 'estéreo' : 'mono'}</span>`);
  if (H) {
    ch.push(`<span class="chip acc">Tonalidad <b>${keyLabel(H.key)}</b></span>`);
    if (H.bpm) ch.push(`<span class="chip acc">Tempo <b>${Math.round(H.bpm)} BPM</b></span>`);
  }
  if (S.separated) ch.push(`<span class="chip">Pistas: <b>${S.engineUsed}</b></span>`);
  $('#infoChips').innerHTML = ch.join('');
}
const keyLabel = k => k ? `${pcName(k.root + S.transpose)} ${k.mode === 'major' ? 'mayor' : 'menor'}` : '—';

/* ============ workers ============ */
let analysisWorker = null, reqId = 0;
const pending = new Map();
function analysis(msg, transfers, onProgress) {
  if (!analysisWorker) {
    analysisWorker = new Worker('analysis-worker.js');
    analysisWorker.onmessage = e => {
      const d = e.data, p = pending.get(d.id); if (!p) return;
      if (d.type === 'progress') p.onProgress && p.onProgress(d.p);
      else if (d.type === 'error') { pending.delete(d.id); p.rej(new Error(d.message)); }
      else { pending.delete(d.id); p.res(d.result); }
    };
  }
  const id = ++reqId;
  return new Promise((res, rej) => { pending.set(id, { res, rej, onProgress }); analysisWorker.postMessage({ ...msg, id }, transfers || []); });
}

async function runHarmony() {
  const harmBuf = S.separated ? mixBuffers([S.stems.bass, S.stems.other, S.stems.guitar, S.stems.piano]) : S.original;
  const drumBufs = DRUM_IDS.map(id => S.stems[id]).filter(Boolean);
  const percBuf = S.separated && drumBufs.length ? (drumBufs.length === 1 ? drumBufs[0] : mixBuffers(drumBufs)) : S.original;
  try {
    const x = await toMono(harmBuf), perc = percBuf === harmBuf ? x.slice() : await toMono(percBuf);
    const r = await analysis({ type: 'harmony', x, perc, sr: 11025 }, [x.buffer, perc.buffer]);
    S.harmony = r;
    S.flats = isFlatKey(r.key);
    S.chordIdx = -2;
    updateInfoChips(); drawChordStrip(); renderChordsTab();
  } catch (e) { console.error(e); toast('No se pudo analizar la armonía.'); }
}
function isFlatKey(k) {
  if (!k) return false;
  const flatMaj = [5, 10, 3, 8, 1, 6], flatMin = [2, 7, 0, 5, 10, 3];
  return (k.mode === 'major' ? flatMaj : flatMin).includes(k.root);
}

/* ============ separación ============ */
async function openSeparate() {
  if (!S.original) return;
  const d = $('#sepDialog');
  d.showModal();
  checkAICache();
  const st = $('#cloudStatus'); st.textContent = 'Comprobando configuración…'; st.classList.remove('bad');
  try {
    const r = await fetch('/.netlify/functions/status?ping=1', { headers: tokenHeader() });
    const j = await r.json();
    if (j.configured) st.textContent = '✓ Servidor configurado con REPLICATE_API_TOKEN';
    else if (j.hasToken) st.textContent = '✓ Usando el token guardado en Ajustes';
    else { st.textContent = '⚠ Falta token: configúralo en Netlify o en Ajustes ⚙'; st.classList.add('bad'); }
  } catch { st.textContent = '⚠ Funciones de Netlify no disponibles (¿abriste el archivo localmente?)'; st.classList.add('bad'); }
}
function tokenHeader() { const t = localStorage.getItem('sonara.token'); return t ? { 'x-replicate-token': t } : {}; }

let demucsW = null;
function getDemucsWorker() { if (!demucsW) demucsW = new Worker('demucs-worker.js'); return demucsW; }
function checkAICache() {
  const el = $('#aiStatus'); el.classList.remove('bad');
  el.textContent = 'Comprobando…';
  let w;
  try { w = getDemucsWorker(); } catch { el.textContent = '⚠ Tu navegador no admite este modo'; el.classList.add('bad'); return; }
  const h = e => {
    if (e.data.type !== 'check') return; w.removeEventListener('message', h);
    const c = e.data.cached, m = $('#aiModel').value;
    const need = [m, $('#aiHQ').checked ? 'ftv' : null].filter(Boolean);
    const mb = { '6s': 136, '4s': 166, ftv: 166 };
    const missing = need.filter(k => !c[k]);
    S.hasGPU = e.data.gpu;
    const speed = e.data.gpu ? 'acelerado con tarjeta gráfica' : (e.data.threads > 1 ? `procesador · ${e.data.threads} hilos` : 'procesador · 1 hilo');
    const lowMem = navigator.deviceMemory && navigator.deviceMemory < 4;
    if (lowMem) el.classList.add('bad');
    el.textContent = (lowMem ? '⚠ Poca memoria en este equipo: podría fallar. ' : '') + (missing.length ? `Primera vez: descarga única de ${missing.reduce((a, k) => a + mb[k], 0)} MB · luego queda guardado · ${speed}` : `✓ Modelo ya descargado · ${speed}`);
    $$('#aiModel option').forEach(o => { o.textContent = o.textContent.replace(/ ✓$/, '') + (c[o.value] ? ' ✓' : ''); });
  };
  w.addEventListener('message', h);
  w.postMessage({ type: 'check' });
}
function aiAttempts() {
  const list = [];
  if (S.hasGPU) list.push({ ep: 'webgpu', opt: 'basic', name: 'tarjeta gráfica' });
  list.push({ ep: 'wasm', opt: 'disabled', name: 'procesador (bajo consumo)' });
  list.push({ ep: 'wasm', opt: 'disabled', threads: 1, name: 'procesador · 1 hilo' });
  return list;
}
async function separateBrowserAI() {
  let buf = S.original;
  if (buf.sampleRate !== 44100) { busy('Preparando audio…', 'Convirtiendo a 44.1 kHz', null); buf = await resampleStereo(buf, 44100); }
  const attempts = aiAttempts();
  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    try {
      const stems = await runAIAttempt(buf, attempts[i]);
      if (i > 0) toast(`✓ Separado usando ${attempts[i].name}`, 4000);
      return stems;
    } catch (e) {
      if (e.message === 'cancelado') throw e;
      lastErr = e; console.warn('Intento IA fallido', attempts[i], e);
      if (/descargar el modelo|conexión/i.test(e.message)) throw e;
      if (i < attempts.length - 1) busy('Reintentando…', `Cambiando a ${attempts[i + 1].name}`, null);
    }
  }
  if (/bad_alloc|memory|memoria|allocat/i.test(lastErr?.message || '')) throw new Error('Tu navegador no tiene memoria suficiente para el modelo de IA. Cierra otras pestañas, usa Chrome/Edge en computadora, o prueba «IA en la nube».');
  throw lastErr;
}
function runAIAttempt(buf, att) {
  return new Promise((res, rej) => {
    if (demucsW) { demucsW.terminate(); demucsW = null; } // proceso limpio en cada intento
    const w = getDemucsWorker();
    const L = buf.getChannelData(0).slice(), R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
    const model = $('#aiModel').value, hq = $('#aiHQ').checked;
    let cancelled = false, engineLabel = att.name;
    const cancel = () => { cancelled = true; w.terminate(); demucsW = null; busy(false); rej(new Error('cancelado')); };
    busy('IA en tu navegador', 'Preparando el modelo…', 0, cancel);
    const h = e => {
      const d = e.data; if (cancelled) return;
      if (d.type === 'download') busy('Descargando modelo de IA (solo la primera vez)', `${d.label} · ${(d.got / 1e6).toFixed(0)} de ${(d.total / 1e6).toFixed(0)} MB`, d.got / d.total, cancel);
      else if (d.type === 'status') busy('IA en tu navegador', d.text, null, cancel);
      else if (d.type === 'engine') { engineLabel = d.label; console.info('SONARA motor IA:', d.ep); }
      else if (d.type === 'warn') toast(d.text, 6000);
      else if (d.type === 'progress') busy('Separando con IA (HT-Demucs)…', `${d.label} · ${engineLabel} · bloque ${d.chunk}/${d.chunks} · quedan ~${fmtEta(d.eta)}`, d.p, cancel);
      else if (d.type === 'done') {
        w.removeEventListener('message', h);
        w.terminate(); demucsW = null; // libera la memoria del modelo
        const stems = {};
        for (const [k, [a, b]] of Object.entries(d.stems)) {
          let e2 = 0; for (let i = 0; i < a.length; i += 64) e2 += a[i] * a[i] + b[i] * b[i];
          if (e2 > 1e-6 || ['vocals', 'drums', 'bass', 'other'].includes(k)) stems[k] = buildBuffer(a, b, 44100);
        }
        res(stems);
      } else if (d.type === 'error') { w.removeEventListener('message', h); w.terminate(); demucsW = null; rej(new Error(d.message)); }
    };
    w.addEventListener('message', h);
    w.onerror = ev => { w.terminate(); demucsW = null; rej(new Error(ev.message || 'El proceso de IA se detuvo (posible falta de memoria)')); };
    w.postMessage({ type: 'run', L, R, model, hqVocals: hq, ep: att.ep, opt: att.opt, threads: att.threads, overrides: window.SONARA_MODEL_OVERRIDES || {} }, [L.buffer, R.buffer]);
  });
}
const fmtEta = s => s > 90 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`;

function splitStem(op, buffer) {
  return new Promise((res, rej) => {
    const L = buffer.getChannelData(0).slice(), R = (buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)).slice();
    const w = new Worker('sep-worker.js');
    const title = op === 'vocals' ? 'Separando voz principal y coros…' : 'Dividiendo batería (bombo, caja, platillos)…';
    w.onmessage = e => {
      const d = e.data;
      if (d.type === 'progress') busy(title, '', d.p);
      else if (d.type === 'done') { w.terminate(); const out = {}; for (const [k, [a, b]] of Object.entries(d.stems)) out[k] = buildBuffer(a, b, buffer.sampleRate); res(out); }
      else if (d.type === 'error') { w.terminate(); rej(new Error(d.message)); }
    };
    w.onerror = e => { w.terminate(); rej(new Error(e.message)); };
    w.postMessage({ op, L, R, sr: buffer.sampleRate }, [L.buffer, R.buffer]);
  });
}
async function applyExtras(stems) {
  if ($('#xBacking').checked && stems.vocals) {
    const r = await splitStem('vocals', stems.vocals);
    const en = b => { const d = b.getChannelData(0); let e = 0; for (let i = 0; i < d.length; i += 32) e += d[i] * d[i]; return e; };
    if (en(r.backing) > 0.02 * en(stems.vocals)) { stems.vocals = r.vocals; stems.backing = r.backing; }
    else toast('No se detectaron coros separables (voz en mono): se mantiene una sola pista de voz.', 5000);
  }
  if ($('#xDrums').checked && stems.drums) {
    const r = await splitStem('drums', stems.drums);
    delete stems.drums; Object.assign(stems, r);
  }
  return stems;
}

function separateLocal() {
  return new Promise((res, rej) => {
    const buf = S.original;
    const L = buf.getChannelData(0).slice(), R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
    const w = new Worker('sep-worker.js');
    const t0 = performance.now();
    busy('Separando pistas en tu dispositivo…', 'Análisis espectral armónico/percusivo y estéreo', 0, () => { w.terminate(); busy(false); rej(new Error('cancelado')); });
    w.onmessage = e => {
      const d = e.data;
      if (d.type === 'progress') {
        const el = (performance.now() - t0) / 1000, eta = d.p > 0.03 ? el / d.p - el : 0;
        busy('Separando pistas en tu dispositivo…', eta ? `Quedan ~${Math.ceil(eta)} s` : 'Iniciando…', d.p, () => { w.terminate(); busy(false); rej(new Error('cancelado')); });
      } else if (d.type === 'done') {
        w.terminate();
        const stems = {};
        for (const [k, [a, b]] of Object.entries(d.stems)) stems[k] = buildBuffer(a, b, buf.sampleRate);
        if (d.mono) toast('Archivo mono: la voz no se puede aislar por estéreo. Usa IA en la nube para mejores resultados.', 7000);
        res(stems);
      } else if (d.type === 'error') { w.terminate(); rej(new Error(d.message)); }
    };
    w.onerror = e => { w.terminate(); rej(new Error(e.message || 'Error en el proceso de separación')); };
    w.postMessage({ L, R, sr: buf.sampleRate, opts: { vocalFocus: +$('#optVocal').value, bassCut: +$('#optBass').value } }, [L.buffer, R.buffer]);
  });
}

async function encodeMp3() {
  let buf = S.original;
  if (![44100, 48000, 32000].includes(buf.sampleRate)) buf = await resampleStereo(buf, 44100);
  const maxBytes = 5.3e6;
  const kbps = [128, 112, 96, 80, 64, 56, 48, 40, 32].find(k => k * 1000 / 8 * buf.duration < maxBytes);
  if (!kbps) throw new Error('La canción es demasiado larga para subirla (máx. ~22 min).');
  const L = buf.getChannelData(0).slice(), R = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
  return new Promise((res, rej) => {
    const w = new Worker('mp3-worker.js');
    w.onmessage = e => {
      const d = e.data;
      if (d.type === 'progress') busy('Preparando audio…', `Comprimiendo a MP3 ${kbps} kbps`, d.p * 0.2);
      else if (d.type === 'done') { w.terminate(); res(d.blob); }
      else { w.terminate(); rej(new Error(d.message)); }
    };
    w.onerror = e => { w.terminate(); rej(new Error('No se pudo iniciar el codificador MP3')); };
    w.postMessage({ L, R, sr: buf.sampleRate, kbps }, [L.buffer, R.buffer]);
  });
}

async function separateCloud(model) {
  let cancelled = false;
  const cancel = () => { cancelled = true; busy(false); };
  busy('Preparando audio…', 'Comprimiendo para subir', 0, cancel);
  const mp3 = await encodeMp3();
  if (cancelled) throw new Error('cancelado');
  busy('Subiendo a la nube…', `${(mp3.size / 1e6).toFixed(1)} MB`, 0.22, cancel);
  const r = await fetch('/.netlify/functions/separate', { method: 'POST', headers: { 'content-type': 'audio/mpeg', 'x-model': model, ...tokenHeader() }, body: mp3 });
  const j = await r.json().catch(() => ({ error: `Error ${r.status} del servidor` }));
  if (!r.ok) throw new Error(j.error || 'Error al iniciar la separación');
  const t0 = Date.now(); let st;
  const expected = model === 'htdemucs_ft' ? 360 : 120;
  while (true) {
    await sleep(3500);
    if (cancelled) throw new Error('cancelado');
    const s = await fetch(`/.netlify/functions/status?id=${j.id}`, { headers: tokenHeader() });
    st = await s.json().catch(() => ({}));
    const el = (Date.now() - t0) / 1000;
    const label = { starting: 'Iniciando servidor de IA (puede tardar si estaba en reposo)…', processing: 'La IA está separando las pistas…' }[st.status] || st.status || '…';
    busy('Separación con IA (Demucs)', `${label} · ${Math.round(el)} s`, 0.25 + 0.65 * Math.min(0.97, el / expected), cancel);
    if (st.status === 'succeeded') break;
    if (st.status === 'failed' || st.status === 'canceled' || st.error) throw new Error(st.error || 'La separación falló en el servidor');
    if (el > 900) throw new Error('Tiempo de espera agotado');
  }
  const urls = normalizeOutput(st.output);
  if (!Object.keys(urls).length) throw new Error('La IA no devolvió pistas');
  const stems = {}; let i = 0; const n = Object.keys(urls).length;
  for (const [k, u] of Object.entries(urls)) {
    if (cancelled) throw new Error('cancelado');
    busy('Descargando pistas…', STEM_META[k]?.label || k, 0.9 + 0.1 * (i++ / n), cancel);
    const ab = await fetchStem(u);
    stems[k] = await new Promise((res, rej) => { const p = S.ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
  }
  return stems;
}
function normalizeOutput(out) {
  const res = {}; const keys = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];
  const pick = (name, url) => { const k = keys.find(k => name.toLowerCase().includes(k)); if (k && typeof url === 'string' && !res[k]) res[k] = url; };
  if (Array.isArray(out)) out.forEach(u => typeof u === 'string' && pick(u.split('/').pop(), u));
  else if (out && typeof out === 'object') for (const [k, v] of Object.entries(out)) { if (typeof v === 'string') pick(k, v); }
  else if (typeof out === 'string') pick(out.split('/').pop(), out);
  return res;
}
async function fetchStem(url) {
  try { const r = await fetch(url); if (!r.ok) throw 0; return await r.arrayBuffer(); }
  catch { const r = await fetch('/.netlify/functions/stem?url=' + encodeURIComponent(url)); if (!r.ok) throw new Error('No se pudo descargar una pista'); return r.arrayBuffer(); }
}

async function doSeparate(engine) {
  S.engine.pause();
  try {
    let stems;
    if (engine === 'ai') { stems = await separateBrowserAI(); S.engineUsed = 'IA local'; }
    else if (engine === 'cloud') { const model = $('#cloudModel').value; stems = await separateCloud(model); S.engineUsed = 'IA nube'; }
    else { stems = await separateLocal(); S.engineUsed = 'DSP rápido'; }
    stems = await applyExtras(stems);
    S.engineUsed += ` · ${Object.keys(stems).length} pistas`;
    localStorage.setItem('sonara.engine', engine);
    S.stems = stems; S.separated = true; S.notes = {}; S.notesPending = {};
    busy('Analizando…', 'Acordes, tonalidad y tempo con las pistas separadas', null);
    setTracks();
    await runHarmony();
    busy(false);
    toast(`✓ ${Object.keys(stems).length} pistas listas`);
    if (S.tab === 'notes') ensureNotes();
  } catch (e) {
    busy(false);
    if (e.message !== 'cancelado') {
      console.error(e);
      const hint = engine === 'ai' ? ' · Si tu equipo tiene poca memoria, prueba «IA en la nube» o «Rápido».' : '';
      toast('✕ ' + e.message + hint, 9000);
    }
  }
}

/* ============ NOTAS ============ */
function fillNoteSources() {
  const sel = $('#noteSrc'); const prev = sel.dataset.sep === String(S.separated) ? sel.value : '';
  sel.dataset.sep = String(S.separated);
  const opts = S.separated ? ORDER.filter(id => S.stems[id] || id === 'original') : ['original'];
  sel.innerHTML = opts.map(id => `<option value="${id}">${STEM_META[id].label}</option>`).join('');
  if (opts.includes(prev)) sel.value = prev; else sel.value = S.separated && S.stems.vocals ? 'vocals' : 'original';
}
function noteMode(src) {
  const m = $('#noteMode').value;
  if (m !== 'auto') return m;
  return (src === 'vocals' || src === 'bass') ? 'mono' : 'poly';
}
function curNotesKey() { const src = $('#noteSrc').value; return `${src}|${noteMode(src)}`; }
async function ensureNotes() {
  if (!S.original) return;
  const key = curNotesKey();
  if (S.notes[key] || S.notesPending[key]) return;
  const [src, mode] = key.split('|');
  const buf = src === 'original' ? S.original : S.stems[src];
  if (!buf) return;
  S.notesPending[key] = true;
  setRollStatus('Detectando notas… 0 %');
  try {
    const x = await toMono(buf);
    const r = await analysis({ type: 'notes', x, sr: 11025, mode }, [x.buffer], p => { if (curNotesKey() === key) setRollStatus(`Detectando notas… ${Math.round(p * 100)} %`); });
    S.notes[key] = r;
    if (curNotesKey() === key) setRollStatus(r.notes.length ? '' : 'No se detectaron notas claras en esta pista.');
  } catch (e) { console.error(e); setRollStatus('Error al detectar notas.'); }
  delete S.notesPending[key];
}
function setRollStatus(t) { $('#rollStatus').textContent = t; }

function drawRoll(pos) {
  const c = $('#rollCanvas'); if (!c.clientWidth) return;
  const { g, w, h } = fitCanvas(c);
  g.fillStyle = '#0d1322'; g.fillRect(0, 0, w, h);
  const N = S.notes[curNotesKey()];
  const src = $('#noteSrc').value, color = STEM_META[src]?.note || STEM_META[src]?.color || '#a78bfa';
  let lo = 36, hi = 84;
  if (N && N.notes.length) {
    const ms = N.notes.map(n => n.m).sort((a, b) => a - b);
    lo = Math.max(N.lo, ms[Math.floor(ms.length * 0.02)] - 4); hi = Math.min(N.hi, ms[Math.floor(ms.length * 0.98)] + 4);
    if (hi - lo < 24) { const mid = (hi + lo) / 2; lo = Math.round(mid - 12); hi = Math.round(mid + 12); }
  }
  const keyW = 54, rows = hi - lo + 1, rh = h / rows;
  const pps = S.noteZoom;
  const follow = $('#followNotes').checked;
  const view0 = (follow ? pos : (S.rollOffset || pos)) - (w - keyW) * 0.3 / pps;
  const X = t => keyW + (t - view0) * pps;
  const Y = m => h - (m - lo + 1) * rh;
  // filas
  for (let m = lo; m <= hi; m++) {
    const black = [1, 3, 6, 8, 10].includes(m % 12);
    g.fillStyle = black ? '#0a0f1b' : '#0f1628'; g.fillRect(keyW, Y(m), w - keyW, rh);
    if (m % 12 === 0) { g.fillStyle = '#ffffff14'; g.fillRect(keyW, Y(m) + rh - 1, w - keyW, 1); }
  }
  // pulsos
  const H = S.harmony, t1 = view0 + (w - keyW) / pps;
  if (H && H.beats) {
    H.beats.forEach((b, i) => { if (b < view0 || b > t1) return; g.fillStyle = i % 4 === 0 ? '#ffffff1f' : '#ffffff0a'; g.fillRect(X(b), 0, 1, h); });
  }
  // espectro de notas
  if (N && $('#showHeat').checked) {
    const f0 = Math.max(0, Math.floor((view0 - N.offset) * N.fps)), f1 = Math.min(N.T - 1, Math.ceil((t1 - N.offset) * N.fps));
    const nn = N.hi - N.lo + 1, fw = pps / N.fps + 0.5;
    g.fillStyle = color;
    for (let f = f0; f <= f1; f++) {
      const x = X(f / N.fps + N.offset - 0.5 / N.fps);
      for (let m = lo; m <= hi; m++) {
        const v = N.act[f * nn + (m - N.lo)];
        if (v < 70) continue;
        g.globalAlpha = Math.pow((v - 70) / 185, 1.6) * 0.55;
        g.fillRect(x, Y(m) + 1, fw, rh - 2);
      }
    }
    g.globalAlpha = 1;
  }
  // notas
  const active = new Set();
  if (N) {
    g.font = `600 ${Math.max(9, Math.min(12, rh - 3))}px Inter`; g.textBaseline = 'middle';
    for (const n of N.notes) {
      if (n.t1 < view0 || n.t0 > t1 || n.m < lo || n.m > hi) continue;
      const x = X(n.t0), ww = Math.max(3, (n.t1 - n.t0) * pps), y = Y(n.m);
      const on = pos >= n.t0 && pos <= n.t1; if (on) active.add(n.m);
      g.fillStyle = on ? '#ffffff' : color; g.globalAlpha = on ? 1 : 0.35 + 0.6 * n.v;
      roundRect(g, x, y + 1, ww, rh - 2, Math.min(4, rh / 3)); g.fill();
      g.globalAlpha = 1;
      if (ww > 30 && rh >= 10) { g.fillStyle = on ? '#07101c' : '#0b0f1a'; g.fillText(noteName(n.m), x + 4, y + rh / 2); }
    }
  }
  // teclado
  for (let m = lo; m <= hi; m++) {
    const black = [1, 3, 6, 8, 10].includes(m % 12), y = Y(m);
    g.fillStyle = active.has(m) ? color : (black ? '#1b2236' : '#d9dfeb'); g.fillRect(0, y, keyW - 2, rh - (black ? 0 : 0.6));
    if (m % 12 === 0 || rh >= 13) { g.fillStyle = black ? '#9aa6bf' : '#283048'; g.font = `600 ${Math.min(11, rh - 2)}px Inter`; g.fillText(noteName(m), 4, y + rh / 2); }
  }
  g.fillStyle = '#ffffff'; g.fillRect(X(pos), 0, 2, h);
  // notas sonando ahora
  const nowEl = $('#nowNotes');
  const key = [...active].sort((a, b) => a - b).join(',');
  if (nowEl._k !== key) {
    nowEl._k = key;
    nowEl.innerHTML = active.size ? `<span class="lbl">Sonando:</span>` + [...active].sort((a, b) => a - b).map(m => `<span class="nn" style="border-color:${color}">${noteName(m)}</span>`).join('') : `<span class="lbl">${N ? 'Sin notas en este instante' : ''}</span>`;
  }
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

const LETTER = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const LETTER_F = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const ACC_S = ['', '♯', '', '♯', '', '', '♯', '', '♯', '', '♯', ''];
const ACC_F = ['', '♭', '', '♭', '', '', '♭', '', '♭', '', '♭', ''];
function drawStaff(pos) {
  const c = $('#staffCanvas'); if (!c.clientWidth) return;
  const { g, w, h } = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  const gap = 9, trebTop = 52, bassTop = trebTop + gap * 4 + gap * 6; // separación entre pentagramas
  const left = 70, span = 6, tStart = pos - 1, pps = (w - left - 10) / span;
  const X = t => left + (t - tStart) * pps;
  g.strokeStyle = '#4a5677'; g.lineWidth = 1;
  for (let i = 0; i < 5; i++) { [trebTop, bassTop].forEach(top => { g.beginPath(); g.moveTo(10, top + i * gap + .5); g.lineTo(w - 10, top + i * gap + .5); g.stroke(); }); }
  g.beginPath(); g.moveTo(10.5, trebTop); g.lineTo(10.5, bassTop + gap * 4); g.stroke();
  g.fillStyle = '#c4cce0'; g.textBaseline = 'alphabetic';
  g.font = `${gap * 7}px "Noto Music","Bravura","Segoe UI Symbol",serif`; g.fillText('𝄞', 16, trebTop + gap * 5.2);
  g.font = `${gap * 3.6}px "Noto Music","Bravura","Segoe UI Symbol",serif`; g.fillText('𝄢', 18, bassTop + gap * 3);
  // líneas de compás aproximadas (cada 4 pulsos)
  const H = S.harmony;
  if (H && H.beats) { g.strokeStyle = '#ffffff18'; H.beats.forEach((b, i) => { if (i % 4 || b < tStart || b > tStart + span) return; g.beginPath(); g.moveTo(X(b), trebTop); g.lineTo(X(b), bassTop + gap * 4); g.stroke(); }); }
  const N = S.notes[curNotesKey()];
  const src = $('#noteSrc').value, color = STEM_META[src]?.note || STEM_META[src]?.color || '#a78bfa';
  if (N) {
    const accs = S.flats ? ACC_F : ACC_S, letters = S.flats ? LETTER_F : LETTER;
    for (const n of N.notes) {
      if (n.t1 < tStart || n.t0 > tStart + span) continue;
      const pc = n.m % 12, oct = Math.floor(n.m / 12) - 1, step = oct * 7 + letters[pc];
      const treble = n.m >= 60;
      const bottomStep = treble ? 30 : 18, bottomY = (treble ? trebTop : bassTop) + gap * 4;
      const y = bottomY - (step - bottomStep) * gap / 2;
      const x = X(n.t0), on = pos >= n.t0 && pos <= n.t1;
      // líneas adicionales
      g.strokeStyle = '#6b7792';
      if (step < bottomStep) for (let s = bottomStep - 2; s >= step; s -= 2) { const ly = bottomY - (s - bottomStep) * gap / 2; g.beginPath(); g.moveTo(x - 8, ly + .5); g.lineTo(x + 8, ly + .5); g.stroke(); }
      if (step > bottomStep + 8) for (let s = bottomStep + 10; s <= step; s += 2) { const ly = bottomY - (s - bottomStep) * gap / 2; g.beginPath(); g.moveTo(x - 8, ly + .5); g.lineTo(x + 8, ly + .5); g.stroke(); }
      // duración
      g.fillStyle = color; g.globalAlpha = on ? 0.5 : 0.22;
      g.fillRect(x, y - 2, Math.max(0, (n.t1 - n.t0) * pps), 4);
      g.globalAlpha = 1;
      g.fillStyle = on ? '#ffffff' : color;
      g.beginPath(); g.ellipse(x, y, gap * 0.62, gap * 0.45, -0.35, 0, Math.PI * 2); g.fill();
      if (accs[pc]) { g.font = `${gap * 1.6}px serif`; g.fillText(accs[pc], x - gap * 1.9, y + gap * 0.5); }
    }
  }
  g.fillStyle = '#ffffffcc'; g.fillRect(X(pos), trebTop - 14, 2, bassTop + gap * 4 - trebTop + 28);
}

/* ============ ACORDES ============ */
const OPEN = {
  C: [-1, 3, 2, 0, 1, 0], C7: [-1, 3, 2, 3, 1, 0], Cmaj7: [-1, 3, 2, 0, 0, 0],
  D: [-1, -1, 0, 2, 3, 2], Dm: [-1, -1, 0, 2, 3, 1], D7: [-1, -1, 0, 2, 1, 2], Dm7: [-1, -1, 0, 2, 1, 1], Dmaj7: [-1, -1, 0, 2, 2, 2], Dsus4: [-1, -1, 0, 2, 3, 3],
  E: [0, 2, 2, 1, 0, 0], Em: [0, 2, 2, 0, 0, 0], E7: [0, 2, 0, 1, 0, 0], Em7: [0, 2, 0, 0, 0, 0], Esus4: [0, 2, 2, 2, 0, 0], Emaj7: [0, 2, 1, 1, 0, 0],
  G: [3, 2, 0, 0, 0, 3], G7: [3, 2, 0, 0, 0, 1], Gmaj7: [3, 2, 0, 0, 0, 2],
  A: [-1, 0, 2, 2, 2, 0], Am: [-1, 0, 2, 2, 1, 0], A7: [-1, 0, 2, 0, 2, 0], Am7: [-1, 0, 2, 0, 1, 0], Amaj7: [-1, 0, 2, 1, 2, 0], Asus4: [-1, 0, 2, 2, 3, 0],
  B7: [-1, 2, 1, 2, 0, 2],
};
const SHAPE_E = { '': [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0], maj7: [0, -1, 1, 1, 0, -1], sus4: [0, 2, 2, 2, 0, 0] };
const SHAPE_A = { '': [-1, 0, 2, 2, 2, 0], m: [-1, 0, 2, 2, 1, 0], '7': [-1, 0, 2, 0, 2, 0], m7: [-1, 0, 2, 0, 1, 0], maj7: [-1, 0, 2, 1, 2, 0], sus4: [-1, 0, 2, 2, 3, 0], dim: [-1, 0, 1, 2, 1, -1] };
function guitarShape(root, q) {
  const name = ANGLO_KEY[root] + q;
  if (OPEN[name]) return { frets: OPEN[name], barre: 0 };
  const cands = [];
  const e = (root - 4 + 12) % 12, a = (root - 9 + 12) % 12;
  if (SHAPE_E[q]) cands.push({ off: e || 12, sh: SHAPE_E[q] });
  if (SHAPE_A[q]) cands.push({ off: a || 12, sh: SHAPE_A[q] });
  if (!cands.length) return null;
  cands.sort((x, y) => x.off - y.off);
  const { off, sh } = cands[0];
  return { frets: sh.map(f => f < 0 ? -1 : f + off), barre: off };
}
function guitarSVG(root, q, small = false) {
  const sh = guitarShape(root, q);
  const W = small ? 92 : 150, Hh = small ? 104 : 168;
  if (!sh) return `<svg width="${W}" height="${Hh}"><text x="50%" y="50%" fill="#6b7792" text-anchor="middle" font-size="12">sin diagrama</text></svg>`;
  const pad = small ? 14 : 22, top = small ? 20 : 30, sw = (W - pad * 2) / 5, fh = (Hh - top - 10) / 5;
  const pos = sh.frets.filter(f => f > 0); const minF = Math.min(...pos), maxF = Math.max(...pos);
  const base = maxF <= 4 ? 1 : minF;
  let s = `<svg width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" xmlns="http://www.w3.org/2000/svg" font-family="Inter">`;
  if (base === 1) s += `<rect x="${pad}" y="${top - 3}" width="${W - pad * 2}" height="4" fill="#e6ebf5" rx="1"/>`;
  else s += `<text x="${pad - 5}" y="${top + fh * 0.65}" fill="#9aa6bf" font-size="${small ? 9 : 11}" text-anchor="end">${base}</text>`;
  for (let i = 0; i <= 5; i++) s += `<line x1="${pad}" x2="${W - pad}" y1="${top + i * fh}" y2="${top + i * fh}" stroke="#3a4766"/>`;
  for (let i = 0; i < 6; i++) s += `<line x1="${pad + i * sw}" x2="${pad + i * sw}" y1="${top}" y2="${top + 5 * fh}" stroke="#7b88a6" stroke-width="${1 + (5 - i) * 0.25}"/>`;
  if (sh.barre && sh.barre >= base) {
    const strs = sh.frets.map((f, i) => f === sh.barre ? i : -1).filter(i => i >= 0);
    if (strs.length >= 2) { const y = top + (sh.barre - base + 0.5) * fh, x0 = pad + Math.min(...strs) * sw, x1 = pad + Math.max(...strs) * sw; s += `<rect x="${x0 - sw * 0.32}" y="${y - fh * 0.3}" width="${x1 - x0 + sw * 0.64}" height="${fh * 0.6}" rx="${fh * 0.3}" fill="url(#gg)"/>`; }
  }
  s += `<defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#a78bfa"/></linearGradient></defs>`;
  sh.frets.forEach((f, i) => {
    const x = pad + i * sw;
    if (f < 0) s += `<text x="${x}" y="${top - 8}" fill="#ef4444" font-size="${small ? 9 : 12}" text-anchor="middle" font-weight="700">×</text>`;
    else if (f === 0) s += `<circle cx="${x}" cy="${top - 11}" r="${small ? 3 : 4.5}" fill="none" stroke="#e6ebf5" stroke-width="1.5"/>`;
    else s += `<circle cx="${x}" cy="${top + (f - base + 0.5) * fh}" r="${Math.min(sw, fh) * 0.34}" fill="url(#gg)"/>`;
  });
  return s + '</svg>';
}
function pianoSVG(root, q, small = false) {
  const iv = QUAL_IV[q] || [0, 4, 7]; const set = new Set(iv.map(x => root + x));
  const ww = small ? 10 : 16, wh = small ? 46 : 84, W = ww * 14;
  const whites = [0, 2, 4, 5, 7, 9, 11], blacks = [[1, 0], [3, 1], [6, 3], [8, 4], [10, 5]];
  let s = `<svg width="${W + 2}" height="${wh + 2}" viewBox="0 0 ${W + 2} ${wh + 2}" xmlns="http://www.w3.org/2000/svg">`;
  for (let i = 0; i < 14; i++) { const abs = whites[i % 7] + 12 * Math.floor(i / 7); const on = set.has(abs); s += `<rect x="${1 + i * ww}" y="1" width="${ww - 1}" height="${wh}" rx="2" fill="${on ? (abs === root ? '#22d3ee' : '#a78bfa') : '#e6ebf5'}"/>`; }
  for (let o = 0; o < 2; o++) for (const [pc, wi] of blacks) { const abs = pc + 12 * o; const on = set.has(abs); s += `<rect x="${1 + (o * 7 + wi + 1) * ww - ww * 0.32}" y="1" width="${ww * 0.64}" height="${wh * 0.6}" rx="2" fill="${on ? (abs === root ? '#0891b2' : '#7c3aed') : '#1b2236'}"/>`; }
  return s + '</svg>';
}
function renderChordsTab() {
  const H = S.harmony; if (!H) return;
  const tr = S.transpose;
  $('#trVal').textContent = (tr > 0 ? '+' : '') + tr;
  $('#capoHint').textContent = tr < 0 ? `≈ Cejilla (capo) en traste ${-tr} tocando estas formas` : '';
  $('#keyChips').innerHTML = `<span class="chip acc">Tonalidad <b>${keyLabel(H.key)}</b></span>` +
    (H.keyAlt ? `<span class="chip">Alternativa: ${pcName(H.keyAlt.root + tr)} ${H.keyAlt.mode === 'major' ? 'mayor' : 'menor'}</span>` : '') +
    (H.bpm ? `<span class="chip acc">Tempo <b>${Math.round(H.bpm)} BPM</b></span>` : '') +
    `<span class="chip">${H.chords.filter(c => c.root >= 0).length} cambios de acorde</span>`;
  const tl = $('#chordTimeline');
  tl.innerHTML = H.chords.map((c, i) => `<div class="cblock ${c.root < 0 ? 'nc' : ''}" data-i="${i}">${chordLabel(c)}<small>${fmt(c.t0)}</small></div>`).join('');
  tl.onclick = e => { const b = e.target.closest('.cblock'); if (b) S.engine.seek(H.chords[+b.dataset.i].t0 + 0.01); };
  // únicos por duración
  const agg = new Map();
  H.chords.forEach(c => { if (c.root < 0) return; const k = c.root + '|' + c.q; agg.set(k, (agg.get(k) || 0) + (c.t1 - c.t0)); });
  const uniq = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18);
  $('#chordGrid').innerHTML = uniq.map(([k]) => { const [r, q] = k.split('|'); const root = (+r + tr + 12) % 12; return `<div class="cg"><b>${pcName(root)}${q}</b>${guitarSVG(root, q, true)}</div>`; }).join('') || '<span class="muted">Sin acordes detectados</span>';
  S.chordIdx = -2; updateCurrentChord(S.engine.position, true);
}
function updateCurrentChord(pos, force) {
  const H = S.harmony; if (!H) return;
  let idx = H.chords.findIndex(c => pos >= c.t0 && pos < c.t1);
  if (idx === S.chordIdx && !force) return;
  S.chordIdx = idx; drawChordStrip();
  if (S.tab !== 'chords' && !force) return;
  const c = H.chords[idx];
  const tr = S.transpose;
  $('#cnName').textContent = chordLabel(c);
  if (c && c.root >= 0) {
    const root = (c.root + tr + 12) % 12;
    $('#cnNotes').textContent = (QUAL_IV[c.q] || []).map(iv => pcName(root + iv)).join(' · ');
    $('#cnGuitar').innerHTML = guitarSVG(root, c.q); $('#cnPiano').innerHTML = pianoSVG(root, c.q);
  } else { $('#cnNotes').textContent = 'sin acorde'; $('#cnGuitar').innerHTML = ''; $('#cnPiano').innerHTML = ''; }
  const next = H.chords.slice(idx + 1).filter(x => x.root >= 0).slice(0, 6);
  $('#cnNext').innerHTML = next.length ? next.map(x => `<span>${chordLabel(x)}</span>`).join('') : '';
  $$('#chordTimeline .cblock.cur').forEach(b => b.classList.remove('cur'));
  const b = $(`#chordTimeline .cblock[data-i="${idx}"]`);
  if (b) { b.classList.add('cur'); const tl = $('#chordTimeline'); const top = b.offsetTop - tl.offsetTop; if (top < tl.scrollTop || top > tl.scrollTop + tl.clientHeight - 40) tl.scrollTop = top - 40; }
}

/* ============ exportar ============ */
function makeMidi(notes, bpm) {
  bpm = bpm || 120; const tpq = 480, spt = 60 / (bpm * tpq);
  const ev = [];
  notes.forEach(n => { ev.push({ t: Math.round(n.t0 / spt), on: 1, m: n.m, v: clamp(Math.round(40 + n.v * 80), 1, 127) }); ev.push({ t: Math.max(Math.round(n.t1 / spt), Math.round(n.t0 / spt) + 1), on: 0, m: n.m }); });
  ev.sort((a, b) => a.t - b.t || a.on - b.on);
  const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const tr = []; const us = Math.round(60e6 / bpm);
  tr.push(0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255);
  tr.push(0, 0xff, 0x58, 4, 4, 2, 24, 8);
  let last = 0;
  for (const e of ev) { tr.push(...vlq(e.t - last)); last = e.t; tr.push(e.on ? 0x90 : 0x80, e.m, e.on ? e.v : 0); }
  tr.push(0, 0xff, 0x2f, 0);
  const hdr = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, tpq >> 8, tpq & 255];
  const th = [0x4d, 0x54, 0x72, 0x6b, (tr.length >>> 24) & 255, (tr.length >> 16) & 255, (tr.length >> 8) & 255, tr.length & 255];
  return new Blob([new Uint8Array([...hdr, ...th, ...tr])], { type: 'audio/midi' });
}
async function exportMidi() {
  const key = curNotesKey();
  if (!S.notes[key]) { toast('Calculando notas…'); await ensureNotes(); }
  const N = S.notes[key]; if (!N || !N.notes.length) { toast('No hay notas para exportar'); return; }
  const src = $('#noteSrc').value;
  download(makeMidi(N.notes, S.harmony?.bpm), `${baseName()} - ${STEM_META[src].label}.mid`);
}
async function exportMix() {
  const E = S.engine; const sr = S.original.sampleRate;
  busy('Renderizando mezcla…', 'Aplicando volúmenes y paneos actuales', null);
  try {
    const oc = new OfflineAudioContext(2, Math.ceil(E.duration * sr), sr);
    const anySolo = E.tracks.some(t => t.solo);
    for (const t of E.tracks) {
      const audible = !t.muted && (!anySolo || t.solo); if (!audible || !t.vol) continue;
      const s = oc.createBufferSource(); s.buffer = t.buffer; const g = oc.createGain(); g.gain.value = t.vol * +$('#master').value; const p = oc.createStereoPanner(); p.pan.value = t.panV || 0;
      s.connect(g); g.connect(p); p.connect(oc.destination); s.start();
    }
    const out = await oc.startRendering();
    download(encodeWav(out), `${baseName()} - mezcla.wav`);
  } catch (e) { toast('Error al renderizar: ' + e.message); }
  busy(false);
}
async function exportStems() {
  const tracks = S.engine.tracks.filter(t => t.id !== 'original' || !S.separated);
  for (const t of tracks) { download(encodeWav(t.buffer), `${baseName()} - ${STEM_META[t.id].label}.wav`); await sleep(700); }
}
function exportChords() {
  const H = S.harmony; if (!H) { toast('Los acordes aún se están analizando'); return; }
  const lines = [`${baseName()}`, `Tonalidad: ${keyLabel(H.key)}   Tempo: ${Math.round(H.bpm)} BPM   Transposición: ${S.transpose}`, ''];
  H.chords.forEach(c => { if (c.root >= 0) lines.push(`${fmt1(c.t0).padEnd(8)} ${chordLabel(c)}`); });
  download(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }), `${baseName()} - acordes.txt`);
}

/* ============ ciclo de animación ============ */
let meterData = null;
function tick() {
  const E = S.engine;
  if (E && S.original) {
    let pos = E.position;
    const L = S.loop;
    if (E.playing && L.on && L.a != null && L.b != null && L.b - L.a > 0.1 && pos >= L.b) { E.seek(L.a); pos = L.a; }
    if (E.playing && pos >= E.duration - 0.01) { E.pause(); E.offset = 0; pos = 0; setPlayIcon(); }
    const pct = `${pos / (E.duration || 1) * 100}%`;
    $('#ovHead').style.left = pct;
    for (const t of E.tracks) if (t.row) t.row.querySelector('.playhead').style.left = pct;
    $('#tCur').textContent = fmt(pos);
    updateCurrentChord(pos);
    if (S.tab === 'notes') { drawRoll(pos); drawStaff(pos); }
    // vúmetro
    const m = $('#meter'), g = m.getContext('2d');
    if (!meterData) meterData = new Uint8Array(E.analyser.fftSize);
    E.analyser.getByteTimeDomainData(meterData);
    let pk = 0; for (let i = 0; i < meterData.length; i++) pk = Math.max(pk, Math.abs(meterData[i] - 128) / 128);
    g.clearRect(0, 0, 60, 28); const bars = 10;
    for (let i = 0; i < bars; i++) { g.fillStyle = i / bars < pk ? (i > 7 ? '#ef4444' : i > 5 ? '#f59e0b' : '#22d3ee') : '#1e2740'; g.fillRect(2 + i * 5.6, 6, 4, 16); }
  }
  requestAnimationFrame(tick);
}
function setPlayIcon() { $('#btnPlay').textContent = S.engine?.playing ? '❚❚' : '▶'; }
function togglePlay() { if (!S.original) return; const E = S.engine; E.playing ? E.pause() : E.play(); setPlayIcon(); }

/* ============ eventos ============ */
function switchTab(t) {
  S.tab = t;
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  ['mixer', 'notes', 'chords'].forEach(x => $('#tab-' + x).hidden = x !== t);
  if (t === 'notes') ensureNotes();
  if (t === 'chords') { if (S.harmony) renderChordsTab(); else $('#cnName').textContent = '…'; }
  if (t === 'mixer') renderStems();
}
function init() {
  const drop = $('#drop'), fi = $('#fileInput');
  fi.onchange = () => loadFile(fi.files[0]);
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { const f = e.dataTransfer?.files?.[0]; if (f) loadFile(f); });
  $('#btnNew').onclick = () => { fi.value = ''; fi.click(); };
  $('#btnSeparate').onclick = openSeparate; $('#btnSeparate2').onclick = openSeparate;
  $('#sepDialog').addEventListener('close', () => { if ($('#sepDialog').returnValue === 'ok') doSeparate($('input[name=engine]:checked').value); });
  $('#aiModel').onchange = checkAICache; $('#aiHQ').onchange = checkAICache;
  const savedEng = localStorage.getItem('sonara.engine'); if (savedEng) { const r = $(`input[name=engine][value=${savedEng}]`); if (r) r.checked = true; }
  $('#optVocal').oninput = e => $('#optVocalV').textContent = e.target.value;
  $('#optBass').oninput = e => $('#optBassV').textContent = e.target.value;
  $('#btnSettings').onclick = () => { $('#setNotation').value = S.notation; $('#setToken').value = localStorage.getItem('sonara.token') || ''; $('#setDialog').showModal(); };
  $('#setDialog').addEventListener('close', () => {
    if ($('#setDialog').returnValue !== 'ok') return;
    S.notation = $('#setNotation').value; localStorage.setItem('sonara.notation', S.notation);
    const tk = $('#setToken').value.trim(); tk ? localStorage.setItem('sonara.token', tk) : localStorage.removeItem('sonara.token');
    updateInfoChips(); drawChordStrip(); if (S.harmony) renderChordsTab(); $('#nowNotes')._k = null;
  });
  $('#btnExport').onclick = e => { e.stopPropagation(); $('#exportMenu').classList.toggle('open'); };
  document.addEventListener('click', () => $('#exportMenu').classList.remove('open'));
  $('#exportMenu').onclick = e => {
    const x = e.target.dataset.exp; if (!x) return;
    ({ mix: exportMix, stems: exportStems, midi: exportMidi, chords: exportChords })[x]();
  };
  $$('#tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('#presets').onclick = e => { const p = e.target.dataset.preset; if (p) applyPreset(p); };
  $('#btnPlay').onclick = togglePlay;
  $('#btnBack').onclick = () => S.engine.seek(S.engine.position - 5);
  $('#btnFwd').onclick = () => S.engine.seek(S.engine.position + 5);
  $('#btnA').onclick = () => { S.loop.a = S.engine.position; if (S.loop.b != null && S.loop.b <= S.loop.a) S.loop.b = null; updateLoopUI(); };
  $('#btnB').onclick = () => { const p = S.engine.position; if (S.loop.a == null || p <= S.loop.a) { toast('Marca primero el punto A'); return; } S.loop.b = p; S.loop.on = true; updateLoopUI(); };
  $('#btnLoop').onclick = () => { if (S.loop.a == null || S.loop.b == null) { toast('Marca A y B, o arrastra sobre la onda'); return; } S.loop.on = !S.loop.on; updateLoopUI(); };
  $('#btnLoop').ondblclick = () => { S.loop = { a: null, b: null, on: false }; updateLoopUI(); toast('Bucle eliminado'); };
  $('#speed').oninput = e => { const r = +e.target.value; $('#speedVal').textContent = r.toFixed(2) + '×'; S.engine?.setRate(r); };
  $('#speed').ondblclick = e => { e.target.value = 1; e.target.oninput({ target: e.target }); };
  $('#master').oninput = e => { if (S.engine) S.engine.master.gain.value = +e.target.value; };
  $('#noteSrc').onchange = () => { setRollStatus(''); $('#nowNotes')._k = null; ensureNotes(); };
  $('#noteMode').onchange = () => { setRollStatus(''); $('#nowNotes')._k = null; ensureNotes(); };
  $('#noteZoom').oninput = e => S.noteZoom = +e.target.value;
  $('#btnMidi').onclick = exportMidi;
  $('#trDown').onclick = () => { S.transpose = Math.max(-11, S.transpose - 1); renderChordsTab(); drawChordStrip(); updateInfoChips(); };
  $('#trUp').onclick = () => { S.transpose = Math.min(11, S.transpose + 1); renderChordsTab(); drawChordStrip(); updateInfoChips(); };
  // arrastrar el piano roll para navegar
  const rc = $('#rollCanvas');
  rc.addEventListener('pointerdown', e => { S.rollDrag = { x: e.clientX, pos: S.engine.position }; rc.setPointerCapture(e.pointerId); });
  rc.addEventListener('pointermove', e => { if (!S.rollDrag) return; const t = S.rollDrag.pos - (e.clientX - S.rollDrag.x) / S.noteZoom; S.engine.seek(clamp(t, 0, S.engine.duration)); });
  rc.addEventListener('pointerup', () => S.rollDrag = null);
  rc.addEventListener('wheel', e => { if (!e.ctrlKey && Math.abs(e.deltaX) < Math.abs(e.deltaY)) return; e.preventDefault(); if (e.ctrlKey) { S.noteZoom = clamp(S.noteZoom * (e.deltaY > 0 ? 0.9 : 1.1), 40, 420); $('#noteZoom').value = S.noteZoom; } else S.engine.seek(S.engine.position + e.deltaX / S.noteZoom); }, { passive: false });
  document.addEventListener('keydown', e => {
    if (!S.original || e.target.closest('input[type=text],input[type=password],select,dialog[open]')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowLeft') S.engine.seek(S.engine.position - 5);
    else if (e.code === 'ArrowRight') S.engine.seek(S.engine.position + 5);
    else if (e.key === 'a' || e.key === 'A') $('#btnA').click();
    else if (e.key === 'b' || e.key === 'B') $('#btnB').click();
    else if (e.key === 'l' || e.key === 'L') $('#btnLoop').click();
    else if (e.key === '1') switchTab('mixer'); else if (e.key === '2') switchTab('notes'); else if (e.key === '3') switchTab('chords');
  });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (!S.original) return; drawOverview(); S.engine.tracks.forEach(t => t.row && drawWave(t.row.querySelector('canvas'), t.peaks, STEM_META[t.id].color, { normalize: true, alpha: .85 })); }, 150); });
  setupOverview();
  requestAnimationFrame(tick);
}
init();
