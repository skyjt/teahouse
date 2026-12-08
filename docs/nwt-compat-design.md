# 内网通兼容模式设计文档

从 0.72.1 起，原生内网通和 IP Messenger 模式分别在当前用户的聊天数据库中保存联系人、私聊和群聊消息、已载入的图片以及未读位置。对方离线也能翻阅历史。完整迁移备份包含这些记录。

0.72.2 启动时先显示已保存的联系人。已知设备通过发现回应确认在线，打开聊天或发送时优先建立原生会话并更新昵称、头像和能力。同一局域网保留广播发现，跨网段新增联系人可在通讯录选择「查找新联系人」。

> [简体中文](nwt-compat-design.md) · [English](en/nwt-compat-design.md)

私聊和原生群共用茶话间的表情面板和独立图片查看器。面板可搜索原厂 84 个「原创」与 15 个「班车小子」，按原厂编号或文件名发送。收藏的静态表情以 PNG、动态表情以 GIF 内联发送。通讯录和会话使用橙色「通」标识。

## 当前兼容选择模型

内网通兼容默认关闭。首次向导最后一步只询问一次；之后「设置 → 网络 → 客户端互通」是唯一常驻开关。配置中缺失或非布尔值都视为未选择；只有严格保存的 `true` 会在下次启动时自动恢复。普通茶话间聊天不受该选择影响。已保存 `false` 的用户和已完成资料但未回答该问题的用户区别对待：前者不再询问，后者只看到一次可选问题。支持原生协议时，协议选择只收在设置开关区域的「协议选项」折叠区；向导和通讯录都不修改协议。

每次启用前都会串行检查并启动，用户预检通过也不会绕过正式检查。本机已运行内网通客户端时两种模式都不能启用。内网通原生模式需要 UDP 9011 和 UDP 9012；飞鸽/飞秋互通模式需要 UDP 2425、TCP 2425 和 UDP 9011。检查或绑定失败时兼容保持关闭，界面说明具体的客户端或端口原因，普通聊天继续可用。套接字全部取得前不公布上线状态；任一固定端口失败会释放本次已取得的句柄，之后可重新检测或重试。

## 0.70.1 跨网段发现

在「设置 → 网络」添加对方的 IPv4 网段即可查找跨网段的内网通联系人。批量导入后，在「通讯录 → 内网通联系人 → 发现与管理联系人」点「刷新」，确认网段后开始扫描。兼容已开启时，手动扫描和已排期的共享网段扫描都会探测内网通用户。原厂客户端沿用自己的网络设置。

## 0.71.2 通讯录与个人头像

内网通联系人默认收在通讯录上方的独立分组，人数只统计个人，群聊单列。搜索、最近会话和聊天标题共用同一张联系人头像。

在原版 3.4.3055 上实测，握手的 `INFO/USER_FACE` 和资料变更的 `USER_FACE` 用 `id` 指定文件编号，元素文本是图片的 MD5。头像进入视野时，茶话间向该联系人已通告的文件端口取图，核对大小、内容摘要和图片格式。同一会话内复用已取得的照片。原版恢复默认头像后会清除自定义照片，界面随即显示昵称首字。

## 0.70.1 私聊粘贴文件

文件管理器中复制的普通文件在内网通私聊中先进入待发送列表，确认后逐个使用原生文件通道发送。截图继续作为内联图片。原生群可粘贴图片，普通文件和文件夹会给出提示。普通文本仍粘贴到光标位置。

## 0.67.0-nwt.9 表情与截图回连

原厂 3.4.3055 “原创”面板的 84 个表情编号可直接离线显示。没有合适图标的 6 项显示原厂名称。“班车小子”15 项使用独立的 GIF 文件名，茶话间按原厂清单显示对应的静态表情和原名。两套面板均可离线识别。

发件人公告的图片端口直连失败后，茶话间通过已建立的原生会话请求该发件人回连。本次任务仅请求他在聊天中给出的文件编号。原厂收到完整的大小请求后才返回任务确认。茶话间核对发送地址和一次性任务编号后接收图片，并验证长度和 MD5。同一发件人的回连按图片依次处理。若原厂在确认任务前关闭连接，茶话间会用新的任务编号自动再试一次。若两个方向的连接均不可用，聊天窗口显示直连失败原因和端口。发送者仍在线且图片引用有效时可点“重新接收图片”。

## 0.67.0-nwt.8 私聊文件的发送完成回执

茶话间保存文件后，完成回执同时包含文件总大小、已保存的字节数和可显示的状态文案。原厂经典版 3.4.3055 收到该回执后会移除待发送项，并在聊天记录显示“发送成功”。在 Debian x64 与 Wine 中的原厂客户端验证了这条路径，并对比了两个方向保存的文件内容。原厂还能在茶话间拒收时显示“对方拒绝接收”。

## 0.67.0-nwt.7 Windows 剪贴板截图

原厂内网通 3.4.3055 将测试用的 Windows 剪贴板位图转换为 PNG，再由收件端通过发件人公告的 TCP 端口下载。茶话间支持单张不超过 32 MiB、最长边不超过 8192 像素且总像素不超过 3200 万的内联图片。图片经过长度和 MD5 校验，分块送至桌面程序。连接临时失败时自动重试一次。聊天气泡可显示失败原因及相关端口，文字和其他图片仍按原顺序显示。

## 0.67.0-nwt.6 跨平台测试包

在 0.67.0-nwt.6 的历史测试包中，Linux、macOS 和 Windows 曾默认启用同一套内网通原生协议；当前版本以本文开头的显式选择模型为准。这些包各自携带与 CPU 架构匹配的 Python 解释器和 ENet 动态库。安装后可离线启动，首次运行即可发现同网段的内网通用户。正式版与测试版使用各自的数据目录。Windows 安装版和便携版均提供 32 位与 64 位，Debian / 统信 UOS 提供 amd64 与 arm64 的 DEB 和 AppImage。macOS 提供磁盘映像和 ZIP。每个包在归档前都会启动其中的兼容组件，核对命令应答和退出。

## 0.67.0-nwt.5 原生图文消息

内网通 3.4.3055 可在一条私聊或群消息中穿插文字、表情和多张图片。茶话间沿用发送者的顺序，在每张图片两侧分别显示文字气泡。最近会话按同样的顺序用“[图片]”表示图片。一条原消息增加一条未读。打开私聊后，按原消息处理对方请求的已读回执。加载中的图片先占位，失败时在原位置显示提示，前后的文字仍可阅读。

内网通在消息正文中为每张自选图片提供文件编号和 MD5。茶话间通过发送者名片公布的文件端口取回这张图片，校验实际长度、分块和 MD5，再检查图片格式及尺寸。单张内联图片上限为 8 MiB，支持茶话间可以预览的 PNG、JPEG、GIF、WebP 和 BMP。取图失败时，茶话间在私聊中向发送者提示可以通过“发送文件”重发原图。连续失败的提示会合并。

茶话间用户可以在原生私聊和群聊中点击“发送图片”，一次发送一张。接收者在原厂聊天窗口中直接看图。私聊的“发送文件”仍可传原始文件或较大的图片。原生群聊已验证文字、表情和内联图片，普通群文件尚未验证。

在 Debian x64 上运行测试包，用两台 Wine 11.23 下的原厂 3.4.3055 实测。原厂发出的“文字、图片、文字、图片、文字”在茶话间显示为五个气泡，未读数增加一条。私聊中的图文消息收到了一个已读回执。茶话间向群里发送的图片在两台原厂客户端均与源文件逐字节一致，私聊回传的图片也通过了校验。原厂发送 8,989,840 字节的 PNG 时，茶话间显示两段文字和中间的图片失败提示，原厂在发送者的私聊中收到了重发原图的提示。

## 0.67.0-nwt.4 原生互通测试

在 0.67.0-nwt.4 的历史测试中，Linux x64 测试包首次启动默认使用内网通原生协议；该描述仅作为当时测试背景。茶话间使用本机稳定标识和用户设置的昵称，在原厂 3.4.3055 中作为普通原生联系人出现，可被选进群。两端各自运行一个客户端即可。测试包一次只运行一种互通协议。飞鸽/飞秋需要在设置中手动选择，下次启动沿用已保存的选择。

