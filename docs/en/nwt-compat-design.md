# Neiwangtong compatibility-mode design

> [简体中文](../nwt-compat-design.md) · **English**

Native private and group chats use the standard emoji picker and desktop image viewer. Search 84 Originals and 15 Bus Kid faces, sent by their Classic IDs or filenames. Saved still and animated stickers travel as inline PNG and GIF respectively. The orange Neiwangtong mark identifies contacts in the directory and in conversations.

Teahouse uses its node UUID without hyphens as its native Neiwangtong `uid`. Contacts and global search show one person only when a valid `nodeId` without hyphens matches the native contact’s 32-digit hexadecimal `uid`. Names and IP addresses play no part in matching. Other Neiwangtong contacts, Neiwangtong groups and IP Messenger / FeiQ mode are unaffected.

## Direct file delivery in native private chats in 0.83.0

The sender first offers a file as usual. **Deliver directly** appears on the sender's waiting card only when the recipient is online, the current native session advertises file support and `ACTIVE_SEND=1`, and the file is at most 2 GiB. Recheck after profile or connection changes. Groups, IP Messenger and offline records have no direct delivery action.

The request sends `X_OPERATE_SEND_FILE` with `OP=2` and the original `TASK_ID` on the existing card. Block duplicate requests while sending and after a successful request. If permission changes or the request fails, an active offer remains available for manual acceptance or cancellation. Progress reflects bytes transferred. Only the recipient can confirm the file was saved.

The receiver checks the pending offer, sender and address, then rechecks **Allow direct file delivery** and the save location. Both the individual file and the sum of concurrent automatic transfers are limited to 2 GiB. If the checks fail, keep the offer available for manual acceptance. Use the `teahouse` folder in Documents when no location was chosen. If a custom location becomes unavailable, keep that choice and wait for manual action. Direct deliveries go into the save folder itself. Preserve existing files by renaming duplicates and leave files for the user to open. **Accept** still uses the sender's subfolder and **Save as** uses the chosen path.

Direct delivery from Teahouse to the original Neiwangtong client still needs testing on a physical machine. Check the destination, the original file with the same name and the checksum of the received file.

## Mixed messages in private and group chats

Native private (1004) and group (3011) messages preserve the order of text, emoji, images and links. Supported fields include `lnk`, `href`, `url`, `link` and `hyperlink`, including addresses nested in text fragments. Show the actual destination, keep line breaks and ignore styling. HTTP and HTTPS addresses open on click. Addresses longer than the desktop limit of 2048 UTF-16 code units, bare domains, LAN IP addresses and hostnames with ports remain copyable text.

Neiwangtong can mark SQL column names, numbers or IP addresses as links. Teahouse joins fragments in order without adding spaces. It stores web link boundaries separately and spaces adjacent links visually. Copying a single message or a selection within it preserves indentation, repeated spaces and line breaks. Earlier records stay unchanged because inserted spaces cannot be reliably distinguished from the sender’s own spaces.

Valid recall requests (type 4) show a notice and keep the original message. Receipts (type 8) produce no bubble. Unknown media keep a separate placeholder. Images, file metadata and recall records are excluded from link extraction.

Local tests use simulated messages. Exact field combinations still need verification with samples from the original Neiwangtong clients.

## Receiving web links in 0.82.1

Native private and group chats keep HTTP and HTTPS link fragments in their original order as visible addresses in message text, previews and history search. Pages open only on click. A supported link alone triggers no unsupported media notice or failure reply. Images, files and unknown content retain their existing handling.

If an older version saved only a placeholder, the address is missing from history. The sender will need to resend the link.

## Contact and in-chat search in 0.73.0

Contact and Neiwangtong member searches support pinyin initials. Matching runs locally using Electron’s Chinese pinyin collation and alternate readings for common surnames.

Ctrl+F (⌘F on macOS) or the chat header search button opens the current conversation’s history. Queries are scoped by protocol and conversation, with pages ordered by descending local sequence. All space-separated terms must match the visible text or filename. Mixed messages yield one result based on their text parts. Image identifiers, local paths, protocol fields and standalone notices are excluded.

Selecting a hit loads up to 25 messages on either side of its ID. Earlier pages use the existing 60-message cursor. The live timeline stays separate. Closing search restores the original visible bubble and its offset. Searching and locating leave the read cursor unchanged. Closing search or changing chat or protocol invalidates pending jumps.

## Reading history and receiving files in 0.72.8

