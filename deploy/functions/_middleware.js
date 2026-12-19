// 全站谷歌验证码真门禁（Pages Functions 中间件，跑在所有静态资源与 /tp-api 之前）
// 未解锁：页面请求返回锁屏页，接口/资源请求返回 401 JSON，拿不到任何站内文件。
// 核对：服务绑定 TOTP -> cf-tgagnes 的 TotpVerifier.step(code)，密钥不复制到本站。
// 状态：KV 绑定 GATE_KV 存连错计数/锁定与一码一次的最后时间步。
// 会话：签名 cookie（secret GATE_SECRET），HttpOnly/Secure/SameSite=Lax，24 小时。
// 任一绑定/secret 缺失一律 fail-closed（锁屏报错，不放行）。

const COOKIE = "wxlh_gate";
const TTL = 24 * 3600; // 秒
const MAX_FAIL = 5;
const LOCK_MS = 15 * 60e3;

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}

export async function makeCookie(secret, now = Date.now()) {
  const exp = Math.floor(now / 1000) + TTL;
  return `v1.${exp}.${await hmac(secret, `v1.${exp}`)}`;
}

export async function validCookie(secret, value, now = Date.now()) {
  if (!secret || !value) return false;
  const m = /^v1\.(\d+)\.([A-Za-z0-9_-]+)$/.exec(value);
  if (!m || Number(m[1]) * 1000 <= now) return false;
  const expect = await hmac(secret, `v1.${m[1]}`);
  if (expect.length !== m[2].length) return false;
  let diff = 0;
  for (let i = 0; i < expect.length; i++) diff |= expect.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0;
}

function cookieOf(req) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return "";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function lockPage(next, error = "", status = 401) {
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>无限量化 · 验证</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#062a2e;color:#eafffa;font-family:system-ui,-apple-system,"PingFang SC",sans-serif}
.card{width:min(88vw,340px);background:rgba(10,72,74,.55);border:1px solid rgba(45,230,200,.35);border-radius:18px;padding:28px 24px;box-shadow:0 18px 50px rgba(0,0,0,.45)}
h1{font-size:19px;margin:0 0 6px}p{margin:0 0 18px;color:#b9ddd6;font-size:13px;line-height:1.6}
input{width:100%;box-sizing:border-box;font-size:26px;letter-spacing:8px;text-align:center;padding:12px;border-radius:12px;border:1px solid rgba(45,230,200,.4);background:rgba(3,28,32,.8);color:#eafffa;outline:none}
button{width:100%;margin-top:14px;padding:13px;border:0;border-radius:12px;font-size:16px;font-weight:600;background:linear-gradient(135deg,#2de6c8,#19b8d6);color:#03252a;cursor:pointer}
.err{color:#ffb4a2;font-size:13px;margin:12px 0 0}</style></head><body>
<form class="card" method="post" action="/__gate/unlock">
<h1>无限量化</h1><p>输入谷歌验证器 6 位码进入。解锁后 24 小时内不用再输；这个码用过一次就作废，管理操作时请输新码。</p>
<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus placeholder="······" aria-label="6位验证码">
<input type="hidden" name="next" value="${esc(next)}">
<button type="submit">进入</button>${error ? `<p class="err">${esc(error)}</p>` : ""}
</form></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

const json401 = (msg) => new Response(JSON.stringify({ ok: false, msg, needGate: true }), {
  status: 401,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
});

function safeNext(v) {
  return typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/__gate/") ? v : "/";
}

async function unlock(context) {
  const { request: req, env } = context;
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const form = await req.formData().catch(() => null);
  const code = String(form?.get("code") || "").trim();
  const next = safeNext(form?.get("next"));
  if (!env.TOTP || typeof env.TOTP.step !== "function" || !env.GATE_KV || !env.GATE_SECRET) {
    return lockPage(next, "门禁未配置完成（绑定或密钥缺失），已拒绝进入。", 503);
  }
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const failKey = `gate:fail:${ip}`;
  const now = Date.now();
  const fail = JSON.parse((await env.GATE_KV.get(failKey)) || "null");
  if (fail && fail.lockUntil > now) {
    return lockPage(next, `输错太多，已锁定，请 ${Math.ceil((fail.lockUntil - now) / 60000)} 分钟后再试。`, 429);
  }
  const recordFail = async (msg) => {
    const n = (fail && fail.reset > now ? fail.n : 0) + 1;
    const rec = n >= MAX_FAIL
      ? { n, reset: now + LOCK_MS, lockUntil: now + LOCK_MS }
      : { n, reset: now + LOCK_MS, lockUntil: 0 };
    await env.GATE_KV.put(failKey, JSON.stringify(rec), { expirationTtl: Math.ceil(LOCK_MS / 1000) + 60 });
    return lockPage(next, n >= MAX_FAIL ? "输错太多，已锁定 15 分钟。" : msg, n >= MAX_FAIL ? 429 : 401);
  };
  if (!/^\d{6}$/.test(code)) return recordFail("请输入 6 位数字码。");
  let step;
  try {
    step = await env.TOTP.step(code);
  } catch {
    return lockPage(next, "验证服务暂时不可用，请稍后再试。", 503); // 不计输错、不放行
  }
  const last = Number((await env.GATE_KV.get("gate:laststep")) || 0);
  if (step === null || step === undefined || step <= last) return recordFail("验证码不对，或这个码已经用过了，等下一个码再输。");
  await env.GATE_KV.put("gate:laststep", String(step), { expirationTtl: 3600 });
  await env.GATE_KV.delete(failKey);
  const value = await makeCookie(env.GATE_SECRET, now);
  return new Response(null, {
    status: 303,
    headers: {
      location: next,
      "set-cookie": `${COOKIE}=${value}; Path=/; Max-Age=${TTL}; HttpOnly; Secure; SameSite=Lax`,
      "cache-control": "no-store",
    },
  });
}

export async function onRequest(context) {
  const { request: req, env } = context;
  const url = new URL(req.url);
  if (url.pathname === "/__gate/unlock") return unlock(context);
  if (url.pathname === "/__gate/logout") {
    return new Response(null, {
      status: 303,
      headers: { location: "/", "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` },
    });
  }
  if (await validCookie(env.GATE_SECRET, cookieOf(req))) return context.next();
  const wantsHtml = (req.headers.get("accept") || "").includes("text/html") || req.headers.get("sec-fetch-mode") === "navigate";
  if (wantsHtml) return lockPage(safeNext(url.pathname + url.search));
  return json401("需要谷歌验证码");
}
