// 同源代理：只把钱包页（/wallet）的 TokenPlus 正式版登录请求转发到 https://tokenplus.pro。
// 只放行 POST /api/auth/login 和 GET /api/me；不记录、不保存任何请求内容（签名/令牌只在内存里转发）。
const UPSTREAM = 'https://tokenplus.pro';
const ALLOW = { 'api/auth/login': 'POST', 'api/me': 'GET' };
const MAX_BODY = 4096;

const out = (status, obj) => new Response(JSON.stringify(obj), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  },
});

export async function onRequest({ request, params }) {
  const url = new URL(request.url);
  const path = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
  const method = ALLOW[path];
  if (!method) return out(404, { error: 'not_allowed' });
  if (request.method !== method) return out(405, { error: 'method_not_allowed' });
  if (url.search) return out(400, { error: 'no_query' });
  // 只接受本站页面发起的请求（防止被当作开放代理）
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if (origin && origin !== url.origin) return out(403, { error: 'bad_origin' });
  if (site && site !== 'same-origin') return out(403, { error: 'bad_origin' });
  if (!origin && !site) return out(403, { error: 'bad_origin' });

  const headers = new Headers({ Accept: 'application/json' });
  let body;
  if (method === 'POST') {
    const ct = request.headers.get('Content-Type') || '';
    if (!ct.toLowerCase().startsWith('application/json')) return out(415, { error: 'json_only' });
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_BODY) return out(413, { error: 'too_large' });
    let j; try { j = JSON.parse(new TextDecoder().decode(buf)); } catch { return out(400, { error: 'bad_json' }); }
    const keys = Object.keys(j || {}).sort().join(',');
    if (keys !== 'address,message,signature') return out(400, { error: 'bad_fields' });
    if (!/^0x[0-9a-f]{40}$/.test(String(j.address))) return out(400, { error: 'invalid_address' });
    if (!/^0x[0-9a-fA-F]{130}$/.test(String(j.signature))) return out(400, { error: 'bad_signature' });
    if (String(j.message).length > 300) return out(400, { error: 'bad_message' });
    body = JSON.stringify({ address: j.address, message: String(j.message), signature: j.signature });
    headers.set('Content-Type', 'application/json');
  } else {
    const auth = request.headers.get('Authorization') || '';
    if (!/^Bearer [A-Za-z0-9._~+\/=-]{8,2048}$/.test(auth)) return out(401, { error: 'unauthorized' });
    headers.set('Authorization', auth);
  }

  let r;
  try {
    r = await fetch(UPSTREAM + '/' + path, { method, headers, body, redirect: 'manual' });
  } catch {
    return out(502, { error: 'network' });
  }
  if (r.status >= 300 && r.status < 400) return out(502, { error: 'upstream_redirect' });
  const text = await r.text();
  if (text.length > 65536) return out(502, { error: 'upstream_too_large' });
  let data; try { data = JSON.parse(text); } catch { data = { error: 'upstream_not_json' }; }
  return out(r.status, data);
}