Native Neiwangtong and IP Messenger chats open at the latest 60 messages. The view follows new messages at the bottom. While reading earlier messages, users can load older pages and receive new messages at the same time. If several pages arrive while the window is minimized, Teahouse fills the gap using database cursors and preserves the visible message and its position. The read cursor advances when the focused, visible window shows the latest messages.

For incoming native private files, the same lock protects publishing the final file and recording its saved state. Cancellation before publication removes the temporary file. Once saved, the file keeps its actual path and saved status even if cancellation or shutdown arrives before the completion event. Shutdown queues the completion receipt before the exit notification. A sender that has finished sending the bytes can still receive a failure report from the recipient.

## Current compatibility-choice model

Neiwangtong compatibility is off by default. The final first-run step asks once; afterwards Settings → Network → Client interoperability is the sole permanent switch. A missing or non-boolean value means no choice has been made; only a strictly saved `true` is restored automatically on the next launch. Ordinary Teahouse chat is independent of this choice. A saved `false` is different from a completed profile with no answer: the former is never asked again, while the latter sees only the optional question once. When native protocol support is present, protocol selection lives only in the collapsed Protocol options area beside that settings switch; neither the wizard nor Contacts can change it.

Every enable operation is serialized and rechecked at startup; a successful interface preflight never bypasses the authoritative check. A running local Neiwangtong client blocks both modes. Native mode requires UDP 9011 and UDP 9012. IP Messenger / FeiQ mode requires UDP 2425, TCP 2425 and UDP 9011. If inspection or binding fails, compatibility remains off and the interface names the client or port responsible while ordinary chat continues. No presence is announced until every fixed socket has been acquired. Failure on any fixed port releases the handles acquired by that attempt, after which the user can check or retry again.

## Routed discovery in 0.70.1

Add a colleague’s IPv4 subnet under Settings → Network for routed discovery. After bulk import, open Contacts → NeiWangTong contacts → Find and manage contacts, select Refresh, review the subnets and start the scan. When compatibility is enabled, manual scans and scheduled shared-range scans look for Neiwangtong peers. The official app keeps its own network settings.

## Contact directory and photos in 0.71.2

Compatible contacts appear in a collapsed section above the organization tree. Its online count covers people. Group chats have their own list. Search, recent conversations and chat headers show the same peer photo.

Classic 3.4.3055 advertises a file ID and MD5 digest in `INFO/USER_FACE` during the handshake and in `USER_FACE` on profile changes. When a photo comes into view, Teahouse retrieves it from that peer’s advertised file service, verifies the size, digest and image format, and reuses the photo during the session. Resetting the photo in Classic restores the contact’s initial in Teahouse.

## Pasting files in 0.70.1

Ordinary files copied in a file manager appear as pending attachments in a direct Neiwangtong chat. Confirming sends each file over the native file-transfer channel. Screenshots remain inline images. Native groups accept pictures and show feedback for unsupported files. Plain text still pastes at the cursor.

## Classic emoticons and screenshot callbacks in 0.67.0-nwt.9

The receiver recognizes all 84 numeric IDs in the classic 3.4.3055 original emoticon palette in both private and group chat. It uses local artwork for 78 IDs and the original Chinese label for six. The 15 built-in bus stickers use bare GIF filenames. Teahouse displays a local static symbol and the original Chinese label for each. Both palettes work offline.

If the direct connection to the sender’s advertised image port fails, Teahouse requests a callback on the established conversation. Classic returns the task binding after receiving a complete size query for the offered file ID. Teahouse matches the address and one-time task ID before receiving file data, then checks size and MD5. Callbacks to the same sender run one at a time. If the sender closes the connection before confirming the task, Teahouse retries once with a fresh task ID. If neither direction connects, the image bubble shows the direct failure and offers a retry while the peer and its offer are available.

## Private file completion in 0.67.0-nwt.8

After saving a file, Teahouse sends its total size, the number of bytes saved and a readable completion status. The official 3.4.3055 sender removes the pending transfer and records success in the conversation. A Debian x64 desktop and the official client under Wine verified that behavior and matched the contents of files transferred in both directions. The official sender also displayed the recipient's refusal when Teahouse declined a file.

## Windows clipboard screenshots in 0.67.0-nwt.7

Classic 3.4.3055 converts the test Windows clipboard bitmap to PNG. The receiver downloads it from the sender's advertised TCP port. Teahouse previews images up to 32 MiB, 8192 pixels per side, and 32 million pixels in total. The native helper verifies the length and MD5 before passing the image to the desktop in chunks. A transient network failure gets one retry. Failure bubbles show the cause and, for connection failures, the advertised port. The surrounding text and other images keep their original order.

