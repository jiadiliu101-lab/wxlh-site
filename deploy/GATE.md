# 全站谷歌验证码门禁（部署前配置）

`functions/_middleware.js` 跑在所有静态资源与 `/tp-api` 之前：未解锁的页面请求只返回锁屏页，接口/资源请求返回 401，站内文件一律拿不到。锁屏只验谷歌验证码 6 位码（管理员密钥仍只管管理操作）。核对走服务绑定调 cf-tgagnes 的 `TotpVerifier.step`，密钥不复制到本站。连错 5 次锁 15 分钟、一码一次，状态存 KV。解锁后发签名 cookie（HttpOnly/Secure/SameSite=Lax，24 小时）。

**任一绑定/secret 缺失都会 fail-closed：全站锁死报错、不放行。所以必须先配齐再部署。**

## 部署前在 Cloudflare 后台配（Pages 项目 wxlh-quant，Production 和 Preview 都要）

1. Workers & Pages → wxlh-quant → Settings → Bindings → Add → **Service binding**
   - Variable name: `TOTP`
   - Service: `cf-tgagnes`，Entrypoint: `TotpVerifier`
2. 同页 Add → **KV namespace binding**
   - Variable name: `GATE_KV`
   - 先在 Storage & Databases → KV 建一个 namespace（如 `wxlh-gate`），再选它。
3. Settings → Variables and Secrets → Add → **Secret**
   - Name: `GATE_SECRET`，值用一段随机长字符串（至少 32 位）。换这个值会让所有已解锁 cookie 立刻失效。
4. 配完再跑 deploy-pages workflow（main→正式站）。
5. **先手动改 workflow 的 Check 步骤**（GitHub App 无 workflows 权限，本 PR 改不了 `.github/workflows/deploy-pages.yml`）：门禁上线后未解锁 curl `/wallet` 拿到的是锁屏页，原检查 `grep -c 'data-tab="bulk"'` 会误判失败。把那两行换成：

   ```bash
   n=$(curl -s "https://$host/wallet" | grep -c '__gate/unlock' || true); echo "gate lock: $n"
   [ "$n" -ge 1 ] || { echo "门禁锁屏不在，判定失败"; exit 1; }
   ```

   `/tp-api/api/me` 未解锁返回 401，原检查已接受 401，无需改。

> 注意：本仓库用 `wrangler pages deploy` 直传，后台配的绑定会保留。不要在 `deploy/` 放生效的 `wrangler.toml` 覆盖绑定；`wrangler.toml.example` 只是把配置写下来备查。

## 使用与限制

- 进站用掉的码不能再用于管理操作（一码一次，两边各记各的最后时间步；管理操作弹窗已提示等新码）。
- KV 是最终一致：极端并发下限速计数可能略有偏差，对单人站可接受。
- 锁屏页是纯表单 POST（无 JS），自带 CSP；钱包页 `_headers` 的严格 CSP 不影响它。钱包页不需要调 wxlh-api，故未放宽其 connect-src。
- 退出：访问 `/__gate/logout` 清 cookie。

## 回滚

- 代码回滚：重新部署上一个版本（Pages 后台 Deployments 选旧版回滚，或 revert 本 PR 后跑 deploy-pages）。门禁随中间件一起消失，绑定/secret 留着无害。
- 紧急放行（验证码丢了）：后台删掉或改名 `GATE_SECRET` 只会锁得更死；真要临时开门只能回滚部署。务必保管好验证器。

## 防旧版覆盖

wxlh-quant 私有仓库里也有一份 `site/` 和同样的 deploy-pages workflow，跑它会把门禁覆盖掉。建议在那个仓库禁用该 workflow（Actions 页选中 workflow → Disable），或删除其 `.github/workflows/deploy-pages.yml`。前端以后只从 wxlh-site 部署。

## 本地测试

`cd deploy && node --test test/gate.test.mjs`（mock TotpVerifier 与 KV，不连网）。
