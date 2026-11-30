// Crea una predicción de separación de pistas con Demucs (Replicate).
import { API, CORS, json, getToken } from '../lib/shared.mjs';

const MODELS = ['htdemucs', 'htdemucs_ft', 'htdemucs_6s'];

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  const token = getToken(req);
  if (!token) return json({ error: 'Falta REPLICATE_API_TOKEN. Configúralo en Netlify → Site configuration → Environment variables, o ingresa tu token en Ajustes.' }, 500);

  const modelName = MODELS.includes(req.headers.get('x-model')) ? req.headers.get('x-model') : 'htdemucs';
  const buf = await req.arrayBuffer();
  if (!buf || buf.byteLength < 1000) return json({ error: 'No se recibió audio.' }, 400);
  const auth = { Authorization: `Bearer ${token}` };

  // 1) Subir el archivo a Replicate (si falla, se usa data URI)
  let audioUrl;
  try {
    const fd = new FormData();
    fd.append('content', new Blob([buf], { type: 'audio/mpeg' }), 'cancion.mp3');
    const up = await fetch(`${API}/files`, { method: 'POST', headers: auth, body: fd });
    if (!up.ok) throw new Error(await up.text());
    const uj = await up.json();
    audioUrl = uj?.urls?.get;
    if (!audioUrl) throw new Error('sin url');
  } catch {
    audioUrl = 'data:audio/mpeg;base64,' + Buffer.from(buf).toString('base64');
  }

  // 2) Versión del modelo
  const slug = process.env.REPLICATE_MODEL || 'cjwbw/demucs';
  let version = process.env.REPLICATE_VERSION;
  if (!version) {
    const m = await fetch(`${API}/models/${slug}`, { headers: auth });
    const mj = await m.json().catch(() => ({}));
    if (m.status === 401) return json({ error: 'Token de Replicate inválido.' }, 401);
    version = mj?.latest_version?.id;
    if (!version) return json({ error: 'No se pudo obtener la versión del modelo ' + slug + '. ' + (mj.detail || '') }, 502);
  }

  // 3) Crear predicción
  const p = await fetch(`${API}/predictions`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, input: { audio: audioUrl, model_name: modelName, output_format: 'mp3' } }),
  });
  const pj = await p.json().catch(() => ({}));
  if (!p.ok) return json({ error: pj.detail || pj.title || 'Error al crear la predicción en Replicate' }, p.status);
  return json({ id: pj.id, status: pj.status, model: modelName });
};