## Cross-platform test packages in 0.67.0-nwt.6

The 0.67.0-nwt.6 test builds historically defaulted to the same native Neiwangtong protocol; current versions use the explicit-choice model above. Each installer included the Python interpreter and ENet library for its CPU architecture so native discovery can start offline. The test and stable editions use separate data directories. Windows has 32-bit and 64-bit installer and portable editions. Debian / UOS has amd64 and arm64 DEB and AppImage packages. macOS has disk images and ZIP archives. Before signing or archiving, the build starts the packaged endpoint, checks its command response and verifies that it exits cleanly.

## Native rich messages in 0.67.0-nwt.5

Official 3.4.3055 clients can interleave text, emoticons and multiple images in a single private or group message. Teahouse shows each image and its surrounding text in separate bubbles in the original order. The conversation preview uses “[Image]” at each image position. One incoming message adds one unread item. Opening the private chat handles a requested read receipt for that original message. Images have individual loading and failure states, so captions stay visible even when an image cannot be displayed.

The official message includes a file ID and MD5 for each user-selected image. Teahouse retrieves it from the sending peer's advertised file port, checks the length, chunks and MD5, and validates the image format and dimensions before preview. Inline images are limited to 8 MiB each. The preview supports PNG, JPEG, GIF, WebP and BMP within Teahouse's image size limits. If an image cannot be retrieved, the sender gets a private suggestion to resend it as a file. Repeated failures are rate limited.

Teahouse's **Send image** action sends one inline image in a native private or group chat. The recipient can view it inside the official conversation. **Send file** in private chat also accepts original files and larger images. Native groups have been verified for text, emoticons and inline images. Ordinary group file attachments are still unverified.

The Debian x64 package was tested with two official 3.4.3055 clients running under Wine 11.23. An official group message containing three text runs and two images produced five bubbles and one unread item. A private mixed message generated one requested read receipt. Both official group recipients retrieved the exact image sent by Teahouse, and the private image transfer also matched its source. An 8,989,840-byte PNG sent by an official client left both captions visible around the failed image, and the sender received the private resend suggestion.

## Native interoperability in 0.67.0-nwt.4

In the historical 0.67.0-nwt.4 test, the Linux x64 package used native Neiwangtong on first launch; that sentence describes the test setup at the time. Classic 3.4.3055 shows Teahouse as a regular native contact with its own persistent ID and display name. The official group picker can select that contact. Each machine runs its own client. Only one compatibility transport runs at a time. Users can select IP Messenger / FeiQ manually in settings. The app remembers their choice across restarts.

| Operation | Behavior |
| --- | --- |
| Discovery and identity | UDP 9011 discovers local contacts. A reliable UDP 9012 session exchanges profiles and confirms the contact ID. Contact lists, search, recent conversations and chat show a Neiwangtong or group badge. |
| Private chat and nudges | Both clients can send Chinese, English, line breaks, Unicode and window nudges. Delivery acknowledgments and requested read receipts are separate. Opening and viewing a conversation triggers its read receipt. |
| Emoticons | The receiver recognizes 84 classic original faces. The composer sends 😀 😍 👍 🍎 as classic emoticons. Teahouse renders local assets and the official client renders its own artwork. Other Unicode characters use the recipient's fonts. |
| Files and images | Users can offer a regular file or image attachment in private chat, choose a destination, decline an offer or cancel an outgoing one. Teahouse uses only the basename of a Windows path. Inline images and custom stickers can be resent as files. |
| Official groups | Either client can create a group. In Teahouse, open Contacts → Neiwangtong contacts → New group. Invited contacts become members when they accept. Incoming invitations can be accepted or declined. Group text and the four stock emoticons work in both directions. Accepted membership survives a restart. With some members offline, Teahouse sends to those online and reports partial delivery. |
| Other operations | Group file and image attachments remain open. The group composer displays text and emoticons. Unsupported rich messages preserve recognized text and generate a private fallback notice. Folder offers receive a native refusal. |

Two isolated Wine 11.23 VMs ran official 3.4.3055 clients alongside a Debian x64 Teahouse node. Tests covered the official group picker and member list, text in both directions in private and group chat, nudges, stock emoticons and the official read-receipt display. A 91,111-byte file with a Chinese filename from the official client and a PNG from Teahouse matched their source SHA-256 digests at the recipient. With IP Messenger / FeiQ disabled, official client B acknowledged a private message and created a three-person group with client A and Teahouse. After a full application restart, Teahouse recovered the three-member roster from the owner, sent to the same group and received group replies from both A and B. In the other direction, Teahouse created a new group and both official clients accepted. The official group windows displayed all three members and exchanged messages in that group. With A powered down, Teahouse reported partial delivery and B displayed the message in the same group. A separate test blocked TCP/UDP 2425 on the Teahouse node. Physical UOS and other official client versions still need field testing.

