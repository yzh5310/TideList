# 潮汐音乐 · 自建跨设备同步

[返回下载页](https://github.com/yzh5310/TideList/releases/latest) · [项目主页](../README.md)

**只在一台设备选歌，可以跳过本页。** 公开版默认把选歌记录保存在本机。若想在电脑上选几首，再拿手机接着选，可以在自己的 Cloudflare 账号里创建一套同步服务。两端都请使用 0.3.6 或更高版本，并登录同一个网易云音乐账号。

服务由两部分组成。Worker 接收应用的同步请求，D1 数据库保存记录。一个人只需部署一次，配对后电脑可以关机。Cloudflare 的用量与可能产生的费用归部署者，请先查看自己账号的配额。

> 只填写自己部署的地址。启用后，本账号已有的选歌草稿、账号编号、曲目信息、偏好记录和排序快照会发送到该服务。网易云登录凭据和音频不会通过同步服务传输。数据没有端到端加密，服务管理者可以读取数据库。建议仅供自己使用。

## 1. 创建自己的数据库

在电脑上准备好 [Node.js 当前 LTS 版](https://nodejs.org/) 和 [Cloudflare 账号](https://dash.cloudflare.com/)。以下命令使用 Windows PowerShell。无需克隆仓库，也不用下载客户端源码。

打开 PowerShell，逐行运行。第一条命令会在当前目录创建一个新文件夹，请在空文件夹内完成下面的步骤。

```powershell
New-Item -ItemType Directory -Path TideListSync
Set-Location TideListSync
$base = 'https://raw.githubusercontent.com/yzh5310/TideList/main/sync'
Invoke-WebRequest "$base/worker.js" -OutFile worker.js
Invoke-WebRequest "$base/schema.sql" -OutFile schema.sql
Invoke-WebRequest "$base/wrangler.toml" -OutFile wrangler.toml
npx.cmd wrangler@4 login
npx.cmd wrangler@4 d1 create tidelist-sync
```

首次运行 npx 时如提示安装 Wrangler，请确认包名。浏览器打开后登录自己的 Cloudflare 账号并授权。创建数据库后，在输出中找到 **database_id**。若提示自动写入配置，选择否，按下一步手动填写。

## 2. 填好配置并部署

运行 `notepad.exe wrangler.toml`，把 `REPLACE_WITH_D1_DATABASE_ID` 替换为上一步的数据库 ID，保留双引号。保存并关闭。绑定名 `DB` 必须保持大写。

回到同一个 PowerShell 窗口，逐条执行。每一步成功后再继续。

```powershell
npx.cmd wrangler@4 d1 execute tidelist-sync --remote --file=./schema.sql
npx.cmd wrangler@4 deploy
npx.cmd wrangler@4 secret put ADMIN_CODE
```

- 第一步在刚建的远程数据库里创建五张表。确认数据库名称正确后再同意执行。
- 第二步发布 [worker.js](worker.js)。首次部署可能需要按提示注册自己的 workers.dev 子域名。记下输出的正式地址，格式类似 `https://tidelist-sync.你的子域名.workers.dev`。请勿使用预览地址、控制台网址或自定义域名。
- 第三步会提示输入管理码。用密码管理器生成并保存一串至少 **32 个字符**的随机字母和数字，在提示时输入。它用于首次启用和恢复设备，不能用网易云密码、Cloudflare API 令牌或配对码代替。不要写入配置文件或发给别人。

完成后，可以关闭 PowerShell。保留配置文件供以后更新服务使用。如果想查看实际部署内容，可以阅读 [建表脚本](schema.sql) 和 [部署配置](wrangler.toml)。

## 3. 连接第一台设备

1. 在潮汐音乐登录网易云音乐，打开 **设置 → 跨设备同步**。模拟体验和本地音乐模式不显示这个入口。
2. 填入上一步的 HTTPS 地址，点 **验证并保存地址**。验证只检查服务是否可用，不发送歌单或账号信息。
3. 核对屏幕显示的服务地址，在「第一台设备」输入刚才保存的管理码，点 **首次启用同步**。看到上次同步时间后，第一台就准备好了。
4. 点 **配对新设备**，保持二维码或配对码页面打开。配对码仅限本人，5 分钟内有效一次。

## 4. 让第二台设备接着选

1. 登录同一个网易云账号，在 **设置 → 跨设备同步** 填写同一地址并验证保存。
2. 找到「已有设备」，用安卓端拍摄二维码，或手动输入配对码。点 **配对并同步**。第二台设备不需要管理码。
3. 验证效果时，先在第一台设备选一首歌，点 **立即同步**。再在第二台点 **立即同步**，从「历史记录」打开同一批次，检查已选歌曲。直接点歌单卡片会新开一批。

## 常见问题

| 现象 | 处理方法 |
| --- | --- |
| 浏览器打开服务地址看到 404 | 服务只处理应用发出的 POST 请求。用应用里的「验证并保存地址」检查。 |
| 验证失败 | 检查两端网络能否访问 workers.dev，核对地址、DB 绑定、五张表和 ADMIN_CODE。只有部署完成且管理码生效后才会通过。 |
| 提示账号已激活或配对码无效 | 回到已连接设备重新生成配对码，两端确认账号和地址一致。 |
| 旧设备丢失 | 新设备验证地址后，在「第一台设备」填管理码，展开「无法使用旧设备？」，确认撤销旧设备并恢复。云端记录保留，其他设备需重新配对。 |
| 可以更换服务吗？ | 首次启用或配对前可改地址。成功后，本机此账号绑定该服务，即使断开也只允许连回原地址，以免把已有草稿误传给另一台服务器。请妥善保留原 Worker 域名和数据库。 |
| 断开后无法写入网易云 | 为避免两台设备重复提交，曾启用同步的设备需要重新配对才能写入网易云。本地选歌仍可使用。 |

参考 [Cloudflare D1 入门](https://developers.cloudflare.com/d1/get-started/) 和 [Worker 密钥管理](https://developers.cloudflare.com/workers/configuration/secrets/)。
