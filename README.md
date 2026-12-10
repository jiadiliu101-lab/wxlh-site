# wxlh-site

无限量化 App 的前端站点（`site/`）和 Pages Functions（`deploy/functions/`），用于发布到 Cloudflare Pages 项目 `wxlh-quant`。
交易程序、策略和后端不在这里（在私有仓库）。

- 发布：Actions → `deploy-pages` → Run workflow（需要仓库密钥 `CLOUDFLARE_API_TOKEN`）。
- 必须从 `deploy/` 目录执行（wrangler 从当前目录读取 `functions/`），workflow 已处理。
- 仓库公开，不要提交任何密钥、私钥、助记词。
