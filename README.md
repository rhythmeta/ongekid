# ongekid

为 rhymes 构建 ONGEKI 日服离线曲库与封面。只包含静态数据构建工具，不处理玩家账号或成绩。

## 构建

在仓库根目录使用 Node.js 22 或更高版本，无需安装依赖。

```sh
npm run build:static-bundle
```

完整产物在 `dist/`。部署前通过环境变量 `STATIC_BASE_URL` 指定资源域名，默认值为 `https://ongekid-assets.rhythmeta.org`。先上传 bundles 和 jackets，再替换 manifest，保留旧版本供下载中的客户端使用。

- `manifest.json` 记录产品 ongekid、版本、SHA-256、源文件摘要、资源地址及大小。
- `bundles/<sha256>.json` 包含 schemaVersion、catalog 和 aliases。aliases 暂为空。
- `jackets/` 按 imageName 存储封面。上游部分 PNG 扩展名文件实际为 JPEG，读取时按内容解码。
- `artifacts/report.json` 在发布目录外，记录冲突、缺失、上游 ID 变化和新增映射。

只更新曲库时运行 `npm run build:catalog`，输出到 `catalog-only/`，清单直接引用 arcade-songs 封面。删除 `.cache/ongekid-jackets/` 可以强制刷新全部封面。

## 来源与合并规则

用 [arcade-songs](https://dp4p6x0xfi5o9.cloudfront.net/ongeki/data.json) 保留版本和历史曲目，用 [SEGA](https://ongeki.sega.jp/assets/json/music/music.json) 判断当前收录与显示等级，用 [OTOGE DB](https://github.com/zvuc/otoge-db) 补充定数、物量、Bell、谱师及敌人信息。官方新增曲目尚未进入 arcade-songs 时构建会中止，避免发布缺曲包。

以实装日、std 或 lun、标题进行跨源匹配。同名条目发生碰撞时中止构建。客户端以 songId 和 difficulty 标识谱面，segaId、otogeId、arcadeId 仅用于外部映射。LUNATIC 保留独立条目，isLevelZero 标记等级 0。

新增条目按键生成确定性 ID。检查报告后运行 `npm run build:catalog -- --update-ids` 并提交 data/song-id-map.json。若上游更正标题或日期，构建会报告 disappeared，确认身份后把原 ID 移到新键再构建。不要将同一 ID 分配给不同条目。

只采纳与显示等级一致的明确 internalLevel 或 OTOGE DB 定数。两个来源冲突时保留报告并将定数置空。缺失时可由 data/supplements.json 中当前版本的 [定数表](https://qman11010101.github.io/constant-table/ongeki.html) 摘录补充。等级 0 不参与定数统计。constantSource 标识实际来源，缺失与冲突均不能按显示等级计算 Rating。

## 自动构建

GitHub Actions 在 main 推送、手动触发和每日 UTC 02:25 构建。仓库变量 STATIC_BASE_URL 可覆盖资源地址。工作流上传产物和报告。设置 CLOUDFLARE_API_TOKEN 与 CLOUDFLARE_ACCOUNT_ID 两项 Actions 密钥后，main 分支构建成功会自动部署。自定义域名 `ongekid-assets.rhythmeta.org` 已绑定到 Worker，日常部署只更新资源，不修改域名路由。也可以在本地完成全量构建后运行 `wrangler deploy`。数据与封面归各自权利人所有。

## 音符统计

`data/note-counts.json` 按 songId 和 difficulty 保存 OGKR 的计数。更新时优先采用较新的有效谱面，跳过空文件。总音符数等于 tap、hold、side、shold（侧键长按）和 flick 之和，bell 单独计数。已有统计的谱面以此文件为准，缺少统计时沿用上游 total 和 bell。构建报告的 detailedCharts 记录详细谱面数，noteOverrides 列出覆盖的上游差异。

## 收藏品

`catalog.collectibles` 随曲库发布，包含卡片和技能、称号、姓名框、服装、配饰、系统语音和资料语音。WebP 和 Ogg Vorbis 文件按内容哈希寻址，客户端按需获取。常规构建读取 `data/collectibles.json`，缓存缺失时从已部署的静态资源恢复并校验 SHA-256。

更新本地数据时，按本体、更新包、Option 的顺序传入目录。音频导出需要 PATH 中的 vgmstream-cli。示例中的路径应替换为实际路径。

```sh
uv run --with UnityPy python src/extract-collectibles.py base/GameData/A000 update/GameData/A000 option/A*
uv run --with soundfile python src/extract-voices.py base/Sound
npm run build:static-bundle
```

首发新素材时先从导入机器部署 dist，再提交索引供定时构建使用。游戏原文件和导出的二进制素材均不入库。
