<div align="center">

<img src="build/icons/pantry-logo-icon.png" width="64" height="64" alt="" />

<h1>Teahouse · 茶话间</h1>

<p>Chat, paste screenshots and send folders across your local network.<br />Connect Windows, macOS and Linux desktops, including UOS. No account or chat server required.</p>

<p><strong><a href="#download-teahouse">Download 1.2.0</a></strong> &nbsp;·&nbsp; <a href="#start-your-first-conversation">Quick start</a> &nbsp;·&nbsp; <a href="#personal-assistant">Personal assistant</a> &nbsp;·&nbsp; <a href="#chat-with-neiwangtong-users">Neiwangtong chats</a> &nbsp;·&nbsp; <a href="README.md" lang="zh-CN">简体中文</a></p>

</div>

## Download Teahouse

| System | 1.2.0 stable installer | Other formats |
| --- | --- | --- |
| **Windows 7 SP1 or later** | [64-bit][win64] · [32-bit][win32] | Portable [64-bit][portable64] · [32-bit][portable32] |
| **UOS 20 / Debian 10 or later** | DEB [x64][deb64] · [ARM64][debarm] | AppImage [x64][app64] · [ARM64][apparm] |
| **macOS 12 or later** | DMG [Apple silicon][macarm] · [Intel][macintel] | ZIP [Apple silicon][ziparm] · [Intel][zipintel] |

**Upgrading from a 1.2.0 beta?** Back up important chats, quit Teahouse and install the stable release manually. The LAN updater skips this upgrade.