Run `npm run test:nwt:native` for the two-client ENet transport, transfer, refusal, cancellation, membership and reconnect checks. Run `npm run dist:nwt:uos` to build the test package. The build pins and verifies ENet and the protocol codec. The installed client uses the system Python 3 and the packaged library. Recent chat content lives in memory. Group membership is saved in the test client's own profile. [Protocol research revision](https://github.com/skyjt/nwt-reverse/tree/a9fb033aeb49a262ab1d33eb895ece7fe581d466)

## Test branch results, December 4, 2026

Version `0.67.0-nwt.3` on `codex/nwt-compat-lab` interoperates directly with the classic Neiwangtong 3.4.3055 client. Two isolated Wine 11.23 VMs ran official clients and a third Debian amd64 node ran Teahouse on the same virtual switch. Physical UOS systems and other Neiwangtong versions still need validation.

| Case | Teahouse to Neiwangtong | Neiwangtong to Teahouse |
| --- | --- | --- |
| LAN presence | Starting with no manual addresses, Teahouse appears in the official IP Messenger/FeiQ roster | Both official peers appear under Contacts. Their Neiwangtong badges also appear in recent chats, search and the conversation header |
| Direct text | Chinese, English and ASCII emoticons arrive intact. A GBK encoding warning preserves an unrepresentable draft | Normal text receives a receipt. The official client already replaces `🙂👍` with `????` on the wire |
| Files and PNG attachments | Select File or Image attachment. The official recipient accepts the file. Compare the saved SHA-256 | Use the official file button, then Save as in Teahouse. Invitations and disk transfers have separate states |
| Decline | An official rejection closes access to the offered file and updates the Teahouse sender | Declining an offer updates the official sender’s transfer to cancelled by recipient, with a Resend link. Cancelling the Save as dialog keeps the offer available |
| Sender cancellation | Cancelling an outstanding offer updates the official recipient | Cancelling from the official transfer UI removes Save as for the corresponding offer in Teahouse |
| Folders | Send a compressed archive as a regular file | The official folder action sends a compatibility notice. The sender receives instructions to send a compressed archive |
| Inline images and graphical faces | Images can be sent as ordinary attachments | The official client sends a compatibility notice without the original media. The official chat receives a visible explanation and how to resend |
| Window nudge | Both tested FeiQ/IP Messenger extensions left the official window stationary. The send control is hidden | The official nudge button sends a fixed compatibility notice. Teahouse shows a nudge, moves its window, and sends the official chat an acknowledgement |
| Native mixed groups | Teahouse could not join the official group in this test, so mixed group messaging could not be exercised | Two official peers can create a group and exchange group text. Teahouse is absent from both the creation and invitation pickers |

Teahouse also identifies the classic client from UDP 9011 discovery on the local subnet. A peer with only native discovery appears by IP until its name is known. A shared device identifier links new native announcements to the last known name. When the official peer disables IP Messenger interoperability, the conversation explains the setting and hides its composer and attachment controls. Re-enabling it on official client B restored the controls in the same open conversation, and B acknowledged the next bilingual message. Manually added generic IP Messenger peers have their own label. Since 0.72.1, compatibility contacts, messages and saved pictures persist in the profile database and are included in full migration backups.

Starting with 0.72.2, saved contacts appear as soon as the app opens. A fresh discovery response establishes presence. Opening or sending to a known contact takes priority over background checks and refreshes their profile over a native session. Local broadcast still discovers new peers. Use **Find new contacts** to scan configured remote subnets.

### Sender feedback

A requested `RECVMSG(33)` acknowledges the envelope by decimal packet number. Receipt of an attachment offer and actual pickup over TCP are separate. Duplicate offers get the necessary machine responses without duplicate messages. Official Reject sends command 230 in two encodings. Teahouse accepts both, and transmits the decimal packet-number-plus-file-ID form that made the official sender show its native failure and retry UI. The official sender cancels outstanding offers with command 232. Generic IP Messenger peers receive `RELEASEFILES(97)`. A mixed offer containing an unsupported item is declined in full.

