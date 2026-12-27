# Folby Web

目标地址为 [folby.byterunning.cn](https://folby.byterunning.cn)。静态网站和浏览器编辑器放在同一站点，无需服务器、数据库服务或登录。Windows、macOS、Linux 桌面包继续使用原有工作流。

## 本地开发

使用 Node.js 24 和仓库的 npm 锁文件。在仓库根目录运行以下命令。

```sh
npm ci
npm run dev:web
```

开发服务器默认监听 `http://127.0.0.1:5180`。测试构建时先停止占用 4180 端口的预览服务。

```sh
npm run test:web
npm run build:web
npx playwright install chromium webkit
npm run e2e:web
npm run preview:web
```

预览地址为 `http://127.0.0.1:4180`。`e2e:web` 自行启动预览服务。桌面回归命令为 `npm test`、`npm run build`、`npm run e2e`。Pages 只发布 `dist-web/`，不会上传仓库根目录、桌面构建目录、测试数据、日志或开发工具。

## 架构

- `web/vite.config.ts` 在构建阶段生成首页、下载页、文档和更新日志的 HTML、元数据、站点地图和预览图。首页仅加载展示脚本、图标和截图。官网提供英语、简体中文、日语，按浏览器语言顺序匹配，可手动选择。深浅主题默认跟随系统。
- `/play` 是独立的 HTML 入口，复用根目录 `index.html` 的编辑器结构、`src/main.ts`、CodeMirror、Session、表格、修订、排版、KaTeX、Mermaid Worker 和导出组件。保留桌面编辑器的十种界面语言。浏览器专用提示和示例提供中英日三种语言，其他语言回退到英文。
- `src/host.ts` 在桌面中调 Tauri 命令，普通桌面开发服务器才会动态加载 `tests/devHost.ts`。Web 解析器将同一接口绑定到 `web/play/host.ts`。生产构建会检查模块清单，若包含测试模块、Tauri 包或桌面桥接实现则失败。Web 端不提供系统窗口、安装更新、磁盘目录授权、图床和远程图片加载。
- `web/play/storage.ts` 把虚拟手记放在当前站点的 IndexedDB。文稿、草稿、版本、图片和设置分开存储。写入时在事务内部比较版本，旧窗口不能静默覆盖其他窗口的内容。每篇最多保留 40 份历史，历史正文累计超过 32 MiB 时会优先淘汰较旧的副本。打开列表只读版本元数据。
- `web/release.ts` 校验 [GitHub 正式版本接口](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) 的标签、公开状态、发布时间、各平台文件名、下载域名、文件大小和 SHA-256。Windows ARM64 的安装包和便携版必须同时存在或同时缺省。下载页仅在本地使用浏览器提供的处理器信息推荐版本，无法确认架构时保留手动选择。支持 GitHub 的 digest 和发布说明中的校验清单。下载页打开时再次检查，无法联网或元数据异常时标明回退并提供 GitHub 链接。发布流水线触发的构建必须取得有效的线上元数据。`web/snapshot.json` 是离线构建的备用快照，可以用已核对的 `dist-web/release.json` 更新。
- `CHANGELOG.md` 由构建阶段的 Markdown 解析器转换，关闭原始 HTML。英文正文直接写入静态页面，简体中文和日文从同目录的 `CHANGELOG.zh-CN.md` 与 `CHANGELOG.ja.md` 生成。译文只随更新日志页加载。每个版本的编号和日期须一致。`web/static/_headers` 定义 CSP、禁用嵌入、权限策略和缓存。内容哈希资源可长期缓存，下载元数据重新验证。带扩展名的 HTML 由 [Cloudflare Pages 路由](https://developers.cloudflare.com/pages/configuration/serving-pages/) 映射为 `/play`、`/download`、`/changelog`、`/docs`，不使用全站重写。顶层 `404.html` 为错误路径保留 404。

## 浏览器数据

- 点击「导入 Markdown」选择 UTF-8 文稿。导入只创建副本，重名文件自动加序号，磁盘原件不会被修改。一次最多 80 份、总计 64 MiB，单个文件或图片最多 16 MiB。现有文稿默认停笔两秒后保存，未命名文稿保留草稿。关闭前仍建议手动保存重要改动。
- 在文件列表中右键可以重命名、删除。删除也会移除该文稿的历史。插图使用手记中的 `assets/` 相对路径。普通 Markdown 下载保留文本、BOM 和换行格式，带图片迁移请用「导出 Markdown 和图片」生成 ZIP。上传的本地插图、粘贴图片和示例图支持离线打包。外部图片链接和导入文稿所引用的磁盘目录不会自动读取。
- 文稿、历史、图片及草稿不上传，浏览器存储未加密。清理站点数据、隐私浏览结束、配额不足或浏览器回收存储都可能影响数据。不同浏览器、设备和域名之间不共享数据，`pages.dev` 的手记不会随自定义域名绑定自动迁移。清除全部数据前请先导出。站点不放置分析脚本或第三方字体。下载页会向 GitHub 查询发布元数据，外链需用户主动打开。
- 编辑器继承现有富文本安全策略。关系图使用隔离的 Worker 和 SVG 白名单，公式关闭信任选项，外部网页链接需确认。插图按内容校验文件类型，拒绝 SVG 和任意文件路径。静态依赖许可清单见 `/notices.txt`。

## Cloudflare Pages

1. 在目标账户中选择 Workers & Pages，通过 [Direct Upload](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) 创建项目。建议名为 `folby`，生产分支为 `master`。已有同名项目时先核对归属和用途。不要再启用另一套 Git 自动构建。
2. 在 Cloudflare 创建限定目标账户、仅具 `Cloudflare Pages / Edit` 权限的 API Token。将它和账户 ID 分别存入 GitHub 仓库的 Actions Secrets `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`。如果项目名称不同，另设 Actions 变量 `CLOUDFLARE_PAGES_PROJECT`。不要把令牌放进源码、`VITE_*` 变量、截图、日志或命令行参数。日常 CI 无需 DNS 写权限。
3. `.github/workflows/pages.yml` 处理 `master` 更新、PR 和手动运行。PR 只检查。正式发布前验证桌面构建、单测、浏览器端到端和桌面交互，随后只把经过测试的静态产物交给独立发布任务。发布任务才读取 Cloudflare 凭据。`release.yml` 使用仓库令牌，[GitHub 的事件触发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) 会限制衍生事件。本工作流监听 `Release Folby` 的成功完成，从可信的 `master` 重建并重新查询正式版。预发布包不会替代正式下载。
4. 在 Pages 项目中通过 [Custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/) 添加 `folby.byterunning.cn`，再核对 DNS。已托管的区域可在仪表板确认自动创建 CNAME，外部 DNS 请将 `folby` 指向项目实际的 `<project>.pages.dev`。如已有精确的 A、AAAA、CNAME 或 Worker 路由，先确认用途并保存原值，避免覆盖其他服务。等待域名状态 Active、证书就绪。
5. 在目标域名验证四个子路由直接访问和刷新、未知路径 404、`/release.json`、`/sitemap.xml`、`/_headers` 对应的实际响应头以及浏览器文稿恢复。确认手机端可打开侧栏，下载链接的版本及校验值与 GitHub 一致。勿在 Cloudflare 上为 HTML 设置永久缓存。出现问题时在 Pages 的 Deployments 中回滚到上一个已验证的生产部署，再检查最新构建日志。

缺少任一发布凭据时，工作流会明确提示未部署，保留已验证的 `folby-pages` 产物，跳过线上发布。补齐凭据后可在 Actions 手动运行 Folby Pages。也可以登录 Wrangler，核对目标项目后手动上传经过验证的静态文件。回滚网站不会自动回滚用户浏览器中的数据。
