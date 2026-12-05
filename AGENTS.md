# AGENTS.md —— 本项目身份卡

- **项目名**：one-ip-main（目录 `C:\Users\Administrator\Desktop\qita\one-ip-main`）。个人自用实例，只留功能，作者相关的图标 / 页脚 / 落款 / 作者联系 / 推广 / 使用文档 / `docs` / `README` 已全部清掉。
- **一句话是什么**：React 19 + Vite 8 + TypeScript 的 IP/网络诊断前端，配 Cloudflare Worker（`worker/index.js`）提供 `/api/*`，数据源统一走 ipbot.net（`worker/ipbot.js`）。**全球 Ping 页面、`/api/ping/*`、Turnstile 校验、天地图全部删掉**：凡是需要申请 key / 配变量的功能都不要，只用免 key 的（地图固定 OpenStreetMap；IP 页的场景评分是浏览器直连探测，不需要任何 key）。
- **交接文档在哪**：先读 `接手文档-新会话先读这个.md` 顶部【速览】；本机没有存部署令牌（见该文档 §3）。
- **部署方式**：GitHub 上推 `main` → `.github/workflows/deploy.yml` 自动 `pnpm build` + `test` + `wrangler deploy`；仓库 Secrets 只需要 `CLOUDFLARE_API_TOKEN`（Account → Workers Scripts → Edit），账号 ID 由工作流自动取。线上：https://ip.llx.de5.net （workers.dev 子域已被用户主动关闭，别用）。**不要只传 dist 到 Pages**（那样 `/api/*` 会被 SPA 兜成 HTML，Ping/WHOIS/服务状态全红）。
- **只做本项目**：这不是 `DSH一键配置` / `KVideo` / `rin` / `进销存` 等其它项目；跨项目默认只读、且当轮先问。
- **上游更新规矩**：上游有新提交时，「能用的就用、用不了的就不要」，并且**每轮同步后照 `接手文档` §2.1 的剔除清单把作者痕迹再剔一遍**；需要申请 key 的功能一律不加。
- **版本规矩**：动代码就同步 `package.json` 的 `version`；本机只改代码 + 构建 + 测试，是否推仓库由用户说了算；交接文档每轮更新但不进 git。
- **收尾六行**：本轮全量 / 审查 / 接手文档 / 兼容度 / 需要部署·不用你动手·已部署 / 完了。