The official toolbar emits fixed ordinary texts for inline pictures, graphical faces, folders and nudges. An exact match from an identified peer prompts the corresponding `SENDMSG | AUTORETOPT (8224)` feedback in the original sender's chat. The original notice is available in Teahouse. Repeats are suppressed, and automatic or broadcast messages cannot start a reply loop. Both official sets of compatibility notices (IP Messenger and FeiQ) also cover group creation, remote assistance, browsing shared files, private mode and screenshots. An actual group fallback receives a readable explanation that the recipient cannot join and can accept a direct message or file. When official A clicked Create group inside its private chat with the installed app, the capture showed command 33 acknowledging the original packet and command 8224 carrying the explanation. A displayed the response in that chat. Its shared-file browser and private-mode buttons also produced the corresponding visible responses. The screenshot and remote-assistance templates are covered by protocol tests. Protocol tests also cover locked messages, unreadable encrypted content and repeat receipts. A native group message excluded by the official member picker never reaches the compatible endpoint.

### Testing a fresh native client identity

Both official clients used the same 32-character hexadecimal device ID in their UDP 9011 discovery and UDP 2425 presence packets. Each test peer generated a fresh ID and used one IP address for native discovery, ENet and IP Messenger. Both got discovery replies and application type `1000` on an established ENet connection. With IP Messenger version `1`, both official clients also returned presence replies and direct-text receipts. With `1@shiyeline`, neither returned either reply. The installable app keeps version `1` for direct messaging.

With only official A and the simulated peers online, A's native group creation picker was empty. Starting official B made B eligible. Toggling the official FeiQ/IP Messenger grouping preference made neither simulated peer eligible. In the earlier test the two official clients created a group and exchanged marked text in both directions. The group invitation picker offered no additional members.

Relative to B's first native discovery packet, B sent type `4` at 0.36 s. A and B sent type `1000` at 0.65 s and 13.32 s respectively. In this run both messages were 1481 bytes, compared with 1480 bytes in the previous run. Each then sent a 105-byte type `1018` at 14.17 s and 15.31 s. Both sides also sent 34-byte type `1016`. The first screenshot of A's native contact roster showing B was sampled at 17.79 s. The independent prototype receives `1000` but cannot yet generate its own corresponding message or complete that exchange. The fields and their role in group eligibility are unverified.

Official client B changed only its display name from `NWT-B` to `NWT-Q`, then restored it. Within one second of each save, B sent A a 470-byte type `1003` message. A's group roster reflected the changes. Neither message contained the literal nickname. This gives a separate reference for profile update tests.

The standalone Linux probe generates a new identity for each run and sends a discovery request to one specified IPv4 address. On a development machine with `libenet-dev`, build from the repository root and substitute the local interface and official peer addresses in the example. The probe and the test app both use UDP 9011. Run the probe on another test machine or exit the app first.

```sh
cc -std=c11 -O2 scripts/nwt-native-probe.c -o /tmp/nwt-native-probe -lenet
/tmp/nwt-native-probe 192.0.2.30 192.0.2.11 90 ipmsg
```

