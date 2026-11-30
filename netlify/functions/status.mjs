// Consulta el estado de una predicción (o ?ping=1 para verificar configuración).
import { API, CORS, json, getToken } from '../lib/shared.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  const url = new URL(req.url);
  const token = getToken(req);
  if (url.searchParams.get('ping')) return json({ ok: true, configured: !!process.env.REPLICATE_API_TOKEN, hasToken: !!token });
  const id = url.searchParams.get('id');
  if (!id || !/^[a-z0-9]+$/i.test(id)) return json({ error: 'id inválido' }, 400);
  if (!token) return json({ error: 'Falta REPLICATE_API_TOKEN' }, 500);
  const r = await fetch(`${API}/predictions/${id}`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: j.detail || 'Error consultando Replicate' }, r.status);
  const logs = (j.logs || '').split('\n').filter(Boolean).slice(-1)[0] || '';
  return json({ id: j.id, status: j.status, output: j.output, error: j.error, logs: logs.slice(-200) });
};