For an isolated network, download the package in advance, check its [SHA-256 checksum on the 1.2.0 release page](https://github.com/skyjt/teahouse/releases/tag/v1.2.0) and copy it to the offline computer.

<details>
<summary>Which Mac build do I need? What if macOS blocks the first launch?</summary>

Open the Apple menu and choose **About This Mac**. Choose Apple silicon for an M-series chip or Intel for an Intel processor. Open the DMG and drag Teahouse into Applications.

The Mac builds are unsigned. If macOS blocks the first launch, verify the download source and checksum before choosing **Open Anyway** in **System Settings → Privacy & Security**. On macOS 12, look under **System Preferences → Security & Privacy → General**.

</details>

![A photo exhibition group in Teahouse 1.2.0 with a “Polish draft” prompt above the message box. Names and messages are fictional.](assets/readme/v1.2.0/chat-en.png)

*Teahouse 1.2.0 · With the assistant enabled, select “Polish draft” above the message box to refine your wording.*

<details>
<summary>View the same chat in dark mode</summary>

![The photo exhibition chat in dark mode](assets/readme/v1.2.0/dark-en.png)

</details>

## Start your first conversation

1. **Join the same subnet.** Open Teahouse on both computers and pick a nickname your colleague will recognize. If the firewall prompts you, allow access on this LAN.
2. **Find a colleague.** Search by name, note or pinyin initials. For example, type `ll` to find 林岚 (Lin Lan). Press `Enter` to open the first match or `↓` to select another. You can also double-click a name in **Contacts**. A green dot means the person is online.
3. **Share a screenshot or file.** Paste a screenshot or drag a file or folder into the chat. Attachments in the message box are still drafts. Click a thumbnail to preview an image or **×** to remove it. Click the up arrow to send.
4. **Start a group.** Click **+** beside the search box and choose your teammates. In the group, you can @mention someone, quote a message or click a member’s avatar to chat privately.

<details>
<summary>Search messages, copy text from pictures, share files or show your screen</summary>

| Task | Steps when both people use Teahouse |
| --- | --- |
| Find a decision | Press `Ctrl+F` in the chat (`⌘F` on Mac). Search by keyword, filename, sender or date. Select a result to see the original message. |
| Copy a number from a screenshot | Double-click the picture, choose **Recognize text**, then select and copy the text on the image. Recognition works offline on your computer. |
| Share an Excel or WPS table | Choose **+ → Formatted message** beside the message box. Paste the cells, select the text and click the table button to preview it before sending. |
| Share a folder | Choose a local folder in **My file cabinet**. Under **Who has access**, give each person upload or download access. Click the name, size or modification time heading to sort, then click again to reverse the order. |
| Show your screen | Ask a colleague to request a screen view in a private chat. You approve the request, choose the screen and can stop at any time. The viewer has read-only access. |

Use **Settings → Appearance → Chat font size** to resize text in messages and the message box together.

</details>

## Personal assistant

**The assistant is off by default.** Turn on **Enable assistant** under **Settings → Assistant**. During setup, choose a name or keep Mazi. Enter the URL of a trusted local or intranet service, select a model, click **Test connection**, then **Save and enable**.

Click the pony in the sidebar to open the assistant. Turning the switch off hides the icon and keeps your name and model settings for next time.

Try asking **“What should I follow up on today?”** The assistant checks your chats locally for people waiting for a reply and promises you made. Click an item to read the original message or the bookmark to add it to your tasks.

![Mazi’s daily brief shows two colleagues waiting for a reply, with links to their messages.](assets/readme/v1.2.0/assistant-en.png)

| What you want to do | Where to start |
| --- | --- |
| Catch up on a chat | In the chat header, choose **⋯ → Recap unread**. If you’re caught up, choose **Recent messages**. |
| Draft a reply | Right-click an incoming text message and choose **Help me reply**. Select a suggestion and click **Insert** to put it in an empty draft. You decide when to send it. |
| Refine a draft | Choose **Polish draft**, compare the result with your original and decide whether to click **Replace draft**. |
| Check a schedule change | Choose **⋯ → Ask assistant** and ask “What time did we move the review to?” Click a citation to check the original Teahouse message. |
| Count messages across chats | In the assistant, select **All chats** and ask “How many direct messages did I receive on Neiwangtong today?” Then ask “What about yesterday?” |

**What goes to a model?** The daily brief runs locally. **Find follow-ups** sends selected excerpts to your model for review. Questions, recaps and writing requests may send your question, up to three recent turns, relevant Teahouse messages (including sender, chat name and time) or your draft. If you configure embeddings, the embedding service may also receive your question and candidate excerpts. Check each provider’s data retention policy first.

<details>
<summary>Configure the API, keys, reasoning and embeddings</summary>

- Choose **OpenAI Chat Completions**, **OpenAI Responses** or **Claude Messages** to match your service. Enter its URL and any required key, then pick a model from the list or type its ID. **Test connection** sends only a fixed sample.
- Prefer a full HTTPS URL. Hostnames must resolve to a local or intranet address. Entering `IP:port` defaults to HTTP and adds `/v1`. Verify the address before selecting **Trust this address** if prompted. **HTTP sends keys and content in plain text.**
- For reasoning, use **Model default** or choose Off, Low, Medium, High, Extra high or Maximum. Claude also offers **Adaptive**. Check which options your service supports.
- Keyword search works without an embedding model. Add one for semantic matching. Teahouse encrypts and saves chat and embedding keys separately on this device. Re-enter any session-only keys from Beta 1 once after upgrading.

</details>

<details>
<summary>How far back can I search? Can the assistant quote Neiwangtong messages?</summary>

You can search records saved locally before you enabled the assistant. Teahouse messages and filenames are searchable. Click a citation to read the original. Incoming counts default to direct messages. Specify “group chats” to count group messages.

If you exclude any chats, **All chats** becomes **Included chats**. The counts also cover Neiwangtong and IP Messenger / FeiQ direct messages, plus Neiwangtong groups known to this device. Teahouse can match keywords in these chats locally. The counting tool returns only the query scope and totals to the model. The assistant cannot quote messages from these clients.

Each counting period can cover up to 31 days. Follow-up questions reuse clear filters, which stay in local memory for up to 10 minutes. Some older records have only a total unread count for a chat, so a breakdown by date or type may be unavailable. Check the dates, channels and filters in the answer.

</details>

<details>
<summary>Reminders, tasks, memories and excluded chats</summary>

- **Local checks.** Ask “Who is still waiting for my reply?”, “What did I promise?” or “What was handed off or cancelled?” to check the latest 96 text messages in the selected scope on this device. Ask “Recent project updates?” to review messages grouped by chat.
- **Briefs and reminders.** Today’s brief checks messages since yesterday and older tasks you saved. It checks up to 2,048 recent sent texts per day and lists up to 18 items. Enable **Show hints beside the message box** and **Follow-up reminders** in assistant settings to see reminders when you pause at the bottom of a chat. Reminders check up to 256 recent sent texts from the last seven days locally, skipping muted and excluded chats.
- **My tasks.** Bookmark an item to revisit its source, complete it, cancel it or reopen it. Only you change its status. Tasks stay on this device. Chat migration backups omit them. Recalling the source message or deleting the chat removes the associated task.
- **Personal memories.** Right-click a text message and select **Remember this**. You can revisit it or choose **Forget** and still find the original in search. **Learn how I write** is off by default. Turn it on to review and confirm phrasing suggestions based on new messages you send.
- **Excluded chats.** You can exclude individual chats in assistant settings. Excluding a chat also clears its tasks, memories and writing samples. Including it again won’t restore them.

</details>

## Chat with Neiwangtong users

Enable **Neiwangtong compatibility** during setup or under **Settings → Network → Client interoperability**. Look in **Contacts → NeiWangTong contacts** or search by name or IP. An orange 通 beside a name marks a Neiwangtong chat.

- **Direct chats** support text, emoticons, pictures, files and window nudges. The file card shows transfer progress.
- **Groups** support text, emoticons and pictures. Choose **+ → Create a Neiwangtong group** above the chat list and invite people by nickname or IP.
- **Screenshots** work in both direct and group chats. Choose **+ → Screenshot** beside the message box, select and annotate an area, check the recipient and press `Enter` to send. Press `Esc` to cancel and keep your draft. IP Messenger / FeiQ mode sends the screenshot as a PNG attachment.

<details>
<summary>A colleague uses both apps. How do I find the other chat?</summary>

When Teahouse recognizes both accounts as the same person, search and Contacts show a single entry. It opens the Teahouse chat unless only Neiwangtong is online. Each chat keeps its own history and unread count. In the contact’s profile, choose **Open Neiwangtong chat** next to **Details** to see that history.

</details>

<details>
<summary>When does a transfer start? How does direct delivery work?</summary>

Paste or drag files into a private chat, review them and click Send. Normally the transfer starts when the recipient clicks **Accept**. Manually accepted files go into a subfolder named after the sender. You can also choose **Save as**.

In a native Neiwangtong private chat, click **Deliver directly** on a waiting file card if the recipient is online, allows direct delivery and the file is at most 2 GiB. Confirm with the recipient that the file was saved. Direct delivery is unavailable in groups and IP Messenger / FeiQ mode.

To receive direct deliveries, enable **Settings → Chats & files → Allow direct file delivery**. Files go to the displayed **Save location**, which defaults to the `teahouse` folder in Documents. Teahouse renames duplicate files and leaves them for you to open.

</details>

Tested with **Neiwangtong Classic 3.4.3055** on Windows. [Compatibility details and test notes](docs/en/nwt-compat-design.md)

## Data and network

Chat history stays on this device. A full migration backup can carry Teahouse and Neiwangtong history to another computer. Teahouse collects no usage statistics. Messages and files travel directly between devices **without encryption**. Use a trusted local network. [Protocol documentation](docs/en/protocol.md)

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

## Development and license

To build from source, read the [contributing guide](CONTRIBUTING.en.md). For networking, storage and the desktop app, see the [architecture guide](DEVELOPMENT.en.md) and [documentation index](docs/en/README.md).

Teahouse has used GPL-3.0-only since 0.37.0. MIT rights already granted for 0.36.8 and earlier remain valid. Third-party UI components, artwork and OCR resources retain their respective licenses. [Project license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.en.md)

[win64]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-win-x64-setup.exe
[win32]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-win-ia32-setup.exe
[portable64]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-win-x64-portable.exe
[portable32]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-win-ia32-portable.exe
[deb64]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-linux-amd64.deb
[debarm]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-linux-arm64.deb
[app64]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-linux-x86_64.AppImage
[apparm]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-linux-arm64.AppImage
[macarm]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-mac-arm64.dmg
[macintel]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-mac-x64.dmg
[ziparm]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-mac-arm64.zip
[zipintel]: https://github.com/skyjt/teahouse/releases/download/v1.2.0/Teahouse-1.2.0-mac-x64.zip