| 操作 | 这版的行为 |
| --- | --- |
| 发现和身份 | 同网段通过 UDP 9011 发现，经 UDP 9012 可靠会话核对名片和就绪标识。通讯录、搜索、最近会话、聊天标题显示“内网通”或“内网通群”。 |
| 私聊和震动 | 双向收发中英文、换行、Unicode 文字和窗口震动。收到普通消息即回投递确认。对方勾选“消息需回执”时，打开并实际查看会话才发已读通知。 |
| 表情 | 接收原厂“原创”84 个表情。输入面板的 😀 😍 👍 🍎 可作为原厂内置表情双向发送。茶话间使用本地表情资源，原厂使用它自己的图案。其他 Unicode 字符按文字传送，显示由对方字体决定。 |
| 文件和图片 | 私聊支持普通文件和图片附件，用户选择保存位置，可拒收或取消。原厂发送的 Windows 完整文件路径仅取文件名。内联图片、自定义贴图可改用“发送文件”。 |
| 原厂群 | 任一端可发起建群。茶话间从“通讯录 → 内网通联系人 → 建群”选择在线联系人，按对方的入群应答更新成员名单。茶话间收到原厂邀请时可以接受或拒绝。群内互发文字和上述四种表情，成员关系跨重启保留。部分成员离线时，向其余在线成员发送并标记部分发出。 |
| 其余能力 | 群文件和群图片附件尚待实现。群窗口只显示文字和表情。不能呈现的富媒体保留可识别的文字，并在发送方的私聊中提示替代方式。文件夹使用原生拒收操作。 |

两台隔离的 Wine 11.23 虚拟机运行原厂 3.4.3055，一台 Debian x64 节点运行茶话间。实测覆盖原厂建群、原厂群成员列表、双向群文字、双方私聊、震动、原厂内置表情和原厂已读提示。原厂发出的 91,111 字节中文文件名样本、茶话间发出的 PNG 在接收端均通过 SHA-256 核对。原厂 B 关闭飞鸽/飞秋互通后，仍确认了茶话间的私聊，并把原厂 A 和茶话间选入同一个三人群。茶话间完整退出再启动后，从群主恢复了三人名单，在原群继续发言并分别收到了 A、B 的群回复。反过来，从茶话间新建群并邀请两台原厂，双方都接受，原厂显示三人名单并在同一群收发。原厂 A 关机后，茶话间显示“已向部分群成员发出”，B 在原群收到这条消息。茶话间节点也测试了阻断 TCP/UDP 2425。物理 UOS 和其他内网通版本仍需现场验证。

