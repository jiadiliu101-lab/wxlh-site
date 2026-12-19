import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequest, makeCookie, validCookie } from "../functions/_middleware.js";

function mockEnv(stepImpl) {
  const kv = new Map();
  return {
    GATE_SECRET: "test-secret",
    TOTP: { step: stepImpl },
    GATE_KV: {
      get: async (k) => kv.get(k) ?? null,
      put: async (k, v) => kv.set(k, v),
      delete: async (k) => kv.delete(k),
    },
    _kv: kv,
  };
}
const ctx = (env, req) => ({ request: req, env, next: async () => new Response("SECRET-PAGE", { status: 200 }) });
const nav = (path = "/wallet", headers = {}) => new Request("https://wxlh-quant.pages.dev" + path, { headers: { accept: "text/html", "cf-connecting-ip": "1.2.3.4", ...headers } });
const post = (code, next = "/wallet") => new Request("https://wxlh-quant.pages.dev/__gate/unlock", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "1.2.3.4" },
  body: new URLSearchParams({ code, next }),
});

test("未解锁页面请求返回锁屏，不泄露内容", async () => {
  const r = await onRequest(ctx(mockEnv(async () => 100), nav()));
  assert.equal(r.status, 401);
  const t = await r.text();
  assert.match(t, /谷歌验证器/);
  assert.doesNotMatch(t, /SECRET-PAGE/);
});

test("未解锁接口/资源请求返回 401 JSON", async () => {
  const r = await onRequest(ctx(mockEnv(async () => 100), new Request("https://wxlh-quant.pages.dev/tp-api/api/me")));
  assert.equal(r.status, 401);
  assert.equal((await r.json()).needGate, true);
});

test("错码拒绝且不发 cookie", async () => {
  const r = await onRequest(ctx(mockEnv(async () => null), post("000000")));
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("set-cookie"), null);
});

test("正确码发签名 cookie 并跳回原页，之后可进", async () => {
  const env = mockEnv(async () => 100);
  const r = await onRequest(ctx(env, post("123456")));
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "/wallet");
  const cookie = r.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const pair = cookie.split(";")[0];
  const r2 = await onRequest(ctx(env, nav("/wallet", { cookie: pair })));
  assert.equal(await r2.text(), "SECRET-PAGE");
});

test("一码一次：同一步再用被拒", async () => {
  const env = mockEnv(async () => 100);
  assert.equal((await onRequest(ctx(env, post("123456")))).status, 303);
  assert.equal((await onRequest(ctx(env, post("123456")))).status, 401);
});

test("连错 5 次锁定，锁定期间正确码也拒", async () => {
  let step = null;
  const env = mockEnv(async () => step);
  for (let i = 0; i < 4; i++) assert.equal((await onRequest(ctx(env, post("000000")))).status, 401);
  assert.equal((await onRequest(ctx(env, post("000000")))).status, 429);
  step = 200;
  assert.equal((await onRequest(ctx(env, post("123456")))).status, 429);
});

test("验证服务出错 fail-closed 且不计输错", async () => {
  const env = mockEnv(async () => { throw new Error("down"); });
  const r = await onRequest(ctx(env, post("123456")));
  assert.equal(r.status, 503);
  assert.equal(env._kv.has("gate:fail:1.2.3.4"), false);
});

test("绑定缺失 fail-closed", async () => {
  const env = mockEnv(async () => 100);
  delete env.TOTP;
  assert.equal((await onRequest(ctx(env, post("123456")))).status, 503);
});

test("cookie 篡改/过期拒绝", async () => {
  const good = await makeCookie("s", Date.now());
  assert.equal(await validCookie("s", good), true);
  assert.equal(await validCookie("s", good.slice(0, -2) + "xx"), false);
  assert.equal(await validCookie("other", good), false);
  const old = await makeCookie("s", Date.now() - 25 * 3600e3);
  assert.equal(await validCookie("s", old), false);
});

test("next 外站跳转被挡", async () => {
  const env = mockEnv(async () => 100);
  const r = await onRequest(ctx(env, post("123456", "//evil.example")));
  assert.equal(r.headers.get("location"), "/");
});
