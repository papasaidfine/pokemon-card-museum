# Pokémon Card Museum

一个跑在自己 NAS 上的私人宝可梦卡牌收藏馆：按年代、系列、宝可梦浏览历代卡牌，把单张卡拿在“手里”翻转、放大、看闪卡反光，并用 3×3 收藏册整理自己的收藏。

每个人用自己的账号登录，各有各的收藏；不登录什么都看不到。卡牌图片下载到 NAS 之后，全部功能都不再需要互联网。

- [在群晖上部署](#在群晖上部署)
- [下载卡牌](#下载卡牌)
- [账号](#账号)
- [使用](#使用)
- [备份、升级与迁移](#备份升级与迁移)
- [卡库覆盖范围与已知限制](#卡库覆盖范围与已知限制)
- [许可与致谢](#许可与致谢)

## 在群晖上部署

需要 DSM 7.2 和 Container Manager。镜像发布在 `ghcr.io/papasaidfine/pokemon-card-museum`，是 x86-64 的（DS923+ 属于这一类），NAS 第一次启动时会自动下载它。NAS 上不需要源代码，只需要两个配置文件。

以下命令通过 SSH 在 NAS 上执行。群晖上 `docker` 需要 `sudo`；如果提示找不到 `docker compose`，换成 `docker-compose`。

**1. 取得配置文件并准备目录**

```sh
mkdir -p /volume1/docker/pokemon-museum/userdata /volume1/pokemon-assets
cd /volume1/docker/pokemon-museum
curl -fLO https://raw.githubusercontent.com/papasaidfine/pokemon-card-museum/main/docker-compose.yml
curl -fL -o .env https://raw.githubusercontent.com/papasaidfine/pokemon-card-museum/main/.env.example
```

其中两个目录用来存放数据：

| 目录 | 内容 | 大小 | 丢了怎么办 |
|---|---|---|---|
| `/volume1/pokemon-assets` | 卡牌图片、纹理、卡牌数据库 | 完整卡库约 18.5 GB | 可以重新下载 |
| `.../userdata` | 账号，以及每个人的收藏册、最爱、拥有数量、愿望单 | 很小 | **无法恢复，请备份** |

**2. 填写配置**

```sh
id          # 查看自己的 uid 和 gid
```

编辑 `.env`：

- 确认两个路径。
- 把 `PUID` / `PGID` 改成上一条 `id` 命令显示的 `uid` / `gid`。容器以这个用户身份运行，所以它必须对上面两个目录有写权限。
- 给 `ADMIN_PASSWORD` 填一个至少 8 位的密码。这是管理员（默认用户名 `admin`，可用 `ADMIN_USERNAME` 改）登录用的；密码里有 `$` 等特殊字符时用单引号括起来。
- 端口默认 `8080`，用 `MUSEUM_PORT` 修改。

**3. 启动**

```sh
sudo docker compose up -d
```

打开 `http://<NAS 地址>:8080`，用管理员账号登录。此时展厅是空的，下一步下载卡牌。

**4. 可选：放上 Logo 和背景图案**

在卡牌目录下建一个 `brand` 文件夹，放入自己保存的图片，刷新网页即可生效：

| 文件 | 用途 |
|---|---|
| `/volume1/pokemon-assets/brand/logo.png` | 顶栏左侧的 Logo（透明底 PNG，显示高度约 54 像素） |
| `/volume1/pokemon-assets/brand/pattern.jpg` | 印在布纹背景上的平铺图案（白底浅色线稿效果最好） |

这两个文件不随项目提供，下载工具也不会去获取它们。没有时，顶栏显示文字 “Card Museum”，背景是素色布纹。

**5. 可选：从外面访问**

通过 Tailscale 访问时，把地址换成 NAS 的 Tailscale 地址即可，不需要额外配置。

也可以用 Cloudflare Tunnel 这样的隧道把它放到公网，隧道指向 `http://<NAS 地址>:8080` 即可。页面、接口和卡图都要登录后才能访问；卡图的响应标记为 `private`，CDN 不会把它缓存下来发给没登录的人；同一个地址连续输错 10 次密码要等 15 分钟。放到公网前请把管理员密码设得足够长，并且只给认识的人开账号：这些卡图没有再分发的许可。

## 下载卡牌

用管理员账号登录，点顶栏右侧的设置按钮，进入**管理后台**：

1. 点**同步卡牌目录**（只下载几 MB）。页面会列出全部 180 个系列，以及每个系列已经下载了多少。
2. 勾选要下载的系列。可以勾一整个展区，也可以**全选**。
3. 点**估算下载量**，看要下载多少、磁盘还剩多少。
4. 点**下载**。

下载在 NAS 上进行，可以关掉浏览器，回到这个页面就能看到进度。下载完的卡牌马上出现在展厅里，不需要重启应用。

完整卡库是 20,821 张卡、约 3.2 万个文件、约 18.5 GB（下载约 17 GB，另有约 1.2 GB 是在 NAS 上生成的缩略图和处理后的纹理）。

需要知道的几点：

- **可以随时停止。** 再点一次下载会从断点继续，已有的文件不会重复下载。重启容器也会中断下载，同样可以接着来。
- **个别文件失败不会中止整个任务。** 结束时会显示失败数量，再下载一次同样的系列即可重试。
- **以后出了新系列**，同步卡牌目录，点**选中未下载完的**，再点下载，只会下载新增的部分。
- **检查完整性**：**检查全部**（或勾选后**检查选中的**）报告缺失或损坏的文件。
- **卡牌显示不对时**，点**重建数据库**：它用磁盘上已有的文件重新生成卡牌数据库，不下载任何东西。
- 图片来自公开的爱好者站点，下载时同时只开 4 个连接。

### 用命令行下载

同样的事也可以在 NAS 的命令行里做。下载工具和应用在同一个镜像里，按需运行，用完即退出：

```sh
sudo docker compose run --rm museum assets sync                       # 同步卡牌目录
sudo docker compose run --rm museum assets sets                       # 列出系列和已下载的比例
sudo docker compose run --rm museum assets plan --set base1,swsh9     # 估算，不下载
sudo docker compose run --rm museum assets fetch --series "Sword & Shield"
sudo docker compose run --rm museum assets fetch --all
sudo docker compose run --rm museum assets verify --all --deep        # 连每个文件的哈希一起校验
```

`plan`、`fetch`、`verify` 都用 `--set`、`--series` 或 `--all` 选择系列。其余选项见 `sudo docker compose run --rm museum assets --help`。

## 账号

没有自助注册。管理员在**管理后台 → 用户**里：

- **新建账号**：填用户名和密码，把它们告诉对方。
- **重设密码**：对方忘了密码时用；重设后对方的所有设备都要重新登录。
- **设为管理员 / 改为成员**：管理员除了自己的收藏，还能管理卡库和账号。
- **删除账号**：对方的收藏会一起删除，无法恢复。

每个账号有自己的收藏册、最爱、拥有数量和愿望单，互相看不到。成员在**设置 → 修改密码**里改自己的密码。

`.env` 里的管理员账号以 `.env` 为准：改密码就是编辑 `ADMIN_PASSWORD` 后重新执行 `sudo docker compose up -d`，忘了密码也这样找回。

## 使用

**展厅**按发行年代列出各个展区和系列。**图鉴**按宝可梦列出它历代的全部卡牌。**搜索**可以按卡名、编号、系列、画师查找，宝可梦的名字用中文或英文都行（「快龙」和 `dragonite` 找到的是同一批卡，「龙」会找到所有名字里带龙的宝可梦）。点「筛选」可以再按展区、系列、年份、稀有度、类别、闪卡工艺、画师缩小范围；搜索和筛选条件保存在地址里，可以收藏为书签。

### 设置

顶栏右侧的按钮打开设置：

| 选项 | 可选 | 说明 |
| --- | --- | --- |
| 语言 | English、中文 | 整个界面的语言。第一次打开时跟随浏览器的语言，登录页右下角也可以切换。 |
| 外观 | 浅色（默认）、深色、跟随系统 | 深色是同一张桌布的夜间版。 |

这两项只保存在当前设备的浏览器里，所以手机和电脑可以各选各的。设置面板的下半部分是账号：修改密码、退出登录，管理员还有管理后台的入口。

选中文后，除了界面文字，名称也换成中文：

- **宝可梦**用官方中文名，卡名里的其余部分保持卡面原样，例如 `Dragonite ex` 显示为「快龙 ex」。训练家卡和能量卡保持英文。卡面原名仍可在卡牌详情里看到。
- **系列和展区**显示中文译名，例如 `Jungle` 显示为「森林」。这些卡是英文版，大多数系列没有发行过中文版，所以系列名是本馆自己的翻译，不是官方名称；英文原名会以小字标在旁边。译名表在 `server/set-names.json`，表里没有的新系列显示英文原名。
- **稀有度、类别、属性**保持卡面上的英文。

### 欣赏一张卡

点任意一张卡，它会从列表里翻转着被拿到面前，页面留在原处变暗。点卡牌旁边的暗处、按关闭按钮或 `Esc`，卡牌回到原位。

| 操作 | 鼠标 / 键盘 | 触屏 |
|---|---|---|
| 倾斜，让光在卡面上移动 | 在卡上移动鼠标 | 卡牌静置时会自己缓慢摆动 |
| 转动卡牌 | 按住卡牌拖动 | 手指在卡上拖动 |
| 翻到背面 | 「翻面」按钮、`F`，或把卡拖过四分之一圈 | 「翻面」按钮，或把卡拖过四分之一圈 |
| 放大 | 滚轮、`+` `-`，放大后拖动平移 | 双指捏合，放大后单指平移 |
| 上一张 / 下一张 | `←` `→` | 卡牌下方的箭头 |
| 查看详情 | 「详情」按钮或 `I` | 「详情」按钮 |
| 关闭 | `Esc`，或点卡牌旁边的暗处 | 右上角关闭按钮，或点卡牌旁边的暗处 |

平时只显示卡名和编号。其余内容都在「详情」里：宽屏从右侧滑出，手机竖屏从底部升起。

同一张卡如果有多种印刷版本（标准、反闪、精灵球闪、大师球闪），可以在详情里切换。

详情里会标明闪卡效果的来历：

- **✦ 真实纹理**：使用这张卡专属的闪卡纹理，由对应年代的效果渲染。
- **✦ 真实纹理 · 效果适配**：纹理是这张卡专属的，光泽效果借用了相近年代的渲染方式。
- **✧ 模拟效果**：这张卡没有可用的专属纹理，光泽按稀有度模拟，不代表真实印刷工艺。

列表里卡牌右下角的 ✦ / ✧ 是同样的含义。

### 收藏

在卡牌的详情里可以把卡标为**最爱**、加入**愿望单**、记录**拥有数量**，或放入某一本**收藏册**。

**收藏**页面是收藏册书架，以及最爱、已拥有、愿望单三个列表。收藏册是 3×3 卡位的活页册，宽屏显示对开两页，手机显示单页，用两侧箭头或 `←` `→` 翻页。点「整理」后可以：

- 拖动卡牌到另一个卡位（目标卡位有卡则两张互换）；
- 拖着卡牌在页面边缘停留片刻来翻页，把卡挪到别的页；
- 点空卡位的 `+` 往这个位置放卡，点卡牌角上的 `×` 移除；
- 重命名或删除这本收藏册。

收藏数据保存在 NAS 上，跟着账号走，所以同一个账号在电脑、iPhone、iPad 上看到的是同一份。

在 iPhone 和 iPad 上，可以用 Safari 的「添加到主屏幕」把它装成一个全屏应用。

## 备份、升级与迁移

**备份收藏。** 两种方式任选：

- 每个人在自己的「收藏」页点「导出备份」，得到一个 JSON 文件；之后用「导入」恢复，导入时可以选择替换自己现有的数据或与之合并。
- 直接备份 `userdata` 目录（例如加入 Hyper Backup 任务），里面是所有账号和所有人的收藏。复制文件前先 `sudo docker compose stop`，避免复制到写了一半的数据库。

**备份卡库。** `pokemon-assets` 目录里的内容都能重新下载，但来源是爱好者维护的站点，不保证永远在线。如果想长期保存，把这个目录也纳入备份。

**升级应用。** 下载新镜像并用它替换容器：

```sh
cd /volume1/docker/pokemon-museum
sudo docker compose pull
sudo docker compose up -d
```

卡库和收藏数据都在容器之外，升级、删除或重建容器都不会影响它们。升级后如果卡牌显示异常，在管理后台全选并下载一次：它会补齐新版本需要的文件，不会重新下载已有的。

**迁移到另一台机器。** 复制 `docker-compose.yml`、`.env`、`pokemon-assets` 和 `userdata`，在新机器上按部署步骤启动即可。

## 卡库覆盖范围与已知限制

卡牌目录是英文版，共 180 个系列、20,821 张，从 1999 年的 Base 到 2026 年的 Delta Reign，包括 Generations（20 周年）、Celebrations（25 周年）和 30th Celebration。

| 年代 | 卡牌数 | 卡面图 | 闪卡效果 |
|---|---|---|---|
| Base、Gym、Neo、e-Card、EX、Diamond & Pearl、Platinum（1999–2009） | 约 5,300 | 扫描图，Base 等为 600×825，EX 系列只有 400×550 | 模拟 |
| HeartGold & SoulSilver、Black & White、XY、Sun & Moon（2010–2019） | 约 6,900 | 734×1024 | 约 2,500 张闪卡有真实纹理，效果为适配 |
| Sword & Shield（2020–2023） | 约 3,700 | 734×1024 | 约 1,840 张有真实纹理 |
| Scarlet & Violet、Mega Evolution（2023–2026） | 约 4,900 | 733×1024 | 约 4,800 张有真实纹理，含反闪、精灵球闪等版本 |

已知限制：

- **只有英文卡。** 数据源没有日文和中文卡。
- **2010 年以前的卡没有真实闪卡纹理**，任何来源都没有，所以这些卡的闪光是模拟的。
- **老卡的图片分辨率受来源限制**，放大后会模糊，尤其是 2003–2007 年的 EX 系列。McDonald's Collection 2014、2015、2017、2018 只有 320×448 的小图。
- **McDonald's Collection 的卡显示为普通卡，没有闪光。** 数据源没有记录这些卡的稀有度，无法判断哪些是闪卡。
- **印刷版本只区分到标准、反闪、精灵球闪、大师球闪。** 第一版、无影版等老卡变体，以及 2023 年以前的反闪卡，数据源没有记录。
- **少数卡不在目录里**：Mega Evolution 时代的 Black Star Promo（约 117 张）、一部分 Scarlet & Violet 的特典卡，以及 McDonald's Collection 2013。
- **Celebrations 和 30th Celebration 的经典复刻合集**没有匹配到纹理，按模拟效果显示。
- **在 iPhone、iPad 和 Mac 的 Safari 上，朱紫年代的稀有闪卡显示为磨砂银光**，而不是电脑 Chrome 上的彩虹条纹。Safari 渲染原版彩虹效果时会过曝，所以换用了反闪卡的渲染方式；闪光的位置仍然来自每张卡自己的纹理。
- **没有使用手机陀螺仪。** 浏览器只允许 HTTPS 页面读取设备朝向，而本应用通过 HTTP 提供服务。
- **自动化测试在 Chromium 上运行**，没有覆盖 Safari。

## 许可与致谢

代码以 [GPL-3.0](LICENSE) 发布。闪卡渲染直接使用了 Simon Goellner 的两个项目，它们也是 GPL-3.0：

- [pokemon-cards-css](https://github.com/simeydotme/pokemon-cards-css)（Sword & Shield 年代的效果）
- [pokemon-cards-151](https://github.com/simeydotme/pokemon-cards-151)（Scarlet & Violet 年代的效果）

卡牌数据和图片来自：

- [pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data)：卡牌目录
- [TCGdex](https://tcgdex.dev)：McDonald's Collection 2023、2024 的卡牌数据（上游目录没有这两套和 2026 这一套）
- [malie.io](https://malie.io/static/)：闪卡纹理
- images.pokemontcg.io 与 images.scrydex.com：卡面图片
- [PokeAPI](https://github.com/PokeAPI/pokeapi)：宝可梦的中英文名称对照表（已随应用打包，运行时不联网）

卡牌图片、名称和标志的版权属于 The Pokémon Company、Nintendo、Creatures 和 GAME FREAK。项目本身不包含官方 Logo 和图案；标签页上的大师球图标是自绘的。这些来源都没有授予再分发的许可。本项目只用于私人欣赏：请不要公开分享下载下来的图片，也不要把账号发给不认识的人。

## 开发

需要 Node.js 24 和 pnpm。

```sh
pnpm install
pnpm test                         # 单元与接口测试，使用本地生成的测试卡库，不联网
pnpm build && pnpm test:e2e       # 浏览器端到端测试（桌面与手机触屏）
docker build -t pokemon-card-museum:latest .
tests/docker-offline.sh           # 在断网容器里跑同一套测试，并验证重建容器后数据仍在
```

推送到 `main` 后，GitHub Actions 会构建镜像并发布为 `ghcr.io/papasaidfine/pokemon-card-museum:latest`。

本地运行：`ASSETS_DIR=./data/assets USERDATA_DIR=./data/userdata node tools/assets.js fetch --set base1`，再用同样两个环境变量加上 `ADMIN_PASSWORD=<至少 8 位>` 启动 `pnpm start`。