开发者可运行 `npm run test:nwt:native` 测试双端真实 ENet 会话、文件校验、拒收和取消、成员权限和重连，运行 `npm run dist:nwt:uos` 生成安装包。打包时校验并固定 ENet 与项目协议编解码依赖。安装后只依赖本机 Python 3 和包内动态库。兼容会话内存保留最近消息，已接受的群关系保存在测试版自己的数据目录。[协议研究版本](https://github.com/skyjt/nwt-reverse/tree/a9fb033aeb49a262ab1d33eb895ece7fe581d466)

## 独立测试分支实测（2026-12-04）

`0.67.0-nwt.3` 在 `codex/nwt-compat-lab` 分支上提供独立客户端互通。实验使用两台运行官方经典版内网通 3.4.3055 的 Wine 11.23 虚拟机，以及同一网段中运行茶话间 amd64 安装包的 Debian 节点。统信 UOS 实机和其他内网通版本待人工复测。

| 操作 | 茶话间 → 内网通 | 内网通 → 茶话间 |
| --- | --- | --- |
| 同网段发现 | 初始手动地址列表为空，内网通在飞鸽 / 飞秋联系人中显示茶话间 | 茶话间通讯录出现两台官方客户端，姓名旁显示“内网通”。在最近会话和搜索中也能打开联系人 |
| 单聊文字 | 中文、英文、标点、文字表情 `:-) ^_^` 显示正确。该版内网通声明 GBK，遇到 `🙂👍` 会保留草稿并提示 | 原样显示并应答。原厂发送 `🙂👍` 时，报文中已经是 `????` |
| 普通文件、PNG 图片附件 | 用文件或图片附件按钮发出，对方点“接收”。可比较落盘文件的 SHA-256 | 从原厂文件按钮发送，茶话间点“另存为…”后拉取。收到文件邀请和文件保存分别显示 |
| 拒收 | 内网通点“拒绝”，茶话间将原要约标记为已拒收，关闭对应下载 | 茶话间点“拒收本次附件”，原厂显示“发送失败，原因是：对方取消接收”以及“再次发送”。关闭另存为对话框时仍可稍后接收 |
| 发送方取消附件 | 茶话间点“取消发送”，内网通更新原文件消息 | 原厂点“取消”，茶话间将对应要约标记为已取消发送 |
| 文件夹 | 可将文件夹压缩后发送 | 原厂发来文件夹兼容提示，发送方会收到压缩后重发的说明 |
| 内联图片、图形表情 | PNG 使用图片附件入口 | 原厂按钮仅发送固定的兼容提示，没有图片字节或表情编号。茶话间识别提示，原厂聊天窗口实际显示“请用发送文件重发原图”或文字表情的提示 |
| 窗口震动 | 飞秋和飞鸽的两个振屏命令均未使这版原厂窗口移动，发送振屏按钮隐藏 | 点击原厂“发送振屏消息”，茶话间识别该版原厂的完整振屏提示，显示记录并实际震动自己的窗口。原厂聊天窗口收到确认 |
| 原生群聊 | 此次测试中茶话间未能加入原厂群，混合群消息未进入收发测试 | 两台原厂客户端能建群并收发群文字。建群和邀请两个选择器均未列出茶话间，混合群消息无法送入茶话间 |

茶话间也能从同网段的 UDP 9011 原生发现报文识别经典版内网通。原厂关闭飞鸽 / 飞秋互通后，茶话间仍可发现设备，首次发现时以 IP 显示。已取得姓名的联系人可以用两条通道中相同的设备标识关联。仅有原生发现时，聊天窗口说明对方的互通设置并隐藏输入框、文件和图片按钮。实测原厂 B 重新开启互通后，同一窗口自动恢复了这些入口，中英文文字收到了 B 的回执。手动录入的普通 IP Messenger 地址保留独立标识。从 0.72.1 起，兼容联系人与聊天记录保存在用户的聊天数据库中。

### 发送方能看到的反馈

- 私聊发送方请求确认时，接收方以 `RECVMSG(33)` 回原十进制包号。重复报文会重新确认，界面只显示一条。文件邀请的回执与通过 TCP 领取内容是两步。
- 原厂“拒绝”会发 `230`。实测的两个版本分别用十进制要约包号拼文件编号，以及以空字节分隔的十六进制包号和文件编号。茶话间发送原厂能识别的第一种形式。发送方主动取消单个要约使用命令 `232`。普通 IP Messenger 使用 `RELEASEFILES(97)`。同一要约内含不支持的附件类型时，整批拒收，避免显示部分成功。
- 内联图片、图形表情、文件夹和振屏的原厂提示都是普通私聊报文。茶话间按已识别的客户端和完整正文判断，保留原文，并发防自动应答循环的 `SENDMSG | AUTORETOPT (8224)`。原厂在同一聊天窗口显示反馈。相同报文重传会重发必要的机器回执，短时间内同类提示只发送一次文字反馈。
- 该版也识别原厂资源中飞鸽、飞秋两套完整提示，涵盖建群、远程协助、查看文件共享、密聊和截图。只有实际收到这些兼容提示时才回应。例如收到建群提示后，原厂发送方会收到“对方当前无法加入这个内网通群。请在单聊中发送消息或文件。”两台程序实际联机时，原厂 A 在与茶话间的私聊窗口点“创建群”，发出带回执请求的提示。抓包中茶话间先以 33 确认该包，再以 8224 返回上述说明，A 的同一窗口显示了这条回复。原厂的“查看文件共享”和“密聊”按钮也分别显示了对应的回复。截图和远程协助模板已通过协议用例验证。
- 协议用例还覆盖加锁消息的丢弃通知、加密内容不可读时的提示、重复包、自动回复和广播。对没有到达本机的原生群消息，茶话间没有可应答的报文。已知版本中，一些首次普通回复带有原厂追加的推广后缀。

### 用全新身份模拟原生客户端

两台原厂 3.4.3055 在各自的 UDP 9011 发现报文和 UDP 2425 上线报文中使用了相同的 32 位十六进制设备标识。实验为每个测试节点生成新标识，在同一个 IP 上同时运行原生发现、ENet 和飞鸽通道。两个节点都收到原厂的发现应答，建立 ENet 连接，并收到应用报文 `1000`。飞鸽通道使用普通版本串 `1` 的节点同时收到了两台原厂的上线应答和私聊回执。使用 `1@shiyeline` 的节点在同样的测试中两项均未收到。测试安装包继续使用普通飞鸽通道发送私聊。

先启动原厂 A 和模拟节点，A 的建群候选列表为空。再启动原厂 B，候选列表出现 B。开关原厂的“开启飞鸽飞秋分组”后，两个模拟节点仍未进入候选列表。此前两台原厂已实际建群并双向收发群文字，群内“邀请更多人加入群”也未列出模拟节点。

以 B 首次原生发现为零点，抓包中 B 在 0.36 秒发出类型 `4`，A 在 0.65 秒发出 `1000`，B 在 13.32 秒发出自己的 `1000`。这次两份均为 1481 字节，上轮为 1480 字节。随后双方在 14.17 和 15.31 秒互发 `1018`（105 字节），两边也出现了 `1016`（34 字节）。A 的联系人界面首次采样到 B 在 17.79 秒。模拟节点收到了 `1000`，尚未实现以自己的身份生成对向报文或完成这组交换，各类型的字段及建群资格条件仍待验证。

原厂 B 仅把姓名从 `NWT-B` 改成 `NWT-Q`，再改回原名。两次保存后，B 都在一秒内向 A 发送了 470 字节的 `1003` 报文，A 的群成员列表跟随更新。两份报文中都找不到明文昵称。这是独立于首次上线的资料更新对照。

在 Linux 上可用独立探针复测。它每次生成新身份，向指定的一个 IPv4 地址发起发现。安装 `libenet-dev` 的开发机可从仓库根目录编译。下面两个地址应换成本机和现场内网通的地址。测试包和探针都使用 UDP 9011，在另一台测试机运行探针，或先退出茶话间测试版。

```sh
cc -std=c11 -O2 scripts/nwt-native-probe.c -o /tmp/nwt-native-probe -lenet
/tmp/nwt-native-probe 192.0.2.30 192.0.2.11 90 ipmsg
```

末尾的 `ipmsg` 在同一 IP 和标识上加开普通飞鸽上线，`shiyeline` 可用于对照原厂版本串，省略参数只测原生连接。退出码 `0` 表示本次收到发现应答、建立了 ENet 连接并收到类型 `1000` 的应用报文。`2` 表示观察时间内未集齐这三个结果，`1` 表示参数或运行错误。是否能邀请，请在探针运行时打开原厂的建群或邀请窗口查看。[探针源码](../scripts/nwt-native-probe.c) · [ENet 1.3.18](https://github.com/lsalzman/enet/tree/v1.3.18)

### 在 UOS / Debian x64 上复测

1. 安装 `Teahouse-0.67.0-nwt.3-linux-amd64.deb`，从应用菜单启动“茶话间内网通测试版”。它使用独立目录 `~/.config/Teahouse-NWT-Test`。内网通电脑开启飞鸽 / 飞秋互通，两台电脑接入同一网段。
2. 空地址簿直接打开茶话间通讯录，点带“内网通”标识的姓名。在原厂飞鸽 / 飞秋联系人分组中找到茶话间。若网络屏蔽广播，可在“通讯录 → 内网通联系人”添加具体 IPv4 地址。
3. 双向发送 `你好，UOS-1！Hello :-) ^_^`，另测 `🙂👍`。两端各发送一份文件和一张 PNG，分别接收、打开并比较 SHA-256。Linux 使用 `sha256sum 文件名`，Windows 使用 `Get-FileHash -Algorithm SHA256 文件名`。发出的文件保留十分钟供对方开始领取。
4. 在原厂另发一份文件，茶话间点“拒收本次附件”，检查原厂是否提供“再次发送”。再用原厂的图片、表情、振屏三个按钮，检查原厂看到的反馈与茶话间的实际显示。群聊用原厂的建群及邀请两个窗口检查成员候选。另在原厂关闭与飞鸽 / 飞秋互通，刷新或等待在线状态更新，查看茶话间联系人和聊天窗口。重新开启后在同一窗口发一条消息，确认原厂回执。
5. 反馈请附双方版本、点击的按钮、发送方向和对方看到的实际结果。网段发现涉及 UDP 2425 和 UDP 9011，附件领取涉及 TCP 2425。独立模拟工具另使用 UDP 9012。抓包关注两个测试端点及相应的网卡广播地址。

[官方下载](https://www.51nwt.com/down.htm) · [原厂飞鸽互通说明](https://www.51nwt.com/help/g2.htm) · [原厂群组说明](https://www.51nwt.com/help/g4.htm) · [IP Messenger 协议](https://github.com/shirouzu/ipmsg/blob/master/prot-eng.txt)

## 2026 年 7 月的调研与设计

| | |
|---|---|
| 状态 | **暂缓实现（决议 #199）**。设计与第二轮复测结论保留；`SENDMSG` 等链路在当前 VM 不复现；**代码零落地，不排近期**，调研周期长后再由用户启动 |
| 日期 | 2026-07-08（设计）；2026-07-09（#199 暂缓） |
| 关系 | 上游：[requirements.md](requirements.md) 决议 #194 / #195 / #196 / #199；不替代 [protocol.md](protocol.md) 的茶话间自有协议，只定义独立兼容适配器 |

## 1. 背景与目标

部分办公内网已经长期部署内网通，用户希望茶话间可以在迁移期识别这些节点，并能与其进行基础通信。内网通本体可能继续运行在 Windows 终端上，茶话间需要在不破坏现有纯内网、无服务器、基于 IP 的架构前提下，提供一个可开关的兼容入口。

本功能目标是新增“内网通兼容模式”：

1. 用户可以在设置中单独维护内网通兼容 IP 段或单个 IP。
2. 茶话间可以扫描这些地址，发现开启飞鸽 / 飞秋互通能力的内网通节点。
3. 茶话间可以向已发现的内网通节点发送普通文本，并根据 IPMSG 回执显示送达结果。
4. 茶话间可以接收来自内网通 / 飞鸽兼容节点的普通文本，并展示为独立兼容会话。
5. 茶话间 UI 对内网通用户显示明确的兼容标志，并按能力矩阵隐藏 PK、窗口震动、群聊、直接文件等不兼容能力。
6. 对图片、文件、震动等功能先做协议映射与探测结论归档；达到闭环验证后再进入可用范围。

该模式服务迁移与混用，不能把内网通节点伪装成完整茶话间节点。兼容节点没有茶话间的 nodeId、profileRev、caps、群聊、离线补发、自更新、媒体撤回、PK 和私有文件通道能力；附件与图片只在 IPMSG 兼容层单独评估。

## 2. 调研结论

### 2.1 测试环境

在 Parallels Windows VM 中测试内网通 `3.4.3055`：

- 进程为 `ShiYeLine.exe`，路径 `C:\Program Files (x86)\Nwt\ShiYeLine.exe`。
- VM 地址为 `10.211.55.3/24`，宿主机地址为 `10.211.55.2`。
- 实测进程监听：

| 端口 | 传输 | 标准探测结果 | 设计判断 |
|---:|---|---|---|
| 2425 | UDP | 源端口同为 2425 时响应 `ANSENTRY`；随机源端口无响应 | IPMSG / 飞鸽兼容主通道 |
| 2425 | TCP | 可连接 | IPMSG 文件拉取通道候选 |
| 9011 | UDP | 标准 `BR_ENTRY` 无响应 | 内网通私有通道，首版只做观测 |
| 9011 | TCP | 连接超时 | 不纳入兼容实现 |
| 9012 | UDP | 标准 `BR_ENTRY` 无响应 | 私有通道，首版只做观测 |
| 9012 | TCP | 可连接 | 私有通道候选，不默认接入 |
| 9013 | TCP | 可连接 | 私有通道候选，不默认接入 |
| 9014 | TCP | 可连接 | 私有通道候选，不默认接入 |

### 2.2 IPMSG 标准协议摘取

参考 `references/ipmsg/prot-eng.txt`、`references/ipmsg/protocol.txt` 与 `references/ipmsg/src/ipmsg.h`：

- 默认 UDP / TCP 端口均为 `2425`。
- UDP 报文基础格式为 `version:packetNo:user:host:command:message\0`。
- `SENDMSG | SENDCHECKOPT` 需要接收方返回 `RECVMSG`，正文为原始 `packetNo`。
- 文件 / 文件夹 / 剪贴板图片均通过 `FILEATTACHOPT` 表达，附件列表拼在消息正文后的 `\0` 扩展区。
- 附件列表格式为 `fileId:fileName:size:mtime:fileAttr[:extAttr=value[,value...]]:\a...`，其中 size / mtime / attr 为十六进制；文件名里的 `:` 需要转义为 `::`。
- 接收方通过 TCP 连接到发送方 `2425` 端口，并发送 `GETFILEDATA` 或 `GETDIRFILES` 拉取内容。
- 剪贴板图片使用 `IPMSG_FILE_CLIPBOARD` 文件属性，常见扩展属性为 `IPMSG_FILE_CLIPBOARDPOS=pos`，本质仍是附件。
- `GETINFO` / `GETABSENCEINFO` / `BR_ABSENCE` 属信息与离开状态扩展，不影响基础互通。
- IPMSG 没有标准“窗口震动 / nudge”命令；茶话间自己的 `msg.kind="nudge"` 不能直接投给内网通。

参考 `references/iptux/protocol`：

- iptux 有 `IPTUX_SENDMSG`、`IPTUX_SENDICON`、`IPTUX_SENDSIGN`、`IPTUX_ASKSHARED` 等自定义扩展。
- 这些扩展可作为后续对比样本，当前未证明内网通使用同一套扩展，首版不得依赖。

### 2.3 内网通实测事实

调研分两轮进行，第二轮复测发现 `SENDMSG` 链路与第一轮存在重大出入，下方按轮次留痕，**以第二轮结论为准**。

#### 第一轮（2026-07-08 早段，Mac 侧 Python + Parallels PowerShell + Computer Use）

- 从本机绑定源端口 `2425/UDP` 向 `10.211.55.3:2425` 发送 `BR_ENTRY`，内网通返回 `ANSENTRY(3)`。
- 同一次发现有机会收到重复 `ANSENTRY`，compat service 必须按 `ip + port + user + packetNo` 或短时间窗口去重。
- 回包头部形如 `1@shiyeline:<packetNo>:SYSTEM:P9FD:3:P9FD\0内网通联系人\0<corpId>\0`。
- 回包扩展字段包含 GBK 编码的分组名 `内网通联系人` 与类似企业 / 组织标识的 32 位十六进制字符串。
- 即使茶话间探测包声明 `CAPUTF8OPT`、`CLIPBOARDOPT`、`FILEATTACHOPT`，内网通 `ANSENTRY` 仍只返回基础命令 `3`，没有能力位。实现不能依赖内网通的 `ANSENTRY` 选项位判断图片 / 文件能力。
- 向 `2425/UDP` 发送带 `SENDCHECK` 的 `SENDMSG`，内网通返回 `RECVMSG(33)`，载荷为原始包号，可作为文本送达确认。**（此条在第二轮复测中未能复现，见下方）**
- 发送 `GETINFO(0x40)` 与 `GETABSENCEINFO(0x50)` 没有收到应答。
- 发送标准 IPMSG 文件 offer（`SENDMSG | SENDCHECKOPT | FILEATTACHOPT`）后，内网通返回 `RECVMSG`，UI 的“文件传输”页出现 `test.txt(5字节)`，并显示“接收 / 另存为 / 拒绝”。**（此条在第二轮复测中未能复现，见下方）**
- 发送标准 IPMSG 剪贴板图片 offer（`FILEATTACHOPT | CLIPBOARDOPT`，附件 attr 为 `IPMSG_FILE_CLIPBOARD`）后，内网通返回 `RECVMSG`，UI 更像把它展示成文件传输项 `ipmsgclip.png`，未确认其按聊天内联图片渲染。**（此条在第二轮复测中未能复现，见下方）**
- 试图通过 Computer Use 点击“接收 / 全部接收”时，宿主机 TCP 2425 监听未捕获到 `GETFILEDATA`。当前只能确认内网通 ACK 并展示 offer，尚未确认其会从茶话间拉取标准 IPMSG 文件数据。
- 重启内网通后，宿主机未捕获到可用启动广播；可能与 Parallels NAT / 隔离有关，也可能是内网通默认不向宿主网段广播。首版扫描仍采用用户配置 IP / CIDR 后主动单播。
- 静态字符串观察显示 `Remote.dll` 含大量 VNC / RFB / FileTransfer 相关符号，说明远程协助和部分文件能力可能走内网通私有 TCP 通道。该线索只用于风险判断，首版不接入私有远控协议。

#### 第二轮（2026-07-08 复测，同一 VM `10.211.55.3`、同一内网通 `3.4.3055`，进程 `ShiYeLine.exe` 2021-11-09 构建）

复测动机：准备推进文本收发闭环时，发现 `SENDMSG` 链路不再回执。重新验证后得到以下**与第一轮矛盾**的事实，以下结论以本轮为准：

- `BR_ENTRY`（纯命令 `0x1`，不带任何选项位）仍稳定返回 `ANSENTRY(3)`，回包格式与第一轮一致：`1@shiyeline:<packetNo>:SYSTEM:P9FD:3:P9FD\0<GBK 分组>\0<corpId>\0`。本轮连续 8 次探测每次都拿到 `ANSENTRY`，**未观察到重复 `ANSENTRY`**（第一轮记录的重复应答在当前 VM 环境下不复现，去重逻辑仍保留为防御性设计）。
- **`BR_ENTRY` 一旦携带任何选项位（`SENDCHECKOPT`、`CAPUTF8OPT`、`FILEATTACHOPT`、`CLIPBOARDOPT` 等任意组合），内网通不再回 `ANSENTRY`**。只对纯 `0x1` 响应。实现时出站 `BR_ENTRY` 不得声明能力位。
- **`SENDMSG`（`0x20`）无论是否带 `SENDCHECKOPT`、是否带 `UTF8OPT`/`CAPUTF8OPT`、正文用 ASCII/UTF-8/GBK、正文是否为空、是否在 `BR_ENTRY`/`ANSENTRY` 后立即发送、是否先回 `RECVMSG` 或 `ANSENTRY`、是否模拟内网通自身的 `1@shiyeline:SYSTEM:P9FD` 头部格式——内网通一律不返回 `RECVMSG`，也完全不回任何 UDP 应答**。
- 开 TCP `2425` 监听后发标准 IPMSG 文件 offer（`SENDMSG | SENDCHECKOPT | FILEATTACHOPT`，附件 `nwt-test.txt:4B`），**既没有收到 `RECVMSG`，也没有等来 `GETFILEDATA` 连接**。第一轮记录的“内网通 ACK 并在文件传输页展示 offer”在当前环境不复现。
- 通过 `prlctl exec` 调用 VM 内 PowerShell `EnumWindows`：内网通进程（PID 11900）内部**为 `pantry-probe` 节点创建了一个隐藏窗口**（标题 `pantry-probe`，`Visible=False`），证明内网通确实解析了 `BR_ENTRY` 并在进程内登记了节点。但该窗口始终隐藏，**主界面联系人列表仍只有 `P9FD` 自己**，没有把 `pantry-probe` 加入可见联系人。
- 截图内网通主窗口（通过 `prlctl capture` + `ShowWindow(SW_RESTORE)` 激活）后发送中文 `SENDMSG`：主窗口未弹出消息、未出现新联系人、托盘未闪烁、无任何通知。**消息没有到达可见 UI**。
- 内网通 CEF 调试日志（`%LocalAppData%\Temp\ShiYeLine\debug.log`）只有 DNS 读取失败和 SSL 握手失败（内网通嵌入的 CEF 试图连外网被内网环境拒绝），**没有 IPMSG 协议层处理记录**，无法从日志侧确认内网通对 `SENDMSG` 的内部处理路径。
- 内网通可执行文件 `ShiYeLine.exe` 的 `VersionInfo` 字段全空（`ProductVersion`、`FileVersion` 均为空），无法通过文件属性确认精确版本；构建时间戳为 2021-11-09，与第一轮记录的 `3.4.3055` 是否同一版本无法从文件本身证实。

#### 第二轮差异初步判断

第一轮与第二轮矛盾的可能原因（尚未证实，实现前需进一步排查）：

1. **联系人准入策略**：内网通可能只对"同企业/同组织"节点处理 `SENDMSG`，外来 IPMSG 节点即使被 `BR_ENTRY` 登记也不进联系人列表、消息被静默丢弃。第一轮记录的“收到 `RECVMSG` + UI 展示”可能发生在内网通已手动将茶话间节点加入通讯录之后，或当时 VM 处于不同配置状态。
2. **版本/配置漂移**：VM 可能被重置或内网通配置变更（如“拒绝陌生人消息”开关），导致当前行为收紧。
3. **Computer Use 副作用**：第一轮通过 Computer Use 操作过内网通 UI，可能在 UI 侧触发了“接受陌生节点”流程，使后续 `SENDMSG` 被处理；纯脚本路径无法复现。

#### 结论（以第二轮为准）

- **`BR_ENTRY` / `ANSENTRY` 发现链路稳定可用**，兼容适配器可基于此实现节点扫描与可见性。
- **`SENDMSG` 文本收发链路当前不通**：内网通不回 `RECVMSG`，消息也不进入可见 UI。兼容适配器实现 `SENDMSG` 后**不能假设送达**，必须保留超时失败态和重发机制，并在 VM 手测中先打通“内网通将茶话间节点加入联系人”这一前置条件。
- **文件 offer / 剪贴板图片 offer / TCP `GETFILEDATA` 拉取链路当前不通**：第一轮的 ACK 与 UI 展示在当前环境不复现。实验阶段实现前必须先在 VM 中复现第一轮条件，否则不应向 UI 开放任何文件 / 图片入口。
- **首版实现必须先解决"入联系人"问题**：在 VM 中找到让内网通把茶话间节点加入可见联系人的可靠路径（可能是手动添加、特定协议交换、或内网通服务端配置），否则 `SENDMSG` 链路无法闭环。这是实现阶段 A 的阻塞项，需在 VM 手测中先打通。
- **稳定首版的可用能力降级为：仅发现（`BR_ENTRY`/`ANSENTRY`）+ 兼容联系人展示**。文本收发、文件 offer、图片 offer、TCP 拉取全部降级为"已映射但未闭环"，直到 VM 复测打通。
- 窗口震动、PK、群聊、公告、共享文件柜、远程协助和内网通私有 `901x` 通道维持隐藏或后续专项。

## 3. 设计原则

1. **独立适配**：兼容模式使用独立 UDP socket、独立 parser、独立 service，不复用茶话间 JSON codec。
2. **协议隔离**：茶话间自有协议仍是 UTF-8 JSON，现有 `UdpChannel` / `Discovery` / `Messenger` 不接受 GBK 或 IPMSG 文本报文。
3. **显式开启**：兼容模式默认关闭；用户打开后才绑定 `2425/UDP` 并扫描兼容网段。
4. **单独网段**：内网通兼容网段独立保存，不能混入现有茶话间 `scanRanges`，也不参与 `scan-ranges` 低频同步。
5. **能力分级**：每个兼容联系人都有 `CompatCapabilities`，UI 只展示已确认可用的动作；未确认能力默认隐藏。
6. **证据驱动**：文档和代码区分“标准协议支持”“内网通 ACK / UI 已观察”“端到端闭环已确认”三个状态。
7. **纯内网**：所有探测和通信只发生在用户配置的内网 IP / CIDR 范围内；不新增外网请求。
8. **日志脱敏**：兼容消息正文、附件文件名细节和文件内容不写日志；日志只记录 IP、端口、命令号、长度、兼容 peerId、附件数量等元数据。
9. **端口友好**：`2425/UDP` 被占时，不影响茶话间主协议；UI 明确显示兼容模式不可用。

## 4. 功能范围

### 4.1 稳定首版必须实现

> **第二轮复测后范围调整**：文本收发链路在当前 VM 环境不复现，降级到 §4.2。稳定首版只保留发现与联系人展示。

- 设置页新增“内网通兼容”开关，默认关闭。
- 设置页新增兼容端口，默认 `2425`，修改后重启生效。
- 设置页新增兼容 IP 段列表，支持单 IP 与 CIDR。
- 用户可手动扫描某个兼容 IP 段，也可全量刷新兼容节点。
- 扫描时对每个目标单播纯 `BR_ENTRY`（命令位 `0x1`，**不携带任何选项位**），本机源端口绑定 `2425/UDP`。
- 收到 `ANSENTRY` 后生成兼容联系人，显示在线状态、IP、端口、名称、分组和兼容标志。
- 对重复 `ANSENTRY` 做短期去重，避免联系人或系统提示重复闪动（防御性设计，第二轮未复现重复但保留）。
- 兼容联系人与茶话间联系人分组隔离展示，放在“内网通兼容”节点下。
- 兼容会话头部、联系人列表、搜索结果和资料页都显示“内网通”或“兼容”标志。
- 兼容会话隐藏 PK、窗口震动、截图、图片、文件、文件夹、表情包、直接发送、撤回媒体、群成员等茶话间专属动作。
- 兼容会话输入区默认显示“文本收发尚未打通”提示，不开放发送按钮，直到 VM 手测确认 `SENDMSG` 链路闭环。
- 停止兼容模式或应用退出时，对已发现兼容节点发送 `BR_EXIT`。

### 4.2 已映射但暂不默认开放

> **第二轮复测后范围扩大**：文本收发、文件 offer、剪贴板图片 offer 从“稳定首版”或“ACK 已观察”降级到此处，全部标注为“已映射未闭环”。

- **普通文本收发（`SENDMSG | SENDCHECKOPT` / `RECVMSG`）**：第一轮记录收到 `RECVMSG`，第二轮不复现。实现时按标准 IPMSG 编解码，但 UI 必须保留超时失败态，且在 VM 手测打通“内网通将茶话间节点加入联系人”前置条件前，不向用户承诺送达。
- **标准 IPMSG 文件 offer（`FILEATTACHOPT`）**：第一轮记录 ACK + UI 展示，第二轮不复现。parser 仍实现，发送入口默认隐藏。
- **标准 IPMSG 剪贴板图片 offer（`CLIPBOARDOPT` + `FILE_CLIPBOARD`）**：第一轮记录 ACK，第二轮不复现。parser 仍实现，默认按兼容文件处理。
- **标准 IPMSG 文件接收**：如果内网通主动发来 `FILEATTACHOPT`，茶话间可以先解析 offer 并展示只读记录；实际接收需要实现 TCP `GETFILEDATA` 客户端并完成 VM 闭环。
- 目录 / 文件夹：标准 IPMSG 使用 `GETDIRFILES`，内网通行为未验证；首版不开放。
- `GETINFO` / `GETABSENCEINFO` / `BR_ABSENCE`：两轮均无应答；首版不展示离开状态。

### 4.3 明确不做

- 不实现内网通 `9011/UDP`、`9012/TCP`、`9013/TCP`、`9014/TCP` 等私有协议。
- 不实现兼容群聊、讨论组、公告、全员广播。
- 不实现兼容离线补发；兼容节点离线时发送直接失败。
- 不把兼容节点参与茶话间 gossip、scan-ranges、P2P 自更新或群成员选择。
- 不向兼容节点暴露茶话间 profile、nodeId、历史联系人或群组元数据。
- 不把兼容节点写入现有 `peers` 表，避免破坏 nodeId 身份模型。
- 不把茶话间 PK、窗口震动、媒体撤回、表格图片文字切换等主协议能力翻译成内网通消息。
- 不自动接收任何兼容文件或图片，后续实验阶段也必须用户显式接收。

## 5. IPMSG 兼容协议子集

### 5.1 报文格式

IPMSG 文本报文使用空字符结尾：

```text
version:packetNo:user:host:command:message\0
```

内网通实测回包使用变体前缀：

```text
1@shiyeline:19538:SYSTEM:P9FD:3:P9FD\0内网通联系人\0<corpId>\0
```

parser 必须支持：

- `version` 为 `1` 或形如 `1@shiyeline` 的版本标识。
- `packetNo` 为十进制正整数，按字符串保存，避免整数溢出。
- `user`、`host`、`message` 按兼容编码解码。
- 第一个 `\0` 后的内容按扩展字段处理。
- 入站未知 command mode 忽略并记录安全摘要。

### 5.2 命令与选项

| 命令 / 选项 | 数值 | 状态 | 用途 |
|---|---:|---|---|
| `IPMSG_BR_ENTRY` | `0x00000001` | 稳定首版 | 上线 / 探测 |
| `IPMSG_BR_EXIT` | `0x00000002` | 稳定首版 | 退出兼容可见性 |
| `IPMSG_ANSENTRY` | `0x00000003` | 稳定首版 | 发现应答 |
| `IPMSG_BR_ABSENCE` | `0x00000004` | 暂不实现 | 离开状态广播 |
| `IPMSG_SENDMSG` | `0x00000020` | 稳定首版 | 普通文本；可携带附件 offer |
| `IPMSG_RECVMSG` | `0x00000021` | 稳定首版 | `SENDCHECKOPT` 回执 |
| `IPMSG_GETINFO` | `0x00000040` | 已探测无应答 | 信息查询 |
| `IPMSG_SENDINFO` | `0x00000041` | 暂不实现 | 信息查询应答 |
| `IPMSG_GETABSENCEINFO` | `0x00000050` | 已探测无应答 | 离开状态查询 |
| `IPMSG_SENDABSENCEINFO` | `0x00000051` | 暂不实现 | 离开状态查询应答 |
| `IPMSG_GETFILEDATA` | `0x00000060` | 实验阶段 | TCP 拉取单文件 |
| `IPMSG_RELEASEFILES` | `0x00000061` | 实验阶段 | 释放附件资源 |
| `IPMSG_GETDIRFILES` | `0x00000062` | 后续评估 | TCP 拉取目录 |
| `IPMSG_SENDCHECKOPT` | `0x00000100` | 稳定首版 | 要求 `RECVMSG` |
| `IPMSG_FILEATTACHOPT` | `0x00200000` | 解析必备；发送实验 | 消息携带附件列表 |
| `IPMSG_UTF8OPT` | `0x00800000` | 稳定首版 | 当前报文为 UTF-8 |
| `IPMSG_CAPUTF8OPT` | `0x01000000` | 稳定首版 | 声明支持 UTF-8 |
| `IPMSG_CLIPBOARDOPT` | `0x08000000` | 解析必备；发送实验 | 支持剪贴板图片 |

常量建议集中在 `src/main/net/compat/ipmsg.ts`：

```ts
export const IPMSG_BR_ENTRY = 0x00000001
export const IPMSG_BR_EXIT = 0x00000002
export const IPMSG_ANSENTRY = 0x00000003
export const IPMSG_SENDMSG = 0x00000020
export const IPMSG_RECVMSG = 0x00000021
export const IPMSG_GETFILEDATA = 0x00000060
export const IPMSG_RELEASEFILES = 0x00000061
export const IPMSG_GETDIRFILES = 0x00000062

export const IPMSG_SENDCHECKOPT = 0x00000100
export const IPMSG_FILEATTACHOPT = 0x00200000
export const IPMSG_UTF8OPT = 0x00800000
export const IPMSG_CAPUTF8OPT = 0x01000000
export const IPMSG_CLIPBOARDOPT = 0x08000000

export const IPMSG_FILE_REGULAR = 0x00000001
export const IPMSG_FILE_DIR = 0x00000002
export const IPMSG_FILE_RETPARENT = 0x00000003
export const IPMSG_FILE_CLIPBOARD = 0x00000020
export const IPMSG_FILE_CLIPBOARDPOS = 0x00000008
```

### 5.3 附件格式

带附件的 UDP `SENDMSG` 结构：

```text
1:<packetNo>:<user>:<host>:<SENDMSG|options>:<message>\0
<fileId>:<fileName>:<sizeHex>:<mtimeHex>:<attrHex>[:<extAttr>=<value>[,<value>...]]:\a
```

解析规则：

- `message` 是用户可见文本，附件列表在第一个 `\0` 后。
- 多个附件用 `\a` 分隔。
- `sizeHex`、`mtimeHex`、`attrHex` 均按十六进制解析，保留原始字符串用于调试摘要。
- 文件名中的 `::` 解码为 `:`；路径分隔符必须清洗，不能直接落盘。
- `attrHex & IPMSG_FILE_CLIPBOARD` 时，附件类型投影为 `clipboard-image`。
- `attrHex & IPMSG_FILE_DIR` 时，附件类型投影为 `directory`，首版只显示不可接收。
- 未识别扩展属性保留到 `extAttrs`，但不写日志明文。

TCP 文件拉取候选格式：

```text
1:<packetNo>:<user>:<host>:<IPMSG_GETFILEDATA>:<offerPacketNo>:<fileId>:<offsetHex>\0
```

目录拉取候选格式：

```text
1:<packetNo>:<user>:<host>:<IPMSG_GETDIRFILES>:<offerPacketNo>:<fileId>\0
```

该部分需要 VM 闭环后进入实现；当前先完成 parser、fixture 与 UI 降级。

### 5.4 能力矩阵

| 功能 | 协议依据 | 内网通观察（第二轮复测后） | 茶话间处理 |
|---|---|---|---|
| 发现 | `BR_ENTRY` / `ANSENTRY` | 纯 `0x1` 稳定响应；带任何选项位不响应；本轮未见重复应答 | 稳定首版实现，出站 `BR_ENTRY` 不声明能力位，保留去重防御 |
| 下线 | `BR_EXIT` | 未专项验证 | 退出时发送，收到时标离线 |
| 文本发送 | `SENDMSG \| SENDCHECKOPT` | **第二轮不复现 `RECVMSG`**，消息不进 UI；第一轮记录待条件复现 | 降级为"已映射未闭环"；实现后必须保留超时失败态，VM 手测先打通入联系人 |
| 文本接收 | `SENDMSG` | 未验证（需 VM 侧主动发） | 降级为"已映射未闭环"；实现并回 `RECVMSG`，但送达不保证 |
| UTF-8 能力 | `UTF8OPT` / `CAPUTF8OPT` | `ANSENTRY` 不声明能力；`BR_ENTRY` 带这些位反而不回 | 出站 `BR_ENTRY` 不带能力位；`SENDMSG` 出站可先 UTF-8，失败降 GBK |
| 文件 offer | `FILEATTACHOPT` | **第二轮不复现 ACK 与 UI 展示** | 降级为"已映射未闭环"；parser 仍实现，发送入口默认隐藏 |
| 文件拉取 | TCP `GETFILEDATA` | TCP 2425 可连；第二轮未抓到拉取 | 实验阶段，VM 闭环后开放 |
| 文件夹 | TCP `GETDIRFILES` | 无证据 | 隐藏 |
| 剪贴板图片 | `FILE_CLIPBOARD` / `CLIPBOARDOPT` | **第二轮不复现 ACK 与 UI 展示** | 降级为"已映射未闭环"；parser 仍实现，默认按兼容文件处理 |
| 内联图片 | 标准上由剪贴板图片实现 | 未确认 | 不承诺内联效果 |
| 离开信息 | `GETABSENCEINFO` / `BR_ABSENCE` | 查询无响应 | 隐藏 |
| 信息查询 | `GETINFO` / `SENDINFO` | 查询无响应 | 隐藏 |
| 窗口震动 | 无标准 IPMSG 命令 | 未捕获私有命令 | 兼容会话隐藏 |
| PK | 茶话间自有协议 | 无互通基础 | 兼容会话隐藏 |
| 群聊 / 公告 | 内网通私有能力可能存在 | 未抓到协议 | 兼容会话隐藏 |
| 远程协助 | `Remote.dll` / 901x 线索 | 私有协议迹象 | 不接入 |
| 共享文件柜 | 可能为内网通私有协议 | 无协议证据 | 不接入 |

## 6. 编码策略

茶话间自有协议仍坚持 UTF-8 JSON。兼容适配器内部单独处理 GBK：

- 出站 nickname / group / message 默认优先 UTF-8 + `UTF8OPT/CAPUTF8OPT`，目标曾表现异常时降级 GBK。
- 对未声明 UTF-8 能力或回包出现 GBK 字段的节点，保存 `encoding: 'gbk' | 'utf8' | 'unknown'`。
- 入站字段按命令位和实测启发式解码。
- 内网通回包中的分组字段已实测为 GBK，例如 `c4 da cd f8 cd a8 c1 aa cf b5 c8 cb` 解码为 `内网通联系人`。

实现选择：

1. 推荐新增精确锁依赖 `iconv-lite`，先查 `engines`，确认 Node 16 可用且无 native 模块。
2. 若不新增依赖，则首版只能完整支持 UTF-8 与 ASCII，GBK 中文显示会降级，迁移价值会明显下降。

本设计推荐方案 1，因为 GBK 是内网通兼容的现实前提，`iconv-lite` 是纯 JS，符合 native 依赖纪律。

## 7. 模块与接口设计

### 7.1 新增目录

```text
src/main/net/compat/
  ipmsg-codec.ts          # IPMSG 编解码、GBK/UTF-8 解码、命令位解析
  ipmsg-attachment.ts     # FILEATTACHOPT 附件列表解析与安全清洗
  ipmsg-channel.ts        # 独立 UDP socket，绑定兼容端口，限速与单播发送
  ipmsg-file.ts           # 实验阶段 TCP GETFILEDATA / 文件 offer 管理
  nwt-capabilities.ts     # 兼容能力矩阵、UI 投影和动作门控
  nwt-discovery.ts        # 兼容节点扫描、在线状态、退出通知
  nwt-messenger.ts        # 兼容文本发送、SENDCHECK 等待表、入站文本回执
  nwt-types.ts            # NwtPeer、NwtMessage、配置类型
```

这些模块保持零 Electron 依赖，可用 vitest 直接实例化。

### 7.2 协议类型

```ts
export interface IpmsgPacket {
  versionTag: string
  packetNo: string
  userName: string
  hostName: string
  command: number
  commandMode: number
  options: number
  message: string
  extensions: string[]
  attachments: IpmsgAttachment[]
  encoding: 'utf8' | 'gbk' | 'unknown'
  remote: { ip: string; port: number }
  rawLength: number
}

export interface IpmsgAttachment {
  fileId: string
  name: string
  size: number
  mtime: number | null
  attr: number
  kind: 'file' | 'directory' | 'clipboard-image' | 'ret-parent' | 'unknown'
  extAttrs: Record<string, string[]>
  raw: string
}

export interface CompatCapabilities {
  canText: boolean
  canFileOffer: 'unsupported' | 'observed' | 'verified'
  canFilePull: 'unsupported' | 'observed' | 'verified'
  canInlineImage: 'unsupported' | 'observed' | 'verified'
  canClipboardImage: 'unsupported' | 'observed' | 'verified'
  canNudge: false
  canPk: false
  canGroup: false
  canRecall: false
  canOfflineQueue: false
}
```

### 7.3 Service 层

新增 `src/main/services/nwt-compat.ts`，负责：

- 按设置启动 / 停止兼容适配器。
- 管理内存态兼容节点表。
- 将兼容节点投影为 renderer 可展示的联系人。
- 将兼容消息写入本地消息存储或独立兼容存储。
- 维护 `CompatCapabilities`，给 UI 和发送接口提供统一门控。
- 对 renderer 暴露发送、扫描、列表查询能力。
- 后续实验阶段管理文件 offer 生命周期和 TCP 拉取 / 被拉取状态。

`index.ts` 只负责装配与 IPC 转发，业务逻辑留在 service。

### 7.4 IPC / 信息接口

后续实现时在 `shared/ipc.ts` 固化以下通道。所有入参需要手写白名单校验；`ipc/` 层只校验和转发。

```ts
export interface NwtStateView {
  enabled: boolean
  available: boolean
  port: number
  status: 'disabled' | 'listening' | 'port-in-use' | 'scanning' | 'error'
  lastError?: string
}

export interface NwtPeerView {
  kind: 'nwt'
  id: string
  name: string
  group: string
  userName: string
  hostName: string
  ip: string
  port: number
  online: boolean
  lastSeen: number
  protocol: 'ipmsg'
  encoding: 'utf8' | 'gbk' | 'unknown'
  capabilities: CompatCapabilities
}

export interface NwtFileOfferView {
  id: string
  peerId: string
  offerPacketNo: string
  messageText: string
  attachments: Array<{
    fileId: string
    name: string
    size: number
    kind: 'file' | 'directory' | 'clipboard-image' | 'unknown'
  }>
  status: 'offered' | 'unsupported' | 'ready-to-accept' | 'receiving' | 'done' | 'failed'
}
```

调用通道：

| IPC | 方向 | 稳定阶段 | 说明 |
|---|---|---|---|
| `nwt:state` | renderer → main | A | 读取兼容模式状态 |
| `nwt:configure` | renderer → main | B | 保存 enabled / port / ranges / manualPeers |
| `nwt:scan` | renderer → main | B | 扫描指定兼容 IP / CIDR |
| `nwt:list-peers` | renderer → main | B | 获取兼容联系人 |
| `nwt:send-text` | renderer → main | C | 发送普通文本并等待 `RECVMSG` |
| `nwt:list-file-offers` | renderer → main | 实验 | 查询兼容文件 offer |
| `nwt:accept-file-offer` | renderer → main | 实验 | 用户显式接收后发起 `GETFILEDATA` |
| `nwt:reject-file-offer` | renderer → main | 实验 | 拒绝并释放本地记录 |

事件通道：

| IPC | 方向 | 说明 |
|---|---|---|
| `nwt:state-updated` | main → renderer | 端口、扫描、错误状态变化 |
| `nwt:peers-updated` | main → renderer | 兼容联系人新增 / 在线状态变化 |
| `nwt:message` | main → renderer | 入站兼容文本 |
| `nwt:message-status` | main → renderer | 发送中 / 已送达 / 失败 |
| `nwt:file-offer` | main → renderer | 解析到兼容附件 offer |
| `nwt:file-transfer-updated` | main → renderer | 实验阶段附件接收进度 |

### 7.5 Renderer 投影

兼容会话 ID 建议为：

```text
compat:nwt:<ip>:<port>:<user>:<host>
```

联系人 ID 建议为：

```text
nwt:<ip>:<port>:<user>:<host>
```

renderer 不应把 `NwtPeerView` 转成 `PeerView`。会话 store 可以使用统一 `ConversationView`，但必须保留 `source: 'pantry' | 'nwt'` 和 `capabilities` 字段，用它驱动头部菜单、输入区工具条、右键菜单和粘贴行为。

## 8. 数据与配置

### 8.1 配置

`config.json` 新增：

```jsonc
{
  "nwtCompat": {
    "enabled": false,
    "port": 2425,
    "ranges": ["10.211.55.0/24"],
    "manualPeers": ["10.211.55.3"],
    "scanOnStartup": false,
    "experimentalFile": false
  }
}
```

约束：

- `ranges` 与 `manualPeers` 总量上限建议 100。
- CIDR 展开单段主机数上限建议 `/22`，同茶话间 scan-ranges。
- `scanOnStartup` 默认关闭，避免一开机就向大网段打兼容探测。
- `experimentalFile` 默认关闭；只有 VM 端到端闭环后才允许在设置页出现。
- 所有配置仅本机保存，不通过茶话间协议同步。

### 8.2 存储

首版可以先不新增 SQLite 表，兼容联系人仅内存在线，消息进入现有 `messages` 表时用独立 `conv_id` 前缀表达兼容会话。

如果需要兼容联系人持久保留，建议新增独立表，避免污染 `peers`：

```sql
compat_peers(
  id TEXT PRIMARY KEY,
  protocol TEXT NOT NULL,
  name TEXT NOT NULL,
  group_name TEXT NOT NULL,
  user_name TEXT NOT NULL,
  host_name TEXT NOT NULL,
  ip TEXT NOT NULL,
  port INTEGER NOT NULL,
  encoding TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
)
```

本轮推荐：新增 `compat_peers`，让用户重启后仍能看到最近发现过的内网通联系人，但在线状态只存内存。

实验文件 offer 若进入实现，新增 `compat_file_offers`，避免复用茶话间 `transfers` 语义：

```sql
compat_file_offers(
  id TEXT PRIMARY KEY,
  peer_id TEXT NOT NULL,
  offer_packet_no TEXT NOT NULL,
  message_text TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)
```

## 9. UI 设计

### 9.1 设置页

在“网络”分组顶部放置“客户端互通”小节：

- 标题：`客户端互通`
- 开关：`内网通兼容`，默认关闭；状态为 `已关闭 / 已开启 / 检测中…`
- 说明：`发现局域网内的内网通用户，与他们聊天或传文件。`
- 冲突、保存或启动失败：就地显示具体原因并保留 `重新检测`
- 支持原生协议时，在普通 `协议选项` 折叠区选择 `内网通原生协议` 或 `飞鸽/飞秋互通`；运行中提示更换协议会暂时断开兼容会话

文案要明确该功能只影响内网通 / 飞鸽兼容节点，不改变茶话间节点发现。首次向导只在最后一步询问一次；除此之外不在通用、聊天、会话或通讯录中放置另一个开关。

`experimentalFile` 在首版设置页不展示。完成文件 TCP 闭环后，可以在“高级”折叠区展示 `实验性兼容文件接收` 开关，并附短提示“只接收用户确认的兼容文件”。

### 9.2 联系人列表

通讯录按需显示“内网通联系人”地址簿入口（兼容运行、已经选中或已有兼容联系人时）：

```text
内网通联系人
  P9FD  [内网通]
```

该页顶部显示在线数量和一个安静的“网络设置”链接；关闭时只说明兼容已关闭。手动地址、刷新、群邀请等动作留在联系人页，但启用、停用和协议选择只能回到设置。
兼容联系人显示：

- 名称：优先 message 字段，其次 host，再其次 IP。
- 副文字：`内网通 · 10.211.55.3`。
- 视觉标志：名称右侧显示小型描边徽标 `内网通`；徽标用中性浅底 + 茶青描边，避免和在线点混淆。
- 在线状态：最近收到报文或扫描应答后在线；超过兼容离线窗口转离线。
- 离线态：条目灰显并显示 `离线` 副文字。

兼容联系人不展示茶话间资料页中的公司 / 部门 / 团队 / 头像编辑 / 备注同步能力。可以支持本地备注，备注只存在本机。

### 9.3 会话头部与资料框

兼容会话复用普通单聊消息列表，但头部能力降级：

- 标题旁显示 `内网通` 徽标。
- 副标题显示 `内网通兼容 · IP:端口 · 功能受限`。
- 右侧菜单只保留置顶、免打扰、清空本会话记录和查看兼容资料。
- 资料框展示昵称、登录用户、主机名、IP、端口、分组、编码来源、最近发现时间和兼容能力。
- 不展示组织资料、版本升级、窗口震动、PK、群聊、文件直发、自更新等入口。

### 9.4 输入区与动作隐藏

输入区由 `ConversationCapabilities` 驱动：

| 能力 | 茶话间单聊 | 内网通稳定首版 |
|---|---|---|
| 文本 | 显示 | 显示 |
| 历史搜索 | 显示 | 显示 |
| 表情 / 表情包 | 显示 | 隐藏 |
| PK | 显示 | 隐藏 |
| 窗口震动 | 显示 | 隐藏 |
| 截图 | 显示 | 隐藏 |
| 图片 | 显示 | 隐藏 |
| 文件 / 文件夹 | 显示 | 隐藏 |
| 文件直接发送 | 条件显示 | 隐藏 |
| 媒体撤回 | 条件显示 | 隐藏 |

兼容会话只显示文本输入框、历史搜索和发送按钮。空输入不可发送；粘贴图片 / 文件时只保留文本内容，若剪贴板没有文本则给轻量提示：

```text
内网通兼容会话暂不支持发送图片或文件
```

发送失败时气泡保留失败态，用户可修改后重发。对方离线或超时直接显示失败，不显示“上线后自动送达”。

### 9.5 兼容附件的后续 UI

实验阶段若开放文件 / 图片：

- 内网通附件统一渲染为“兼容文件”卡片，左侧使用普通文件图标，标题显示清洗后的文件名，副行显示 `来自内网通 · 大小`。
- `clipboard-image` 首版也作为兼容文件卡片显示；只有确认内网通与茶话间双方都能按图片语义闭环后，再考虑内联图片气泡。
- 操作只保留 `接收`、`另存为`、`拒绝`，不显示直接发送、撤回、转发、添加到表情、OCR、表格文字视图。
- 永不自动接收兼容附件。

## 10. 在线与可靠性

兼容节点没有茶话间心跳。首版采用轻量机制：

- 扫描或收到任何兼容报文时更新 `lastSeen` 并标在线。
- 每 60 秒对在线兼容节点单播一次 `BR_ENTRY` 探活。
- 连续 2 次探活无响应或 180 秒无任何报文，标离线。
- 文本发送只重试 UDP，不走茶话间 TCP 兜底。
- `SENDCHECK` 等待超时建议 3 秒，最多重发 2 次。
- 收到重复 `SENDMSG` 时按 `packetNo + ip + port + user + host` 做短期去重，但仍回 `RECVMSG`。

兼容消息不进入茶话间离线补发队列。原因是 IPMSG 兼容节点没有茶话间上线事件与持久身份，重启、IP 漂移、主机名变化都可能让补发投错对象。

## 11. 安全与边界

- 入站 UDP IPMSG 包最大长度建议 4096B，超过直接丢弃。
- 入站 TCP 文件控制包最大长度建议 4096B，文件流按用户确认的 offer 和大小上限接收。
- 每源 IP 做令牌桶限速，默认可复用 `UdpChannel` 的 30/s、burst 60 思路。
- 只接受 IPv4。
- 只对用户配置的兼容网段主动扫描；被动接收报文可以建临时联系人，但不自动扩展扫描范围。
- 兼容报文正文不写日志。
- 兼容附件文件名清洗后再展示 / 落盘，禁止路径穿越和绝对路径。
- 兼容附件不进入茶话间直接发送、自动接收、P2P 自更新或表情收藏流程。
- 兼容节点不能触发自更新、文件自动接收、群管理、窗口震动、PK 等现有能力。
- `BR_ENTRY` 不携带茶话间 nodeId；出站 user / host 使用本机系统用户名和主机名的安全截断版本，或设置页中用户昵称的兼容安全名。

## 12. 依赖策略

如采用 `iconv-lite`：

- 必须使用 `npm i -E iconv-lite@<version>` 精确锁版本。
- 新增前确认 `package.json engines` 或发布信息兼容 Node 16。
- 确认无 native 模块。
- 在最终提交中同步更新 `package.json` 版本号。

若后续发现不能新增依赖，需在设计中降级为 UTF-8 / ASCII 首版，并明确中文内网通名称显示不完整。该降级不建议作为正式方案。

## 13. 测试计划

### 13.1 单元测试

- `ipmsg-codec.test.ts`
  - 编码 `BR_ENTRY` / `BR_EXIT` / `SENDMSG` / `RECVMSG`
  - 解析普通 IPMSG 报文
  - 解析 `1@shiyeline` 变体
  - 解析 GBK 分组 `内网通联系人`
  - 解析重复 `ANSENTRY` fixture 并去重
  - 超长包、坏命令、缺字段拒绝
- `ipmsg-attachment.test.ts`
  - 解析普通文件附件
  - 解析 `IPMSG_FILE_CLIPBOARD` 图片附件
  - 解析多附件 `\a` 分隔
  - 文件名 `::` 转义与路径清洗
  - 非法 size / attr / extAttr 拒绝或降级
- `nwt-capabilities.test.ts`
  - 内网通联系人默认只开放文本与历史搜索
  - 文件 offer 只影响实验能力，不让工具条显示普通文件入口
  - PK / nudge / group / recall 恒为 false
- `nwt-messenger.test.ts`
  - `SENDCHECK` 收到 `RECVMSG` 标记成功
  - 超时重试后失败
  - 重复 `SENDMSG` 只入库一次但重复回执
- `nwt-discovery.test.ts`
  - 扫描 IP 列表并登记 `ANSENTRY`
  - 离线超时
  - `BR_EXIT` 标离线

### 13.2 回环集成测试

用两个本地 UDP socket 模拟：

- 兼容节点响应 `BR_ENTRY`。
- 茶话间兼容适配器发现节点。
- 茶话间向模拟节点发送文本并收到 `RECVMSG`。
- 模拟节点向茶话间发送文本并收到 `RECVMSG`。
- 模拟节点发送带 `FILEATTACHOPT` 的 offer，茶话间解析为兼容文件 offer，但 UI capabilities 不开放普通文件工具。

所有自动测试必须绑定 `127.0.0.1`，`broadcastTargets: []`，不得向真实局域网发包。

### 13.3 VM 手测

使用 Parallels Windows VM + 内网通：

1. 启动内网通，确认 `2425/UDP` 监听。
2. 茶话间开启兼容模式。
3. 添加 `10.211.55.3` 或对应 CIDR。
4. 扫描后出现 `P9FD` / `内网通联系人`，联系人带 `内网通` 徽标。
5. 茶话间发送中文文本，内网通收到。
6. 内网通发送中文文本，茶话间收到。
7. 兼容会话工具条只保留文本、历史搜索和发送。
8. 关闭内网通或发 `BR_EXIT` 后，茶话间标离线。
9. 占用本机 `2425/UDP` 后启动茶话间，兼容模式显示端口占用，主协议仍正常。
10. 发送标准 IPMSG 文件 offer，确认内网通 UI 展示，记录其是否发起 TCP `GETFILEDATA`。
11. 发送标准 IPMSG 剪贴板图片 offer，确认内网通 UI 是文件项还是内联图片。
12. 从内网通向茶话间主动发送文件 / 图片，确认茶话间 parser 能识别 offer。
13. 如内网通有“震动”按钮，单独抓包确认是否走 2425 或 901x；抓不到标准 IPMSG 命令时继续隐藏。

## 14. 分阶段交付

### 阶段 A：协议适配地基

- 新增 IPMSG codec、附件 parser、channel、发现和消息等待表。
- 完成单元测试与回环集成测试。
- 暂不接 UI，只提供 service 级测试入口。

### 阶段 B：设置、联系人和能力标志

- 设置页增加兼容开关、端口、IP 段表。
- 通讯录展示兼容联系人和 `内网通` 徽标。
- 主进程 IPC 增加扫描、列表、状态查询。
- renderer 引入 `ConversationCapabilities`，兼容会话隐藏 PK、震动、图片、文件等动作。

### 阶段 C：兼容会话与文本收发

- 兼容联系人可打开会话。
- 发送 / 接收文本落库并显示。
- 发送状态接入 `RECVMSG`。
- 完成 Parallels + 内网通文本实测。

### 阶段 D：实验文件 / 图片互通

- 基于附件 parser 展示兼容文件 offer。
- 完成 TCP `GETFILEDATA` 客户端 / 服务端闭环。
- 只在实验开关下开放兼容附件接收 / 发送。
- 图片先按 `clipboard-image` 文件卡处理，确认内联行为后再升级。

### 阶段 E：私有协议后续评估

- 仅在用户明确要求时，抓包分析 `901x` 私有通道。
- 远程协助、共享文件柜、公告、组织架构、震动等能力需要单独决议。

## 15. 待用户确认

以下产品取舍需要用户拍板后再实现：

1. 兼容模式是否默认关闭：本设计建议默认关闭。
2. 兼容联系人是否出现在主会话列表：本设计建议发过或收过消息后出现。
3. 首版是否允许接收内网通主动发来的陌生节点消息：本设计建议允许，但标为临时兼容联系人。
4. 文件 / 图片是否进入“实验开关”阶段：本设计建议先完成文本链路，再用 VM 把 TCP 拉取闭环后开放。
5. 是否投入内网通 `901x` 私有协议逆向：本设计建议等基础互通稳定后再决定，且默认不做远程协助类高风险能力。
6. **【第二轮复测新增】`SENDMSG` 链路当前不通，如何推进？**：第二轮复测发现内网通不回 `RECVMSG`、消息不进 UI，第一轮记录不复现。实现阶段 A 的阻塞项是“找到让内网通把茶话间节点加入可见联系人的可靠路径”。可选项：
   - (a) 在 VM 内网通 UI 中手动添加茶话间 IP 为联系人，再复测 `SENDMSG` 是否回执；
   - (b) 排查内网通是否有“组织/企业边界”配置，或是否需要特定协议交换（如 `GETINFO` 应答、共享密钥）才入联系人；
   - (c) 暂缓文本收发实现，首版只交付发现 + 兼容联系人展示 + 能力降级 UI，等后续版本再攻文本链路；
   - (d) 重新审视第一轮的 Computer Use 路径，确认是否是 UI 操作副作用导致的临时开通。
   本设计建议先按 (a) 在 VM 手动添加联系人复测，若仍不通再按 (c) 降级首版范围。

## 16. 变更记录

- 2026-08-10 决议 #285：新增英文当前设计与中英双向入口，明确保留决议 #199 的暂缓状态。兼容协议、模块、依赖、设置和界面均未实现，仓库版本 **0.51.0 → 0.51.1**。