The optional `ipmsg` mode pairs ordinary presence with the same native identity. Use `shiyeline` to compare the vendor version string or omit the argument to exercise native discovery and ENet alone. Exit status `0` means that the probe observed a discovery reply, an ENet connection and application type `1000`. Status `2` means the observation interval ended before all three were recorded. Status `1` indicates an argument or runtime error. To check invitation eligibility, open the official group picker during the run. [Probe source](../../scripts/nwt-native-probe.c) · [ENet 1.3.18](https://github.com/lsalzman/enet/tree/v1.3.18)

### Manual test on UOS or Debian x64

1. Install `Teahouse-0.67.0-nwt.3-linux-amd64.deb` and start **茶话间内网通测试版**. The test profile is `~/.config/Teahouse-NWT-Test`. Enable IP Messenger interoperability in the official client.
2. Open Contacts, select a badged peer, then find Teahouse in the official IP Messenger/FeiQ group. When broadcast is blocked use Contacts → Neiwangtong contacts to add an IPv4 address.
3. Send marked text in both directions. Send a regular file and PNG from each side, save and open both, and compare `sha256sum` or PowerShell `Get-FileHash -Algorithm SHA256`. Start pickup within ten minutes.
4. Decline a second file, then check the official sender's retry action. Exercise the official picture, face and nudge toolbar buttons. Check the receiving app and the feedback in the sender's own chat. Compare the normal contact list and both native group membership pickers. Record versions, direction, action and visible result.
5. Disable IP Messenger interoperability in the official client and allow time for presence to refresh. Re-enable it and send text in the same conversation to check for the official receipt. UDP 2425 carries legacy presence, receipts and offers. UDP 9011 carries native discovery. The standalone probe also uses UDP 9012. TCP 2425 carries file pickup. Include interface broadcasts when validating discovery.

[Official download](https://www.51nwt.com/down.htm) · [Vendor interoperability notes](https://www.51nwt.com/help/g2.htm) · [Vendor group guide](https://www.51nwt.com/help/g4.htm) · [IP Messenger protocol](https://github.com/shirouzu/ipmsg/blob/master/prot-eng.txt)

## July 2026 research and design

> **Status: paused, design only.** Decisions #194–#196 define this isolated compatibility approach. Decision #199 pauses implementation and scheduling because protocol research and VM validation are substantial. No compatibility code should be added until the product decision is reopened.

The [Chinese design](../nwt-compat-design.md) is the canonical research record, including packet evidence and unresolved product choices. This document translates the intended current architecture and resumption criteria.

## 1. Goal

Allow a Teahouse client, after explicit local configuration, to discover and exchange basic private text messages with Neiwangtong/IP Messenger-style peers on an internal network. Compatibility must not change Teahouse identity, its UTF-8 JSON protocol, normal discovery ports, group semantics, or file-transfer data plane.

The primary product remains Teahouse-to-Teahouse communication. Compatibility peers appear as a distinct capability-limited class.

## 2. Research basis

The design uses:

- the IP Messenger text-frame format and command options;
- reference behavior from local IP Messenger/iptux sources;
- observed Neiwangtong UDP behavior on port 2425;
- packet-level tests for discovery, presence, text encoding, acknowledgements, and attachment declarations;
- explicit gaps where real VM captures are still required.

Observed compatibility behavior must be treated as implementation evidence. Assumptions that have not been reproduced in a VM stay marked unresolved in the canonical design.

## 3. Design principles

1. **Explicit opt-in:** default off. The user enables compatibility and supplies target IP/CIDR ranges.
2. **Strict isolation:** separate socket, codec, service, configuration, identity mapping, and renderer projection.
3. **Capability downgrade:** expose only operations proved safe and interoperable for the selected peer.
4. **No main-protocol leakage:** never pass compatibility frames through Teahouse `UdpChannel` or JSON codec.
5. **No automatic LAN-wide scanning:** configured ranges only, with rate limits and visible status.
6. **Bounded untrusted input:** strict lengths, command/option allowlists, source checks, rate limits, and safe encoding conversion.
7. **Progressive delivery:** text discovery/messaging first; file/image experiments only after a verified TCP pull loop.

## 4. Scope

### 4.1 Stable first release

- Enable/disable compatibility mode locally.
- Bind a separate UDP socket, normally port 2425.
- Probe manually entered IPs and explicit CIDRs.
- Parse and emit a bounded IP Messenger subset for entry, answer, exit, private text, and send acknowledgement.
- Decode common GBK/UTF-8 fields safely.
- Display compatibility contacts in a dedicated section with badge, IP/port, hostname/nickname, and online state.
- Open a capability-limited private conversation.
- Send/receive plain text and expose accurate delivery/failure state.
- Persist a local mapping and minimal history without merging the peer into a Teahouse Node ID.

### 4.2 Mapped but disabled by default

- Experimental IP Messenger attachment announcements.
- Clipboard/image attachment options after verified byte retrieval.
- Window nudge or Neiwangtong-specific private commands only after capture-based identification.

### 4.3 Excluded

- Compatibility groups, Teahouse group roles, mentions, PK, media recall, stickers, cabinet, updater, organization metadata, avatars, and offline Teahouse queue semantics.
- Transparent identity merge between a compatibility peer and a Teahouse peer at the same IP.
- Unconfigured network scanning or Internet relay.
- Replacing the Teahouse protocol with IP Messenger.
- Claiming broad FeiQ/Neiwangtong compatibility from the IP Messenger subset alone.

## 5. IP Messenger subset

### 5.1 Frame model

A compatibility UDP packet follows the bounded text structure:

```text
version:packetNo:user:host:command:body
```

The parser splits only the required prefix fields and treats remaining bytes according to the command/encoding flags. It must preserve raw bounded evidence for diagnostics without logging private message text.

All numeric fields are parsed as bounded integers. User/host/body lengths are capped before decoding. Embedded NUL and malformed multibyte sequences follow an explicit replacement/rejection policy.

### 5.2 Command subset

The initial allowlist maps these IP Messenger concepts:

| Concept | Compatibility behavior |
|---|---|
| Entry (`BR_ENTRY`) | Add/probe an online compatibility peer |
| Answer entry (`ANSENTRY`) | Return bounded local compatibility identity |
| Exit (`BR_EXIT`) | Mark compatibility peer offline |
| Send message (`SENDMSG`) | Plain private text only |
| Send check / receive message | Acknowledgement when requested |
| UTF-8 option | Prefer UTF-8 when the peer advertises it |
| Absence / nickname-related fields | Project only evidence-backed display state |

Unknown commands and unsupported options are ignored without an error reply. Compatibility messages never enter the Teahouse envelope/ACK path.

### 5.3 Attachments

Attachment metadata may use IP Messenger file-attachment option fields. Any implementation must validate entry count, IDs, names, sizes, times, attributes, separators, and path safety before showing UI.

The standard TCP `GETFILEDATA` request/response must be completed and tested against target Neiwangtong versions before enabling file/image actions. Until then, attachment declarations can be captured in bounded diagnostic metadata and hidden from ordinary users.

### 5.4 Capability projection

Every conversation receives an explicit capability object. A compatibility conversation starts with:

| Capability | Value |
|---|---|
| Private text | Enabled after handshake |
| Reliable send status | Only if the selected command/options support acknowledgement |
| Offline queue | Disabled |
| Image/file | Disabled until verified attachment phase |
| Group/mention/roles | Disabled |
| Recall/forward/sticker/PK/nudge | Disabled unless separately mapped and approved |
| Cabinet/update/avatar | Disabled |

Renderer actions derive from this object instead of checking peer type throughout the component tree.

## 6. Encoding

- Keep raw packet bytes until command/options determine decoding.
- Prefer validated UTF-8 when the peer advertises the UTF-8 option.
- Use a precisely pinned pure-JavaScript GBK decoder if evidence requires it; check Node 16 compatibility and package size first.
- Bound input before decoding and use a deterministic replacement policy.
- Encode outgoing nickname/hostname/text according to the peer's observed/negotiated capability.
- Do not write raw private body bytes or decoded text to logs.

Adding an encoding dependency requires the normal exact-version and no-native-module review.

## 7. Proposed modules

```text
src/main/net/compat/
├─ ipmsg-codec.ts        # Byte parser/encoder and exact command allowlist
├─ compat-udp.ts         # Separate 2425 UDP socket and source/rate controls
├─ compat-discovery.ts   # Entry/answer/exit and configured scans
├─ compat-messenger.ts   # Private text and acknowledgement waiters
├─ compat-registry.ts    # Compatibility endpoint identities and liveness
└─ compat-attachments.ts # Future, disabled until verified

src/main/services/
└─ compat.ts             # Orchestration and renderer projection
```

The compatibility directory remains Electron-free. Main assembly owns lifecycle and IPC wiring. Existing `net/`, `store/`, and Teahouse services remain unchanged except for a clearly bounded parallel projection/event route.

## 8. Identity, configuration, and storage

### 8.1 Configuration

Proposed local settings:

```jsonc
{
  "compat": {
    "enabled": false,
    "udpPort": 2425,
    "ranges": ["10.1.0.0/24"],
    "manualPeers": ["10.2.0.8"],
    "experimentalAttachments": false
  }
}
```

Port conflict disables only compatibility mode and reports status in Settings. It must not disrupt Teahouse UDP 17878/TCP 17879.

### 8.2 Peer identity

Without a stable remote Node ID, a compatibility peer uses a namespaced local key derived from bounded endpoint and observed identity data. The design must define how DHCP/IP reuse affects old history before implementation. A compatibility key can never equal or alias a Teahouse Node ID automatically.

### 8.3 Storage

Persist minimal compatibility peer/contact/conversation information with a clear type discriminator. Message records may reuse general history structures only if service/repository contracts prevent them from entering Teahouse retry, group, recall, file, or capability paths.

Any database migration is append-only and requires import/export policy plus Electron-ABI self-test coverage.

## 9. UI design

### 9.1 Settings

Network Settings opens with a Client interoperability section:

- an off-by-default **Neiwangtong compatibility** switch with Off/On/Checking states;
- concise discovery copy and inline client/port/save failure feedback with Check again;
- when native support exists, a collapsed Protocol options details control offering the native protocol or IP Messenger/FeiQ interoperability. While active, the copy warns that changing protocol briefly disconnects compatibility sessions.

The wizard asks only once. No second switch appears in General, Chat, conversations or Contacts. Experimental attachments remain hidden until the TCP phase is accepted.

### 9.2 Contacts and conversations

Compatibility peers appear behind a conditional “Neiwangtong contacts” entry when the feature is running, selected, or already has contacts. A row shows display nickname/hostname, `Neiwangtong · IP:port`, status dot, and a small outline badge. Offline rows are gray.

The contacts page is an address book with online count and one quiet Network settings link; it never duplicates enablement or protocol controls. A simplified profile shows only reliable fields. The chat header retains the badge and IP. Unsupported composer actions are hidden through conversation capabilities, with a concise explanation when needed. Compatibility sessions never show cabinet, group, recall, game, sticker, avatar, update, or organization actions.

## 10. Presence and reliability

- Probe only configured manual peers/ranges.
- Apply jitter and bounded scan rate.
- Use evidence-backed entry/answer behavior and conservative liveness expiry.
- Bind acknowledgements to expected source endpoint and packet number.
- Keep retries bounded.
- Do not place compatibility messages into the Teahouse seven-day offline queue. Show failure and offer explicit retry when the peer is unavailable.
- Treat endpoint identity changes conservatively and avoid silently attaching new traffic to historical identity.

## 11. Security boundaries

- Separate socket prevents text compatibility packets from reaching the JSON codec.
- Exact command and option allowlist; bounded field lengths and packet sizes.
- Per-source rate limits and a total inbound queue budget.
- No broadcast/scan outside explicitly configured targets.
- Message bodies omitted from logs; raw packet capture requires explicit diagnostic action and redaction.
- Attachment names/paths use the same traversal and destination rules as Teahouse files.
- File retrieval remains disabled until authorization, size, connection timeout, stream, and hash/terminal-state behavior is designed and tested.
- Compatibility cannot gain access to file cabinet, updater, managed avatar/media schemes, or Teahouse group metadata.

## 12. Dependency policy

The protocol adapter should use Node 16 built-ins wherever possible. Any GBK decoder must be pure JavaScript, exact-pinned, offline at runtime, license-reviewed, and tested with malformed/boundary input. No additional native module is allowed.

## 13. Test plan

### 13.1 Unit tests

- Parse/encode every allowed command and option combination.
- Reject or ignore malformed version, packet number, command, lengths, NUL, separators, and unknown commands.
- UTF-8/GBK valid, invalid, truncated, and boundary sequences.
- Identity key normalization and endpoint-change rules.
- Capability projection and action hiding.
- Range validation and scan-rate scheduling.
- ACK source/packet binding, retry, timeout, and duplicate receipt.
- Attachment declaration fuzz cases before any experimental UI.

### 13.2 Loopback integration

Bind only `127.0.0.1` with explicit ports and no broadcast target. Run entry/answer, text/ACK, duplicate, timeout, exit, port-conflict isolation, and lifecycle restart. Tests must never scan or broadcast to the real LAN.

### 13.3 VM validation

Required before release:

- target Neiwangtong versions on Windows VMs;
- Chinese nickname/text across UTF-8/GBK observations;
- discovery and direct configured probing;
- acknowledgement/delivery semantics;
- app restart, DHCP/IP change, duplicate identities, port conflict;
- packet captures tied to findings;
- later, the exact attachment TCP pull loop and cancellation/timeout behavior.

## 14. Delivery phases

| Phase | Delivery gate |
|---|---|
| A | Isolated codec/socket with evidence-backed unit and loopback tests |
| B | Settings, configured scan, registry, distinct contact projection |
| C | Capability-limited private text and acknowledgements |
| D | Experimental file/image only after verified TCP retrieval and user approval |
| E | Further private commands only after packet evidence and product review |

Each phase requires canonical document updates, a new decision, tests, the repository version increment, and the standard five checks.

## 15. Decisions required before resuming

The user must reopen and decide at least:

- which exact Neiwangtong versions are in scope;
- the intended environment/VM matrix and acceptance captures;
- how compatibility identity behaves under IP reuse and hostname/nickname change;
- whether text-only delivery has sufficient product value;
- whether an encoding dependency is acceptable;
- whether attachment work is required and which file/image operations are acceptable;
- release labeling that accurately describes a tested subset.

Until those choices are explicit, implementation remains paused.

## 16. Change record

- **2026-08-10, decision #285:** added the English current-state translation and preserved the #199 pause. No compatibility implementation, protocol, dependency, setting, or UI behavior changed.
