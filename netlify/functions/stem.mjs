// Proxy de descarga para pistas generadas (evita bloqueos CORS).
import { CORS } from '../lib/shared.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  const u = new URL(req.url).searchParams.get('url') || '';
  let target;
  try { target = new URL(u); } catch { return new Response('url inválida', { status: 400, headers: CORS }); }
  if (target.protocol !== 'https:' || !(target.hostname === 'replicate.delivery' || target.hostname.endsWith('.replicate.delivery'))) {
    return new Response('dominio no permitido', { status: 403, headers: CORS });
  }
  const r = await fetch(target);
  if (!r.ok) return new Response('no disponible', { status: r.status, headers: CORS });
  const body = await r.arrayBuffer();
  return new Response(body, { status: 200, headers: { 'content-type': r.headers.get('content-type') || 'audio/mpeg', 'cache-control': 'public, max-age=3600', ...CORS } });
};
