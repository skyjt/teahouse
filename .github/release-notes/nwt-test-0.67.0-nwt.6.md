这是供局域网互通测试的独立版本。首次启动默认使用内网通原生协议，安装包自带运行环境，可直接与同一网段的内网通经典版 3.4.3055 联调。

| 系统 | 安装包 | 其他格式 |
| --- | --- | --- |
| 统信 UOS / Debian，Intel 或 AMD 64 位 | `linux-amd64.deb` | `linux-x86_64.AppImage` |
| 统信 UOS / Debian，ARM64 | `linux-arm64.deb` | `linux-arm64.AppImage` |
| macOS，Apple 芯片 | `mac-arm64.dmg` | `mac-arm64.zip` |
| macOS，Intel 芯片 | `mac-x64.dmg` | `mac-x64.zip` |
| Windows，64 位 | `win-x64-setup.exe` | `win-x64-portable.exe` |
| Windows，32 位 | `win-ia32-setup.exe` | `win-ia32-portable.exe` |

在下方 Assets 中按文件名末尾选择。可用 `SHA256SUMS.txt` 核对下载内容。

与原厂 3.4.3055 的联调覆盖同网段发现、双向私聊、私聊文件与震动、原生建群与群邀请，以及私聊和群聊的中英文、表情和图片。原厂发来的一条图文混排消息会按原顺序显示为多个气泡，计作一条未读。群聊里的普通文件传输仍待实现。

原厂客户端联调使用 Debian x64 和 Wine。各架构安装包在 CI 验证内置协议组件，统信 UOS、macOS 和 Windows 桌面的实际使用体验待人工验收。
