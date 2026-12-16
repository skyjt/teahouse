<div align="center">

<img src="build/icons/pantry-logo-icon.png" width="64" height="64" alt="" />

<h1>Teahouse · 茶话间</h1>

<p>Message a colleague, paste a screenshot or send a folder across your LAN.<br />Windows, Linux and Mac users can work together without an account or a server.</p>

<p><strong><a href="#download-teahouse">Download 1.1.0</a></strong> &nbsp;·&nbsp; <a href="#chat-with-neiwangtong-users">Neiwangtong chats</a> &nbsp;·&nbsp; <a href="README.md" lang="zh-CN">简体中文</a></p>

</div>

## Download Teahouse

Choose a **1.1.0** installer below. For an offline workplace, download the package in advance and carry it onto the LAN.

| Your computer | Installer |
| --- | --- |
| **Windows 7 SP1 or later** | [64-bit installer][win64] · [32-bit installer][win32] |
| **UnionTech UOS 20 / Debian 10 or later** | [x64 .deb][deb64] · [ARM64 .deb][debarm] |
| **macOS 12 or later** | [Apple silicon (M-series)][macarm] · [Intel][macintel] |

The release page also has portable Windows builds, Linux AppImages, macOS ZIPs and SHA-256 checksums for each package. [Latest stable release](https://github.com/skyjt/teahouse/releases/latest)

<details>
<summary>Which Mac installer do I need, and how do I open it the first time?</summary>

Choose **About This Mac** from the Apple menu and check **Chip** or **Processor**. Open the matching DMG and drag Teahouse to Applications. The Mac build is unsigned. If macOS blocks the copy you downloaded from this project’s release page, choose **Open Anyway** in **System Settings → Privacy &amp; Security**. On macOS 12, use **System Preferences → Security &amp; Privacy → General**.

You can also run the following command for the copy you just moved to Applications, then open Teahouse.

```bash
xattr -dr com.apple.quarantine /Applications/Teahouse.app
```

</details>

![Teahouse in use. Three colleagues share the agenda in a design review group, quote a message and agree to put the notes in the file cabinet.](assets/readme/chat-en.png)

<details>
<summary>View the same chat in dark mode</summary>

![The Friday design review group chat in dark mode.](assets/readme/dark-en.png)

</details>

## Start your first conversation

1. **Open Teahouse on both computers.** Connect to the same subnet and choose a nickname your colleague will recognize. If the firewall prompts you, allow access on your office LAN.
2. **Double-click your colleague in Contacts.** A bright green dot means online. A hollow gray ring means offline. Send a greeting, then paste a screenshot into the message box. To share work, drag a file or a whole folder into the chat.
3. **Give a discussion its own group.** Click the plus button above the chat list and choose your teammates. You can @mention someone or quote a message when you reply. To follow up privately, click their avatar or name in the member list, or click an underlined @mention in a message.

Search by name, note or pinyin initials. Press Enter to chat with the first match or Down to select another contact. Use **+** next to search to create a group, or the funnel to show **Unread** or **Draft** chats. In the chat header, click the magnifier to search messages or **⋯** to view a contact’s profile or group members. Hover over a contact’s name in a private chat to check their IP address.

Click **+** to the left of the message box to send a picture, file, folder or screenshot. Click the smiley to the right of the message box to choose an emoji. Pasted images and files stay in the message box until you send them. Click a thumbnail to preview it or **×** to remove an attachment. Click the gray up arrow to send. The box grows as text wraps and returns to one line when you send or clear the message. Neiwangtong chats show the tools both clients support.

In a Teahouse chat, choose **+ → Formatted message** to preview headings, lists, code and tables. To share cells from Excel or WPS, paste them, select the text and click the table button. Under **Settings → Appearance → Chat font size**, you can resize the text in messages and the message box together.

## Chat with Neiwangtong users

As of 0.70.0, you can chat with a colleague who uses Neiwangtong (内网通) for Windows while they stay in their usual app. Teahouse speaks its native protocol. Contacts appear automatically on the same subnet. From 0.70.1, Teahouse can also look for colleagues across routed subnets saved in its network settings.

Enable **Neiwangtong compatibility** during setup or under **Settings → Network → Client interoperability**. In **Contacts**, expand **NeiWangTong contacts** to see who is online and their profile photos. You can also search by name or IP and click a name to chat.

If a colleague also uses Teahouse with native Neiwangtong compatibility enabled, they appear once in search and Contacts. Clicking a search result or pressing Enter opens the Teahouse chat unless only Neiwangtong is online. Each chat keeps its own history and unread messages.

| Conversation | What you can do |
| --- | --- |
| **One to one** | Exchange Chinese or English text, emoticons and pictures. Send a file or nudge the other person’s window. File cards show transfer status. |
| **Native Neiwangtong group** | Either app can create a group, invite people or join. Everyone can exchange text, emoticons and pictures in the same group. Above the chat list, choose **+ → Create a Neiwangtong group**, then search by nickname or IP. Sending invitations opens the group. Open the member list at the top right to see who has joined, then click a name or avatar to message that person privately. |

In a Neiwangtong chat or group, click **+ → Screenshot**. Select an area, add any annotations, check the recipient and press `Enter` to send. Press `Esc` to cancel and keep your draft. IP Messenger / FeiQ sends the screenshot as a PNG attachment. You can still copy or save the screenshot when the chat cannot receive images.

To send files in a private chat, copy one or more files in your file manager and press `Ctrl+V` (`⌘V` on Mac) in the message box. Review the names and press Send, or drag files into the chat. The transfer starts when the recipient accepts. Click **Accept** to save an incoming file in a subfolder named after the sender, or choose **Save as**. The card can open the saved file or show it in its folder, even after restarting.

**Direct delivery in native Neiwangtong private chats**. Send a file as usual. If the recipient is online, allows direct delivery and the file is at most 2 GiB, click **Deliver directly** on the waiting file card. The card shows transfer progress. Check with the recipient to confirm the file was saved. Direct delivery is unavailable in groups and IP Messenger / FeiQ mode.

To accept direct delivery from Neiwangtong, turn on **Allow direct file delivery** under **Settings → Chats & files**. Files go straight into the displayed **Save location**, which defaults to the `teahouse` folder in Documents. Teahouse renames incoming files to avoid overwriting existing ones and leaves them for you to open.

If a colleague pastes a Windows screenshot into Neiwangtong and adds “look at the top right,” Teahouse displays the picture and caption in the same order. Click the picture to zoom, rotate, browse, recognize text or save a copy in the image viewer. An orange Neiwangtong mark appears beside contact names. The smile button searches emoji in both kinds of chat. Neiwangtong conversations offer 84 Originals, 15 Bus Kid emoticons and your saved stickers in private and group chats.

To copy part of a message or draft, select the passage and click **Copy**.

Right-click a Neiwangtong private or group chat in Recent chats to pin, mute, or remove it from the list. Removing a chat keeps the contact and its history. A new message or reopening it from Contacts brings it back. If Contacts shows only the Teahouse entry, click the person’s name and choose **Open Neiwangtong chat** next to **Details** on their profile.

Saved Neiwangtong names, photos and chats appear at startup. Open a contact to send immediately while the directory checks availability in the background. Private and group conversations, pictures and file records remain available offline after a restart or upgrade. Version 0.72.0 and earlier kept messages in memory. Save important content from an open older version before quitting. Interoperability has been tested with **Neiwangtong Classic 3.4.3055** for Windows. [Compatibility details and test notes](docs/en/nwt-compat-design.md)

## When everyone uses Teahouse

| When you need to… | Try this |
| --- | --- |
| **Copy a reference number from a screenshot** | Double-click a chat picture, choose **Recognize text**, then select and copy the words on the image. Recognition runs on your own computer, even offline. |
| **Give teammates the latest version of a file** | Choose a folder in **My file cabinet**. Under **Who has access**, grant individual colleagues download or upload access. Files they send to the cabinet appear under **Recently received**. Click the name, size or modification time column to sort files. Click it again to reverse the order. |
| **Find last week’s decision** | Press `Ctrl+F` in the conversation (`⌘F` on Mac). Search by keyword, filename, sender or date, then select a result to read the original message. |
| **Show a colleague what’s on your screen** | Ask them to request a screen view in a private chat. You approve it, pick the screen and can stop at any time. The viewer has read-only access. |

## Troubleshooting

<details>
<summary>A colleague is missing from Contacts</summary>

Check that both computers are on the same office subnet and that their firewalls allow Teahouse. Between two Teahouse clients, the default ports are UDP 17878 and TCP 17879. Across a routed network, add the other computer’s IP address or subnet in **Settings → Network**. If you use several network adapters, choose the one for your office under **Settings → Network → Network adapter** and restart Teahouse. Communication pauses if that adapter disconnects.

For a Neiwangtong contact, check that compatibility is on. Add their IPv4 subnet in **Settings → Network**. After a bulk import, expand **Contacts → NeiWangTong contacts**, choose **Find and manage contacts**, choose **Find new contacts**, review the ranges and start the scan. For everyday use, **Refresh online status** checks saved contacts. Their names and photos appear at startup, and you can send a message as soon as you open a saved chat. You can also add a single colleague’s IP directly on the contacts page. The subnets need routes in both directions, with UDP 9011 for discovery and UDP 9012 for the session.

</details>

<details>
<summary>A picture from Neiwangtong didn’t arrive. What should I include in a report?</summary>

If the picture offers a retry, click it while the sender is still online. Include both app versions, the time, whether it was a private or group chat, and whether the sender pasted a screenshot, picked an image file or used a built-in emoticon.

Use **Settings → About → Diagnostics and feedback → Export diagnostics** to save a local ZIP. Network addresses are anonymized by default. You decide whether to attach the ZIP. [Report an issue](https://github.com/skyjt/teahouse/issues)

</details>

<details>
<summary>Where can I find the logs if Teahouse won’t open?</summary>

Recent logs are stored as `.jsonl` files in these directories.

- Windows　`%APPDATA%\茶话间\logs`
- Linux / UOS　`${XDG_CONFIG_HOME:-~/.config}/茶话间/logs`
- macOS　`~/Library/Application Support/茶话间/logs`

</details>

### Data and network

Teahouse and Neiwangtong chat history stays on this computer. A full migration backup can carry both to a new device. Messages and files travel directly between devices. The app does not upload chat content or usage statistics. LAN traffic is **unencrypted**, so use Teahouse on a trusted network. [Protocol documentation](docs/en/protocol.md)

### Development and license

To build from source, read the [contributing guide](CONTRIBUTING.en.md). For networking, storage and the desktop app, see the [architecture guide](DEVELOPMENT.en.md) and [documentation index](docs/en/README.md).

Teahouse has used GPL-3.0-only since 0.37.0. MIT rights already granted for 0.36.8 and earlier remain valid. Third-party UI components, artwork and OCR resources retain their respective licenses. [Project license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.en.md)

[win64]: https://github.com/skyjt/teahouse/releases/download/v1.1.0/Teahouse-1.1.0-win-x64-setup.exe
[win32]: https://github.com/skyjt/teahouse/releases/download/v1.1.0/Teahouse-1.1.0-win-ia32-setup.exe
[deb64]: https://github.com/skyjt/teahouse/releases/download/v1.1.0/Teahouse-1.1.0-linux-amd64.deb
[debarm]: https://github.com/skyjt/teahouse/releases/download/v1.1.0/Teahouse-1.1.0-linux-arm64.deb
[macarm]: https://github.com/skyjt/teahouse/releases/download/v1.1.0/Teahouse-1.1.0-mac-arm64.dmg
[macintel]: https://github.com/skyjt/teahouse/releases/download/v1.1.0/Teahouse-1.1.0-mac-x64.dmg
