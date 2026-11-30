export const API = 'https://api.replicate.com/v1';
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-model, x-replicate-token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...CORS } });
export const getToken = (req) =>
  process.env.REPLICATE_API_TOKEN || req.headers.get('x-replicate-token') || '';
