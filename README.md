# 隐形战争

隐形战争诞生于高中的某几节晚自习，isin 是其规则的创作者，R 依靠 AI 工具优化了规则并实现了它。

三人、五战区、十回合的手机网页策略游戏。原作：**isin ，R**。一台电脑当主机，三位玩家用各自的手机浏览器加入，由服务器自动结算。主机也可以参加，总人数仍为三人。

## 下载游玩

[下载 Windows 安装版](https://github.com/jiangheliushang23/invisible-war/releases/download/v1.1.0/invisible-war-v1.1.0-win-x64-setup.exe) · [下载免安装 ZIP](https://github.com/jiangheliushang23/invisible-war/releases/download/v1.1.0/invisible-war-v1.1.0-win-x64.zip) · [v1.1.0 更新记录和校验文件](https://github.com/jiangheliushang23/invisible-war/releases/tag/v1.1.0)

两种版本均适用于 Windows 10/11 x64。想先看地图，可以单独打开「3D 沙盘预览」试分兵、切换公告与真实结果。预览使用示例数据，无需联网。

1. 安装版运行 `-setup.exe` 结尾的文件，在开始菜单打开「隐形战争」。免安装版将整个 ZIP 解压到可写的新目录，再打开解压后的文件夹。
2. 同一 Wi-Fi／热点选「局域网开局」，不同网络选「异地开局」。免安装版双击相应的 `.cmd` 文件。
3. 按启动窗口的提示打开地址。页面显示“通讯已连接”后，一人填写昵称创建房间，将同一个访问地址和六位房间码发给另两人。
4. 三人选角并准备后，由房主开始。角色可以重复，提交前可以改，提交后锁定。十回合结束后可在原房间再来一局。

游玩包自带运行环境和已构建的页面，无需安装 Node.js、pnpm 或其他开发工具，启动时不下载游戏依赖、不编译。详细步骤见包内 `开始之前.txt` 和 `使用说明.txt`。

| 方式 | 玩家怎样连接 | 主机要求 |
| --- | --- | --- |
| 局域网 | 手机与电脑连接同一 Wi-Fi／热点，打开窗口显示的手机地址 | 保持开机、联网且不休眠；无需外网 |
| 异地临时公网 | 各自用自己的网络，打开窗口显示的 HTTPS 邀请网址 | 需要外网；游戏和临时隧道持续运行 |

Windows 防火墙询问时，为当前可信的专用网络允许包内 Node.js 连接。访客 Wi-Fi 或开启了设备隔离的路由器可能阻止局域网互通，可以换普通 Wi-Fi 或同一个热点。电脑通过网线连接同一路由器也可以。

异地模式使用 Cloudflare 免费临时隧道；它可能因网络或服务限制连接失败，不提供固定网址或持续可用保证。启动失败会显示原因，并在包内 `data/logs/` 保留诊断日志。整局请使用同一个地址，保持原启动窗口；结束时在该窗口输入 **Q 后回车**，或按 **Ctrl+C**。切换联机方式前先停止当前运行。端口 3000 被其他程序占用时，启动器会提示，不会关闭其他程序。

## 恢复进度与更新

刷新、临时断网或切换应用后，用原手机、原浏览器、原访问地址返回即可恢复当前身份与进度。不要清除站点数据，也不要用随时会关闭的无痕窗口。换手机、换浏览器，或临时公网网址变化后，身份不能自动迁移；局域网地址变化也会使浏览器将它视为另一个站点。有人永久失去身份时，房主可结束本局，再重新开局。

首次开局会在游戏目录创建 `data`。安装版从开始菜单的「隐形战争 · 游戏目录」打开，默认位置是 `%LOCALAPPDATA%\Programs\InvisibleWar`。卸载会保留 `data`。手动迁移旧版存档时，请按以下步骤操作。

1. 停止旧版和新版的启动窗口。
2. 安装新版或将 ZIP 解压到新目录。若需重装安装版，请先在 Windows 设置的应用列表中卸载旧版。
3. 如果新目录中已有需要保留的数据，先单独备份。把旧版的整个 `data` 目录复制到新目录后再开局。原目录重装且已保留存档时可跳过复制。

不要在运行中复制 SQLite 文件，也不要只复制其中一个文件；整个 `data` 目录一起迁移。存档含玩家身份凭据，不要公开分享自己的 `data`。更新采用手动下载，不会自动替换程序。

## 规则与验证范围

规则依据 [规则修订版](docs/隐形战争_规则修订版.docx)，游戏内右上角“规则说明”可随时查看。角色选择公开，实际驻军、毒区和他人未公开行动按规则保密。无行动倒计时；房主中止对局不判定胜者。

兵力按 1/1024 兵的整数单位保存。新兵锁定后依次结算守势、毒伤、股神增殖和战斗；随后为赌神预测、神诸葛公告、神盗交换、更新公告、千里眼窥见。十回合后公开真实归属和人数，按占区数、总驻军排名，同分并列。重复角色的资源各自记录，处理顺序首回合随机，此后轮换。

安装版和免安装版的实测结果与尚未完成的项目见 [Windows 验收记录](docs/PORTABLE-VALIDATION.md)。浏览器自动化不能替代真实三台手机、干净 Windows 10 系统和实际移动网络的验收。

## 源码与本地开发

需要 Node.js **24.x**、pnpm **11.25.0**。源码包 `invisible-war-v1.1.0-source.zip` 与游玩包分开提供；源码不含运行环境和已安装依赖。

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm start
```

只想体验沙盘时，运行 `pnpm build:preview`，再用浏览器打开项目根目录下的 `3D沙盘预览.html`。这个单文件预览使用示例数据，可离线试分兵、切换地图、对比终局公告与真实结果。三人对局仍从正常游戏入口进入。

开局默认显示 3D 沙盘。点雪山、城堡、市集、峡谷或水车湾，也可以点地名，所选战区的分兵操作会移到列表首位。旗色对应当前公告，终局可切换查看最后一次公告和真实结果。地图右上角可切换平面图。浏览器不支持 WebGL、图形上下文丢失或模型加载失败时会自动使用平面图，已填的分兵数会保留。

五个战区由 Kay Lousberg 的 KayKit Medieval Hexagon Pack 1.0 素材改制，使用 18 个模型，按战区合并并烘焙了颜色。模型文件 `src/client/assets/kaykit-medieval.glb` 内的五个网格名为 `Sector_A` 到 `Sector_E`。构建时模型随网页打包，局域网对局无需从外网加载模型或贴图。素材来源及 CC0 许可见 [NOTICE](NOTICE)。

生产模式由同一个服务提供页面和 Socket.IO，默认监听 `0.0.0.0:3000`。开发模式 `pnpm dev` 启动后端 3000 与前端 5173；手机访问电脑的 5173 端口。

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test:browser
```

Windows 已安装 Edge 时，可在 PowerShell 设置 `$env:PLAYWRIGHT_CHANNEL='msedge'`，再运行 `pnpm test:browser`。浏览器测试使用独立身份与临时数据库；规则和服务器测试覆盖结算、行动校验、隐藏信息、去重及重启恢复。

主要代码：`src/rules/engine.ts` 为独立规则引擎，`src/server/app.ts` 管理房间和阶段，`src/client/` 为手机界面。客户端只提交行动，服务器校验并持久化后确认；重连时重新获取该玩家有权查看的完整视图。

## 构建 Windows 发布包

在项目目录安装锁定的依赖后，运行：

```sh
node scripts/build-release.mjs
```

构建器在干净目录生成预构建服务器、游戏页面和离线预览，下载并校验固定版本的运行文件与 NSIS 3.13，收集第三方许可。第一次构建需要联网；普通玩家启动游玩包无需安装或构建。

产物位于 `release/`：

- `invisible-war-v1.1.0-win-x64-setup.exe` 为当前用户安装游戏，附开始菜单入口和卸载程序。
- `invisible-war-v1.1.0-win-x64.zip` 是免安装游玩包。
- `invisible-war-v1.1.0-source.zip`：独立源码包。
- `SHA256SUMS` 包含安装包和两个压缩包的 SHA-256 校验值。

构建缓存位于 `.release-cache/`，不随源码发布。发布目录不应含个人 `data`、日志、身份令牌、`.env`、测试产物或本机临时网址。下载后可用 PowerShell 的 `Get-FileHash -Algorithm SHA256 .\invisible-war-v1.1.0-win-x64.zip`，与 `SHA256SUMS` 对照。

## Linux 固定公网部署

也可自行准备 Linux 服务器和域名，通过 Docker Compose 与 Caddy 提供固定 HTTPS 地址。域名指向服务器，开放 80、443 端口；IPv6 不可达时不要设置 AAAA 记录。

```sh
cp .env.example .env
# 编辑 .env，设置 DOMAIN 和 ACME_EMAIL
docker compose up -d --build
docker compose logs -f --tail=100
```

必须保持单个应用实例。SQLite 保存于 `game_data` 持久卷；不要执行 `docker compose down -v`，该命令会删除持久数据。普通升级在更新代码后运行 `docker compose up -d --build`。停服备份：

```sh
docker compose stop app
docker compose cp app:/app/data ./backup-data
docker compose start app
```

恢复前停服，将整个备份目录放回 `/app/data/`，确认文件归容器的 `node` 用户所有后启动。Docker 和 Linux 部署的实测范围以验收记录为准。

## 服务配置

以下配置面向源码部署；便携版由启动器设置包内存档和页面目录。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATABASE_PATH` | `data/game.sqlite` | SQLite 路径，目录自动创建 |
| `WEB_ROOT` | `dist/web` | 构建后的页面目录 |
| `ALLOWED_ORIGINS` | 空 | 额外允许的来源，用逗号分隔；同源始终可连接 |

`pnpm start` 读取进程环境，不自动加载 `.env`；Compose 会读取项目 `.env`。健康检查地址为 `/healthz`。

## 署名与许可

原作署名 **isin ，R**。本项目自有代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)：可在许可范围内用于个人娱乐、学习研究等非商业用途，并依条款修改、再分发。再分发时请保留 `LICENSE`、`NOTICE` 和要求的署名。商业用途需另行取得权利人的许可；这里的中文说明不替代英文许可证原文。

Node.js、cloudflared 及其他第三方组件继续适用各自的许可证，不因本项目许可改变。游玩包内 `third-party/` 保存相应许可与声明，具体组件和来源见 [NOTICE](NOTICE)。
