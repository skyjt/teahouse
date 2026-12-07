<div align="center">

<img src="build/icons/pantry-logo-icon.png" width="64" height="64" alt="" />

<h1>茶话间 · Teahouse</h1>

<p>在同一局域网里聊天、贴截图、传文件。<br />Windows、macOS 和 Linux（含统信 UOS）可以一起用，无需账号或服务器。</p>

<p><strong><a href="#下载茶话间">下载 0.72.1</a></strong> &nbsp;·&nbsp; <a href="#和内网通同事聊天">内网通互通</a> &nbsp;·&nbsp; <a href="README.en.md" lang="en">English</a></p>

</div>

## 下载茶话间

下表可直接下载 **0.72.1**。如果要把软件带进隔离网，可以提前下载对应的安装包，拷进内网后安装。

| 你的电脑 | 选择安装包 |
| --- | --- |
| **Windows 7 SP1 及以上** | [64 位][win64] · [32 位][win32] |
| **统信 UOS 20 / Debian 10 及以上** | [x64 .deb][deb64] · [ARM64 .deb][debarm] |
| **macOS 12 及以上** | [Apple M 系列][macarm] · [Intel][macintel] |

Windows 便携版、Linux AppImage、macOS ZIP 和各包的 SHA-256 校验值也在发布页。[查看最新正式版](https://github.com/skyjt/teahouse/releases/latest)

<details>
<summary>怎样选 Mac 安装包？首次打开被系统拦下怎么办？</summary>

在苹果菜单的「关于本机」里看「芯片」或「处理器」，再下载对应的 DMG。打开后把 Teahouse 拖入「应用程序」。当前 Mac 包未签名。从本项目发布页下载后，若系统拦下首次启动，可在「系统设置 → 隐私与安全性」中选择「仍要打开」。macOS 12 的入口在「系统偏好设置 → 安全性与隐私 → 通用」。

也可以对刚拖入「应用程序」的这份 Teahouse 执行以下命令，再打开应用。

```bash
xattr -dr com.apple.quarantine /Applications/Teahouse.app
```

</details>

![茶话间群聊实景。三位同事在「周五设计评审」里分享议程文件、引用消息，并约好把会议记录放进文件柜。](assets/readme/chat-zh.png)

<details>
<summary>查看同一会话的深色模式</summary>

![深色模式下的周五设计评审群聊。](assets/readme/dark-zh.png)

</details>

## 第一次和同事聊天

1. **各自在电脑上打开茶话间。** 连入同一个网段，在首次向导里填一个同事认得的昵称。系统询问网络权限时，允许茶话间访问办公局域网。
2. **在「通讯录」双击同事的名字。** 亮绿实心点表示在线，灰色空心环表示离线。先发一句话，再把一张截图粘进输入框。要发资料，可以把文件或整个文件夹拖进聊天窗口。
3. **把讨论留在一个群里。** 在会话列表上方点「＋」发起讨论组，再选择同事。在群里可以 @ 成员或引用消息。想单独说两句，点群成员列表里的头像或姓名就能私聊。群消息里带下划线的 @ 也可以点。

## 和内网通同事聊天

从 0.70.0 起，同事用 Windows 内网通，你用茶话间，双方都能在自己的客户端里聊天。茶话间直接使用内网通原生协议，同网段自动发现。从 0.70.1 起，不同网段也可按茶话间保存的网段查找同事。

在首次向导选择「内网通兼容」，或在 **设置 → 网络 → 客户端互通** 打开「内网通兼容」。打开「通讯录」，展开「内网通联系人」就能看到在线同事和他们设置的头像。也可以直接搜索姓名或 IP，点名字开始聊天。

| 在哪里聊 | 双方可以做什么 |
| --- | --- |
| **和一个人私聊** | 收发中英文文字、表情和图片，发送文件或窗口震动。接收方保存或拒收文件后，发送方能看到结果。 |
| **在内网通原生群里** | 双方都可以建群、邀请和入群，在同一个群里收发文字、表情和图片。在茶话间点「＋ → 新建内网通群」，按昵称或 IP 选人。发出邀请后直接进入群聊，点右上角成员图标可查看入群情况，点成员头像或姓名可单独联系对方。 |

给内网通同事发文件时，可以在本机复制一个或多个文件，在私聊输入框按 `Ctrl+V`（Mac 用 `⌘V`）。确认「待发送附件」里的文件名，再按发送。

同事在内网通里粘贴 Windows 截图，再补一句“请看右上角”，茶话间会按发送顺序显示图片和文字。点击图片即可在独立窗口缩放、旋转、翻页、识别文字或另存。好友名字右侧的橙色「通」图标标明内网通身份。两种聊天的笑脸按钮都可以搜索表情，内网通私聊和群聊可选原版 84 个「原创」及 15 个「班车小子」，也能发送收藏的表情包。

从 **0.72.1** 起，内网通联系人、私聊和群聊记录保存在本机。可以在对方离线时翻阅旧消息、查看已收发的图片和文件记录。0.72.0 及更早版本仅在运行期间保留兼容消息，升级前请先另存仍打开的重要内容。互通以 Windows 经典版 **3.4.3055** 做过验证。[兼容范围与测试记录](docs/nwt-compat-design.md)

## 两端都用茶话间时

| 想做的事 | 在茶话间里怎么做 |
| --- | --- |
| **把截图里的编号复制出来** | 双击聊天图片，点「识别文字」，在原图上划选并复制。文字识别在本机运行，断开外网也能用。 |
| **让同事自己取最新版文件** | 在「我的文件柜」选一个本机文件夹，用「谁能访问」给指定同事下载或上传权限。有人传来新文件，可以在「最近收到」找到它。 |
| **找回上次讨论的结论** | 在当前会话按 `Ctrl+F`（Mac 用 `⌘F`），按关键词、文件名、发送人或日期查找。点结果可回到消息原文。 |
| **请同事看一眼自己的屏幕** | 请对方从私聊发起屏幕查看，你同意后选择要分享的屏幕。对方只能观看，你可以随时结束。 |

## 遇到问题

<details>
<summary>通讯录里找不到同事</summary>

先确认两台电脑连在同一办公网段，防火墙允许茶话间通过。两端都用茶话间时，默认使用 UDP 17878 和 TCP 17879。隔着路由器时，可在「设置 → 网络」添加对方的 IP 或所在网段。

寻找内网通用户时，先看兼容开关是否显示「已开启」。在不同网段时，把对方的 IPv4 网段加入「设置 → 网络」。若使用「批量添加网段」，导入后展开「通讯录 → 内网通联系人」，进入「发现与管理联系人」点「刷新联系人」，核对列表后点「开始扫描」。只知道一位同事的 IP，也可以在该联系人页直接添加。跨网段发现需要两端路由可达，并允许 UDP 9011（发现）和 UDP 9012（会话）双向通信。

</details>

<details>
<summary>内网通发来的图片收不到，怎样反馈？</summary>

如果气泡里出现「重新接收图片」，请在对方仍在线时点击。反馈时注明双方版本、发送时间、私聊或群聊，以及图片是粘贴的截图、选取的图片文件还是内置表情。

在茶话间的「设置 → 关于 → 诊断与反馈」导出诊断包。诊断包默认匿名化地址，保存在本机，由你选择是否附到反馈中。[提交问题](https://github.com/skyjt/teahouse/issues)

</details>

<details>
<summary>应用打不开，怎样取到运行日志？</summary>

可以从本机的日志目录取出近期的 `.jsonl` 文件。

- Windows　`%APPDATA%\茶话间\logs`
- Linux / UOS　`${XDG_CONFIG_HOME:-~/.config}/茶话间/logs`
- macOS　`~/Library/Application Support/茶话间/logs`

</details>

### 数据与网络

茶话间和内网通会话的聊天记录都保存在本机，可通过「完整迁移备份」一起带到新设备。消息和文件在设备间直传，应用不上传聊天内容或使用统计。局域网通信采用**明文传输**，请在受信任的办公内网使用。[协议说明](docs/protocol.md)

### 开发与许可

从源码运行请看[参与开发](CONTRIBUTING.md)。要了解网络、存储和桌面端怎样配合，可读[架构指南](DEVELOPMENT.md)或[文档目录](docs/README.md)。

茶话间自 0.37.0 起采用 GPL-3.0-only，0.36.8 及更早版本已授予的 MIT 权利继续有效。界面、表情和离线 OCR 使用的第三方资源各自保留原许可。[项目许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)

[win64]: https://github.com/skyjt/teahouse/releases/download/v0.72.1/Teahouse-0.72.1-win-x64-setup.exe
[win32]: https://github.com/skyjt/teahouse/releases/download/v0.72.1/Teahouse-0.72.1-win-ia32-setup.exe
[deb64]: https://github.com/skyjt/teahouse/releases/download/v0.72.1/Teahouse-0.72.1-linux-amd64.deb
[debarm]: https://github.com/skyjt/teahouse/releases/download/v0.72.1/Teahouse-0.72.1-linux-arm64.deb
[macarm]: https://github.com/skyjt/teahouse/releases/download/v0.72.1/Teahouse-0.72.1-mac-arm64.dmg
[macintel]: https://github.com/skyjt/teahouse/releases/download/v0.72.1/Teahouse-0.72.1-mac-x64.dmg
