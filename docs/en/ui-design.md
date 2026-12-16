# Teahouse UI and interaction design

> [简体中文](../ui-design.md) · **English**

| Field | Value |
|---|---|
| Current design | v2.14 · v1.0.0 Unified contacts and longer chat names |
| Date | 2026-12-16 |
| Main-window model | Three columns with Chat, Contacts, and File Cabinet tabs |
| Authority | [ui-design.md](../ui-design.md) is the canonical UI and interaction record |

## 1. Design direction

**Contextual help.** Keep names, current status and actions visible. Hover or keyboard focus reveals sending shortcuts, history navigation, contact note instructions and file destinations. Settings rows omit repeated descriptions. Keep privacy, access, offline restrictions, errors and confirmations for irreversible actions visible.

Teahouse uses the familiar structure of a stable desktop messenger, with restrained material, spacing, and feedback principles inspired by Apple platform design.

- **Mist blue** is the default accent. All three accents (Mist blue, Tea green and Graphite) support light and dark themes. Upgrades preserve the saved accent and theme. The rail, primary actions, selection and outgoing bubbles use the accent palette. A tinted background marks the selected conversation.
- **System typography:** PingFang SC, Microsoft YaHei, and Noto Sans CJK fallbacks; 14px body text.
- **Project-owned line icons:** 1.6px rounded strokes, current-color inheritance, and no emoji as system controls.
- **Local cross-platform emoji:** bundled Twemoji SVG subsets support Windows 7 and UOS without a color emoji font. Clipboard and protocol retain original UTF-8 characters.
- **Unified brand:** the teacup speech-bubble image family supplies package, window, app, and tray assets. macOS menu bar uses a monochrome template.
- **Restrained motion:** 150–220ms easing, immediate pointer-down scale around 0.97–0.98, no decorative loops, and a reduced-motion path.
- Opaque surfaces, thin borders and short shadows separate panes, inputs and overlays. Standard corner radii are 8px for controls, 12px for panels and 16px for overlays.
- `tokens.css` and `appearance.css` define the light and dark palettes. Message spacing and font zoom are independent settings.

Naive UI 2.43.2 provides standard form, search, and common action primitives through centralized Teahouse theme overrides. Navigation, chat bubbles, media/file/game cards, capture, image viewing, brand, and specialized cabinet interactions remain project components.

## 2. Main window

```text
┌──────────┬─────────────────────────┬───────────────────────────────────────┐
│ Me       │ [Search]  [+] [Filter]  │ Avatar  Name  Dept       [Find] [⋯]   │
│ Chat     │ Alex             10:24  │                                       │
│          │ Thanks             (2)  │              Send me the draft?       │
│ Contacts │ Review group      9:15  │                                       │
│          │ Sam: [Image]            │ [File] Draft.docx                     │
│ Cabinet  │ Jamie        Yesterday  │ 2.4 MB  Complete                      │
│          │ [File] Artwork.zip      │                                       │
│ Settings │                         │ [+]  Message…          [Emoji] [Send] │
└──────────┴─────────────────────────┴───────────────────────────────────────┘
```

The minimum window is 960×640 and restores its previous size and position. The main Naive UI provider uses abstract mode so `.shell` retains a complete 100% height chain at default, minimum, maximized, and restored sizes.

The regular list uses `clamp(230px, 26.77vw, 280px)`. Teahouse history uses `clamp(264px, 34vw, 352px)`. Chats and Contacts share a search field. File cabinet has its own colleague search.

After setup, the content area for an empty conversation list shows **Start your first conversation** with **Find colleagues**. With existing chats but no chat open, the content area shows a 60px brand icon, a quotation and its author. **Find colleagues** opens Contacts and **Chat history** searches all chats. The actions are hidden while searching or browsing history.

### 2.1 Navigation rail

- The rail is 62px wide on Windows and Linux and 68px wide on macOS. The active icon uses the accent color.
- Below the profile avatar, the Chat, Contacts and File cabinet icons switch tabs. Chat shows the total unread count.
- Settings stays at the bottom. Refresh appears in Contacts, when scan ranges exist or while progress is visible.
- File Cabinet switches the existing main window to its third tab and remains available before a shared directory is configured.
- Global refresh is enabled only when a scan range exists. Every activation opens a centered confirmation with an amber warning icon, range count/list, Cancel, and Start scan. During scanning, the action is disabled and shows a conic progress ring.
- Icon tooltips appear only after real pointer movement and a short delay. They do not use native `title`, arrows, or translation motion.
- Hovering the local avatar for 120ms opens one profile card connected through an invisible pointer bridge. The card prioritizes avatar/nickname, local IPv4, organization/device rows, and a low-emphasis Node ID footer.

### 2.2 Frameless desktop behavior

Main and Settings windows use an immersive frameless layout. macOS keeps native traffic-light controls. Windows and Linux draw minimize, maximize/restore, and close controls. Windows and macOS use native drag regions. Linux uses pointer capture. The macOS main window and Settings on all platforms keep a 32px drag area at the top. Full-screen overlays take precedence over these drag areas.

On Windows and Linux, the main window aligns the navigation avatar, search box, conversation title, actions and window controls in a single 64px row. The three window controls occupy the last 126px. Drag from the top 12px or a blank part of the header, avoiding the window controls and system resize borders. Double-click there to maximize or restore the window. Buttons and inputs keep their entire hit areas. Pages without a heading, such as the welcome page and contact profiles, keep a 32px drag area above the content. In narrow windows, locating a history result puts the contact name and department on separate lines.

In both regular and Neiwangtong chats, 38px list and header avatars have 9px corners. The 32px sender avatars in group messages have 8px corners. The presence dot stays outside the clipping mask.

On Windows 7 and Linux (including UOS 20), the main and Settings windows have a 1px gray inset border. It uses `#9da4ad` in light mode and `#68717d` in dark mode. Maximizing the main window hides the border. Restoring the window brings it back. The border leaves content size, dragging, resizing and clicks unchanged. On other Windows versions and macOS, only Settings uses a translucent inset border.

Settings is modal relative to the main window on Windows/Linux, with a static dim scrim. macOS uses its native shadow without the main-window scrim. Esc closes history first. In global search it clears the query, then leaves the empty field.

## 3. Conversation list

**Conversation filters.** When the search field is empty, click the funnel beside it and choose **All** (default), **Unread** or **Draft**. The button shows the active filter when you choose Unread or Draft. These two filters count visible conversations with unread messages and drafts respectively, including muted chats. A chat can count once in each filter. Hide zero counts and show 99+ above 99.

Filtering preserves the order of pinned and recent chats without opening any chat or marking messages as read. Reading the last unread message removes the row only from Unread and leaves the chat open on the right. If no chats match, **Show all chats** returns to All.

**Draft indicator.** Show Draft next to the latest message preview. Use the pencil icon when an unread badge and other flags compete for space. Keep draft contents private. Hovering over the indicator explains that quitting clears drafts.

Regular and compatible chats use two lines, a minimum height of 64px and a 38px rounded square avatar. The first line gives the 14px name all available space beside the source mark and right-aligned time. Bold names indicate the active chat and unmuted unread chats. The 16px Neiwangtong badge shows a 12px “N” in English or “通” in Chinese. Its tooltip and accessible name distinguish people from groups. The second line keeps a 13px preview. A red @ signals a mention. Draft, pin, mute and unread indicators stay on the right. Muted counts use a neutral badge. Counts above 99 display as 99+.

Local notes take precedence over nicknames. Hover over the name to see the full name and department, team, company or compatible group. If these details cannot distinguish people with the same name, show the IP address in the tooltip. Screen readers can also access this information. Existing Teahouse and Neiwangtong chats with the same contact keep separate rows, unread counts and drafts.

Pinned chats come first, with a pin icon on each row and one divider before the other chats. Each group sorts by descending recency. The current row uses the selected surface and `aria-current`. Keyboard focus retains its outline.

**Keyboard.** Down from the empty search field focuses the funnel. Left and Right change the filter, Up returns to search and Down enters the list. In the open menu, use arrow keys to move, Enter or Space to select and Esc to close. In the list, Tab or the Up and Down keys move focus between rows. Enter or Space opens the focused chat.

The context menu toggles pinning and muting. Removing a regular chat requires confirmation and allows ten seconds to undo before deleting the history and index entries. Removing a compatible chat from recent chats only hides the row.

Use **+** next to search to create a discussion group. When native Neiwangtong groups are enabled, the same button also offers **Create a Neiwangtong group**.

Decision #294: measure the context menu after rendering and clamp it within an 8px CSS viewport margin. Reposition while open on resize. Keep existing `webContents` page zoom, menu actions, and Escape priority.

## 4. Contacts

Global-search buttons explicitly stretch their column content; filenames have their own truncating text span so long names and summaries keep ellipses without horizontal overflow.

Decision #302 / OPT-30: conversation, contact/group and global-search rows use native type=button actions. Tab focuses; Enter/Space invoke the existing single-click action. Contacts show the profile, whose existing Send message button opens chat; mouse double-click still opens chat directly. Expose group expanded state, current conversation, and contact names including presence/IP. A local 2px accent-colored inset focus-visible outline preserves layout and selection styling. Keep context menus, Escape, font inheritance, truncation, reduced motion and IME/platform behavior; no additional global keyboard listeners.

```text
Neiwangtong (online/total)
Company (online/total)
  Department
    Team
      ● Online peer
      ○ Offline peer
Ungrouped
```

- The heading and each branch show online and total counts. The company, department and team levels are collapsible. Find colleagues focuses the search field.
- When both protocols discover the same Teahouse node, show one entry in Contacts and global search and count it once in the online and total figures. Prefer the Teahouse entry unless only Neiwangtong is online. Keep distinct contacts who share a name or IP address.
- Avatars are rounded squares. Built-in animal icons use 70% of the width and height to keep ears and horns visible. Custom and Neiwangtong photos fill the frame from the center. Presence dots sit near the outer edge.
- Online peers sort first. Presence dots sit on avatars. Offline peers use gray names and avatars. Duplicate names keep their IPs visible. Hover to verify details or use Tab to reveal a regular contact’s address.
- A persistent search filters notes, nickname, organization, IP, and other contexts defined by requirements.
- A single click opens the complete contact profile in the content pane. It includes avatar, note/display name, status, organization, IP, hostname, platform, last-seen time, local-note editing, and a Send message action.
- A double click opens the private chat and triggers the secondary liveness probe.
- A source badge and online count identify the Neiwangtong section above the organization tree. It starts collapsed and remembers its state during the session. Expand it to see people and group chats. Choose Manage to discover contacts or add addresses. Both directory types load 40 people at a time. Keyboard activation focuses the first new contact. Search opens a chat directly. Native Neiwangtong contacts show the custom photo published by their client, with their initial as the fallback.

## 5. Chat content

### 5.1 Header

Private chats show a presence dot on the avatar and keep offline or pending status visible in text. The name uses the local note when available, followed by department, team or company. If those labels cannot distinguish people with the same name, show the IP address. Hover over the name to check status, IP and organization. Click to open the profile and edit the local note. Opening a chat checks presence.

The magnifier searches the current chat. The **⋯** menu in a regular private chat offers the contact profile, File cabinet and, for supported peers, View screen. Groups show an avatar, name and member count. Choose **⋯ → Members** to open the member panel over the right side of the conversation.

Compatible chats keep their source mark and show a group or other distinguishing detail beside the name. Pending profile and presence checks remain visible. When an IP address is available, hover over the name to check it or use **⋯** to copy it. Groups show invitation or membership status. Joined groups offer **⋯ → View group members**.

### 5.2 Messages

- Opening a regular chat from the conversation list, Contacts, contact search, a notification, the tray or a nudge loads the latest 50 messages and scrolls to the bottom. The view follows incoming messages at the bottom. Scrolling up preserves the reading position and keeps new messages unread. Sending a message returns to the latest messages.
- Regular and compatible chats show a button in the lower right to jump to the latest message after scrolling up about one screen. With unread messages, the button appears as soon as the view is more than 24px from the bottom and shows the new message count. Muted chats use a neutral color. The button hides at the bottom of the latest page.
- In regular private and group chats, clicking a quote in a reply locates and briefly highlights the original message. Choose **Back to my place** to resume reading where you left off. If the original message was recalled, is unavailable or cannot be located, the reading position stays the same.
- If a search result or quote in a regular chat opens a section that ends before the latest messages, jumping to the latest message or sending a message in that chat loads the latest 50 in sequence. Incoming messages and status changes during the load merge by message ID. Switching chats or selecting another result takes precedence over a pending page request.
- Incoming bubbles align left, outgoing bubbles right. Solid fills and thin borders use 12px corners, reduced to 4px on the top corner facing the sender. Consecutive texts also tighten the lower corner on that side.
- Adjacent plain texts from the same sender in one chat on the same day form a run when each gap is at most two minutes. Each stays a separate bubble. Regular chats require successful texts without quotes. Compatible chats also require matching states, and incoming group messages must match the sender’s identity. Attachments, notices and states requiring attention stay separate.
- In a run of incoming group texts, show the avatar and sender above the first bubble. The rest align with it. Hover, keyboard focus or search highlighting reveals the sender beside a subsequent bubble. The private chat action remains available.
- Center successful text receipts vertically, 9px outside the left edge of the outgoing bubble. Place quoted messages on a separate line below the reply. Only the last check in a run stays visible by default. Image receipts stay beside the thumbnail. In Neiwangtong chats, center them vertically 9px to its left. A single check indicates Sent, including regular group messages. Double checks indicate Delivered in a regular private chat or Peer acknowledged in a compatible chat. Neither indicates that a person has read the message. Hover or focus a receipt to see the local time and exact status without moving the conversation. Queued messages wait for reconnect. Unconfirmed messages require manual resend. Errors keep their retry actions. File cards report transfer results.
- Compatible chats distinguish **Sent** from **Peer acknowledged**. A state change breaks the run. Pending, unconfirmed, partially sent and failed states remain individually visible.
- **Selection alignment and gesture cursor (#305):** calibrate native highlight dimensions and offsets against the OCR line bounds. A non-Shift text pointerdown clears the previous local selection before native caret placement, preventing text drag-and-drop while preserving Shift extension and double-click word selection. Dragging from text keeps a text cursor across line gaps and image blank areas until pointer release/cancel, blur or layer cleanup. Blank-area drags still pan.
- **In-image OCR (#304, superseding the separate result panel):** Recognize Text is manual on every platform and changes to Cancel while working. Completed or cached results use one transparent native text node per detected line, with a visible selection highlight; drag text to select partial/cross-line content and drag blank areas to pan. The layer follows image transforms. Support Ctrl/Cmd+C, Copy Selection (preserving the selection on pointerdown) and Copy All. Escape clears a text selection before closing the viewer. The OCR button toggles the completed text layer; image changes clear it and cancel active work. No separate text dialog.
- **Image navigation (#303):** center a 44px native Previous/Next chevron button on each side of the dark image canvas, using existing tokens and visible keyboard focus. Browse the complete local conversation history, with disabled endpoints and no wrap. Disable buttons while querying; show failures with retry while retaining the current image. Switching fits the new image inside the existing window, resets transforms/OCR display, and preserves window bounds and existing arrow-key panning. Buttons are separate from the drag stage and text layer.
- Images load bounded thumbnails near the viewport and open a validated original in Image Viewer.
- File cards show name, size, state, expiry, progress, and relevant receive/save/direct/cancel/resume actions.
- System rows remain low-emphasis and support the explicit cabinet-upload open-directory action.
- Emoji and stickers use local assets and lazy asynchronous decoding. The sticker tab offers a native multi-image import action, keeps square rows non-overlapping with vertical overflow, and enables sending in group conversations when at least one other member is online.
- Game bubbles reveal results only after local animation; notifications, list summaries, and search do not expose a hidden result early.
- Right-click menus provide context-appropriate copy, forward, recall, save, sticker, and other actions. Recall stays one row with a right-aligned monospaced countdown/reason; danger color intensifies during the final ten seconds.
- **Forwarding recipient search (issue #66)** opens with focus in search and a one-line preview beside the title. Hover to see the full message. Text can go to contacts or groups the user still belongs to. Other messages go to contacts only. Group names use literal matching. See §7.1 for contact search. Select up to 50 recipients. While forwarding, selection and dismissal are locked. If some messages succeed, the result shows progress and only the remaining recipients stay selected for retry.

### 5.3 Composer

Use **+** to the left of the message box to open message tools. Regular chats offer pictures, files, folders, screenshots, games and private-chat nudges. Compatible chats offer tools according to the protocol, chat type and peer capabilities. The smiley sits outside the message box on the right. A gray send arrow appears inside the box when the draft contains text, an emoji or an attachment. Whitespace alone keeps it hidden. An enabled arrow lights up on hover or keyboard focus. A progress indicator replaces the arrow while sending attachments. Hover over the send button or focus it to check the current shortcut.

The single-line box has fully rounded ends when there are no attachments. It matches the 36px height of the plus and smiley buttons, with a 10px gap on each side. Text uses a 16px font, a 24px line height and 6px of vertical padding on each side. The 28px send button sits 4px inside the right edge. All three buttons have 44px hit areas. With multiple lines or pending attachments, it has a 16px corner radius and the buttons align with the last line.

In regular and compatible chats, the input box, plus button and smiley float above the message list. Messages remain visible in the gaps between and below the controls while scrolling. At the end of the conversation, the last message stays above the composer as it grows to fit more lines, attachments or a quoted reply. Search results are centered in the unobstructed area.

Regular and compatible chats share **+ → Screenshot**. A capture started from a chat shows only that recipient when available. Enter sends to that chat. When sending is unavailable, Enter copies and Save remains available. A global capture defaults to copying and allows sending to a selected online recipient. Native Neiwangtong chats send inline pictures. IP Messenger / FeiQ chats send PNG attachments.

In regular and compatible chats, the text area grows with the draft. Attachments add their own height. An empty text area or a single line is 36px tall. Each additional line adds 24px up to six visible lines. Longer drafts scroll inside the text area. It shrinks as you delete text and returns to one line when you send or clear the message. The box has no manual resize control. Teahouse no longer reads or saves height preferences.

**Drafts.** Regular and compatible chats keep drafts in memory per conversation. Switching or hiding a chat preserves its draft. Quitting the app clears drafts. Whitespace alone does not count. A pending attachment in either chat type counts even without text, as does a quoted reply in a regular chat. If a text submission fails after the user switches chats, restore the text only in the original chat.

**Pending attachments.** In both chat types, attachments pasted or restored from a draft appear in order inside the message box, above the text. They stay out of chat history until you send them. Images show only a thumbnail. Click to preview and use the left and right arrow keys to move between images. Other files and images without a preview show their name and size. Remove individual items or use Select and Clear all when there are multiple attachments. Escape exits preview or selection while preserving the draft. Selection disables sending. Removing selected items only affects the local draft. Retrying skips files already submitted. The file picker, drag and drop, and screenshots keep their existing send behavior.

**Transfers and previews.** Regular file cards show progress, queue status and recovery actions as applicable. A recoverable write error offers a different save location. Canceling a group transfer preserves completed and declined results. In Image Viewer, zoom at the pointer and use PageUp and PageDown to navigate. Copy and save feedback appears briefly.

Shift+Enter inserts a line break in both chat types. By default Enter sends and Ctrl+Enter (⌘+Enter on macOS) inserts a line break. With the alternate preference, Ctrl/⌘+Enter sends and Enter inserts a line break. Composition keys stay with the IME. Shift+Enter does not confirm a mention candidate.

Capture startup failures are never silent. When the main window was visible, it returns with a dismissible seven-second top-center status containing a warning icon, an explicit reason/fallback, `role=status`, and `aria-live=assertive`. A shortcut invoked from an already hidden window uses a system notification when available and reveals the app only as a fallback. Empty sources/images, hide failures, and exceptions all direct users to system capture plus chat-box `Ctrl+V` when built-in capture remains unavailable.

On ARM64 Wayland, Electron 22 screen enumeration is bypassed before the main window hides, so capture immediately uses that visible system-capture + `Ctrl+V` fallback instead of risking a native process crash. x64 Wayland, ARM64 X11, and other platforms retain the existing flow.

Table paste inserts text into the draft and shows a compact hint with Send as image and Ignore. Pressing the configured send key sends plain text. The hint disappears after draft or conversation changes. Oversized drafts keep a persistent explanatory error. Table images with `tableText` show 28px Image and Text buttons 4px above the content. Switching to Text preserves tabs and newlines for copying. The choice only affects the local view.

Windows 7 uses a system-font `contenteditable` composer with non-editable 1.3em Twemoji atoms to preserve Sogou IME candidate positioning. Other platforms use the textarea plus `PantryEmojiBlank` mirror path. Both routes preserve UTF-16 selection mapping and ignore send-key behavior while composition is active.

### 5.4 In-chat file cabinet panel

The private-chat cabinet panel overlays a 320px right column and can coexist with the conversation. On Windows and Linux, both this panel and the group member panel open below the shared header. The cabinet panel includes the following controls.

1. peer avatar/name, current permission badge, Open in File Cabinet, and Close;
2. parent/back, breadcrumb, and refresh controls;
3. compact 36px list rows with single-click selection and double-click folder navigation;
4. in-place progress and permission-specific download/upload actions;
5. destination help on hover, keyboard focus, or drag over the panel.

It uses the same keyboard and context-menu semantics as the full cabinet tab. Opening one right-side panel closes any conflicting group/profile panel.

## 6. Search

Chats and Contacts share global search. It covers all chats regardless of the conversation filter. Clearing the query restores the previous filter. Hover over the search field or focus it to reveal the clock. When searching by name, note or pinyin initials, the first matching person is highlighted while focus stays in the field. Enter opens their regular or Neiwangtong chat and focuses the message composer. Click the clock to search all chats. Enter also searches all chats if no person matches or the Chat history or File filter is selected. An empty field opens the latest records. On a filter, Left and Right cycle through categories, Up returns to the query and Down enters results. Filters are **All**, **Contacts**, **Chat history** and **File**. Contacts includes discussion groups.

- **Contacts.** Search the complete local directory immediately, including offline users. Regular and compatible results share one ranked list and retain source marks. Nicknames and local notes match independently. Pinyin initials ignore case and spaces and accept full-width letters. Rank exact names, exact initials, name substrings, initial prefixes, contiguous initial fragments and other fields in that order. For `zs`, 张三 and a colleague with the note 赵珊 precede 张三丰.
- **Ties.** Among equal scores, recent chats come first. If a second contact has the first result’s display name and score, place one such contact next to it to compare departments and sources. Keep each distinct contact selectable and preserve the relative order of the other results.
- **Identity.** A local note takes precedence. When only the original nickname matches, include it on the second line. Organizations, groups and IPs match literal text. Hidden hostnames are excluded. Keep the matching field visible, with full organization and IP on hover. Duplicate names prioritize distinguishing organization labels, then IPs if still ambiguous. Joined regular groups match by group name. Compatible groups also match member names and rank after individual name matches.
- **Match highlighting.** Pinyin initials such as `xy` highlight the corresponding characters 晓雨 in 林晓雨. For English initials, highlight only matching first letters. Highlight literal matches in nicknames, local notes, group names and organization details. Highlight each keyword in chat previews and filenames, keeping emoji intact. Long single-line names and filenames prioritize the first match.
- **Paging and keyboard.** Show five merged contacts initially and 40 more per expansion. Changing the query resets the batch. Down from the field moves from the preselected first person to the next result. Without a preselection, Down focuses the first available result. Up and Down move focus, and Up from the first result returns to the field. Enter or Space activates the focused button. Keyboard expansion focuses the first available new contact. IME composition takes priority.
- **History and files.** Message hits are grouped by chat with counts. Open the group of hits to locate an individual record. Filename hits lead to the original record. A result must contain every space-separated term. Search after 200ms of inactivity. Pending overview requests wait while viewing Contacts alone or the history pane. Contacts stay available during loading and after errors. Retry repeats the current search. Stale results cannot replace the current query.

Group creation, invitations, member search, forwarding, mentions, File cabinet and export selection share the name matching rules. Mentioning everyone requires its own trigger. Each regular directory branch, group picker and forwarding contact list starts with 40 people.

### 6.1 In-chat history

Open the header magnifier or press Ctrl+F (⌘F on macOS) to search in the left column while keeping the chat and draft on the right. With no chat open, search all chats. Repeat the shortcut to refocus the field. Esc or **Back to list** closes history.

The scope appears inside the search field. In regular chats, use Up and Down in the scope selector to browse chats in order. Filter by type (All, Text, File or Image), sender or date. Opening filters scrolls to the controls. Collapsing them shows the applied criteria. NeiWangTong and IP Messenger search the current chat using All, Text or File. An empty query shows recent records. Results are grouped by day, newest first, with 30 per page and highlighted matches. Up and Down move focus. Activate a row to locate the original message. Regular image thumbnails open a separate preview.

In the chat history field, Enter locates the first result. Once a result is selected, Enter moves to the next and Shift+Enter to the previous one. Navigation stops at either end. IME composition takes priority.

The left header shows the result count. After a jump, it shows the current position and **Previous result** and **Next result** controls. In regular and compatible chats, the right header shows a clock icon and **History**. The result number remains available on hover and to screen readers. When the total is known, show **position / total**. Hide the **History** label at window widths of 900px or less. Next automatically loads older results at a page boundary. A successful jump scrolls the selected row into view. Changing criteria, closing history or selecting another result cancels the pending cross-page jump.

In a regular chat, following a quote from a search result hides that result’s number in the right header. In compatible chats, **Back to my place** or closing history restores the position before the first jump. Both chat types let you jump directly from history to the latest message. The button shows the new message count when there are unread messages.

## 7. Key flows

### 7.1 Create or manage a discussion group

Click **+** next to search to create a discussion group. In an existing group, choose **⋯ → Members → Add members** to invite colleagues. Group creation, invitations, forwarding and Neiwangtong groups use the same picker. The step number, destination group or message preview sits beside the title to keep search and the list aligned. Search by name, note or initials. Matching text is highlighted. When a saved name hides a matching nickname, both appear. Standard contacts also match company, department, team, IP and host name.

Only people who share a name show a department or group by default. Use an IP address if those labels are missing, identical or share a long prefix. Check the whole directory before filtering out existing group members or ineligible contacts. Keep the same details in the list and selected tags. Show other contacts' organization when hovered or focused with the keyboard. Show matching fields during search.

As in global search, if another contact has the same name and match score as the first result, show one such contact in second place. Preserve the order of the remaining results. Clearing search restores the original order.

Search and actions stay in place as results change. Show 40 entries per batch. Keep selections across queries and allow removal from the selected tags. Press Down to enter the list, Up or Down to move and Space to toggle. Tab stays inside the dialog. Preserve IME input and restore focus on dismissal. Neiwangtong groups accept up to 32 online contacts with group support. Enter in contact search does not send invitations.

The suggested group name follows the first three selections until manually edited. Management credentials are optional. The member panel shows roles and management actions. The invitation dialog shows the group name, excludes current members and limits selection to available places. Submission locks dismissal. If it fails, keep the selection and show the error by the action buttons.

Group descriptions and announcements appear below the avatar in the member panel and take no space while empty. Owners, administrators, and password-authorized members edit either field through one shared Teleport modal. Description length is capped at 200 characters and announcement length at 1,024; saving an empty value clears existing content. Password members reuse the panel password input and inline error. The modal supports backdrop, Cancel, Escape, initial textarea focus, focus restoration, and a locked busy state.

### 7.2 Receive a file

For Teahouse contacts, an ordinary offer creates a file card with Accept and Save as. Acceptance and private direct delivery use `save directory/contact name/`. Save as uses the selected directory directly. Transfer progress remains on the card. A receiver cancellation keeps resume state when supported. Expiry removes receive/resume actions and gives each side an explicit terminal label.

**Native Neiwangtong private chats**. A waiting file card shows **Deliver directly** beside Cancel when the online recipient's current session allows automatic acceptance and the file is at most 2 GiB. Groups and IP Messenger / FeiQ hide this action. The same card shows **Direct delivery requested**, then progress based on bytes transferred, then **File data sent**. Only the receiver sees **File saved** after a successful save. Active offers remain available for manual acceptance when direct delivery is unavailable.

### 7.3 Tray and notifications

Tray counts include visible conversations in Teahouse and the selected compatibility mode, even with notifications muted. With message previews disabled, group notifications show only the group name and a generic alert. Image loading, transfer progress and history imports do not trigger new notifications.

Clicking a compatibility notification opens the latest messages in its private or group chat. After a protocol switch, an older notification only brings the main window forward.

Clicking a notification opens the exact conversation. Tray unread attention uses platform-appropriate icons/badges. Notifications respect focus/visibility, mute, content privacy, mentions, and nudge rules. Linux/Windows use a local app icon.

Mark messages as read only when the window is visible and focused and the current chat shows the bottom of the latest page. Minimized, tray-hidden and unfocused windows keep messages unread. If the user is still reading older messages when focus returns, keep the unread count until the latest messages are in view.

### 7.4 First launch

The setup flow collects the minimum required local identity, then asks once: “Are any coworkers still using NeiWangTong?” Nickname, team, and file destination are saved before that final step. The compatibility control is a real off-by-default switch with inline client/port conflict guidance and manual recheck; it does not expose protocol choices. Finishing only records an explicit opt-out when no choice exists and never retries a failed enable. Interrupted or migrated profiles with a complete profile but no compatibility choice return only to that final question. After setup, Settings → Network → Client interoperability is the sole permanent switch; the wizard never becomes a second permanent control. The flow uses the same brand and form tokens as Settings and never requests an Internet account.

### 7.5 Offline messages

Sending to an offline peer creates a waiting state. Automatic retry preserves ordering when presence returns. The UI never shows delivered until ACK succeeds.

### 7.6 Peer update

About shows a compact LAN Update row with status, help tooltip, and action. It searches online peers only, requests a package only after explicit action, and does not claim installation completion. Explanatory text stays in the accessible custom tooltip to keep the card compact.

### 7.7 Shared file cabinet

Open your cabinet from the navigation rail. To visit a colleague’s cabinet, select them in File cabinet or choose **⋯ → File cabinet** in a private chat. Permission, offline state, failures, selection, transfer progress, and destination guidance remain in the current cabinet surface without adding chat media entries.

<a id="remote-view"></a>

### 7.8 Remote desktop viewing (#310, v0.58.0)

Scope follows [requirements](requirements.md#remote-view). Use an independent non-modal window with explicit per-session screen selection; main-window chat remains usable. The canonical Chinese UI section is §7.9.

#### Invitation and consent

- In a regular private chat, choose **⋯ → View screen**. Hide this action in groups. Hide it for legacy peers without `rv1`; disable with a specific reason for unavailable roles, offline peers, or busy sessions. Keep gray + “Offline” text rather than color alone.
- Clicking first opens the explanation and target confirmation; no request IPC, network traffic or card occurs before Send request. Repeated clicks on an existing session locate it without creating a new request. Each request is a local system card updated through its lifecycle, without unread increments. Changing chats never retargets the session.
- The sharer sees the viewer's local contact display name and IP, an explanation of view-only access to the selected screen, and “Choose screen” / “Decline”. Receipt alone does not enumerate or capture.
- Entering selection displays local screen thumbnails/names; the user selects a screen and explicitly starts sharing. Never silently accept the primary display. Show permission denial/cancel/failure; system dialogs remain inside the request deadline.
- Open the always-on-top consent window with `showInactive`, including when main is hidden. Keep typing focus where it is; opening consent never starts capture. Duplicate/rate-limited invitations do not open another window.

#### Viewing and persistent sharing status

| Role | Presentation and behavior |
|---|---|
| Viewer | Independent resizable, non-modal window titled Screen assistance, with peer name and IP in the toolbar. Proportional image, fit, received-pixel 100%, local pan/scroll, and End. Fit initial bounds to the work area and permit maximize. No input forwarding, OCR, saving, or recording controls. |
| Sharer | A 320×56 DIP always-on-top strip at the selected screen work-area edge, showing sharing status, viewer and Stop; full peer/IP/source details are available as a tooltip. Show connecting before active. Do not steal typing focus; do not allow minimizing away the stop entry. Close stops sharing, while chat remains usable. |

The local sharing indicator may appear in transmitted images; do not promise cross-platform window exclusion. Validate source-pointer capture and never present the viewer's pointer as the sharer's operation position.

Hiding main or selecting a different chat leaves a separate session running. Minimized viewers keep low-rate reception. Closing the assistance window or End/Stop ends immediately without another confirmation. Escape respects IME and native select interaction; elsewhere it ends the session, instead of applying the main window's hide-to-tray shortcut.

**Smoothness selector:** Auto (default), Economy (3 fps), Standard (5 fps), and Smooth (10 fps). Show “Target: N fps” separately, never as measured throughput. Changes affect subsequent requests without reconnecting; all modes share quality. Reset to Auto for each new session. A minimized viewer temporarily uses a 3 fps target.

#### State feedback and accessibility

| State | Visible feedback |
|---|---|
| requesting / awaiting-consent | Waiting for consent / incoming request, with cancel or decline |
| preparing | Preparing screen, system permission may be required; cancel available |
| connecting | Consent received, connecting; show an empty waiting area |
| active | Live image on viewer; named viewer and persistent stop on sharer |
| No refreshed frame for 2 seconds | Explicit stale-image message above the image until a new frame; terminate at protocol deadline |
| ended | Destroy the assistance window and image; retain the localized outcome and local request/start/end/duration in the corresponding chat card. A new request requires confirmation and new consent. |

Keep tokens, sequence numbers, wire fields, and stack traces out of user flows. Announce meaningful state changes accessibly without announcing every frame. Use labeled native buttons, Tab/Enter/Space, native-window focus order for consent, and IME/consumed-event-aware Escape. Reuse visual tokens and reduced-motion behavior; locally validate Chinese/English and minimum sizes; validate high DPI on target machines.

## 8. Settings and file cabinet

Bulk subnet entry (issue #10): Below the single-range scan field, an expandable “Add multiple subnets” area accepts one CIDR per line. Preview canonical additions, duplicate counts and the total address count. Identify invalid lines and disable confirmation above 20 saved ranges. “Confirm and add” only saves; per-range refresh and the existing main-window scan confirmation remain the deliberate scan actions.

### 8.1 Settings

The 640×480 frameless Settings window lists Profile, General, Appearance, Notifications, Chats & files, Network, Shortcuts and About in the sidebar. The two 18px headings align, as do the first navigation item and the first panel. A stable scrollbar gutter keeps the panel width consistent across pages. Rows are 36px tall, or 32px when the viewport height is 430px or less. Each row has a 20px line icon with a 9px gap before the 14px label. The selected row uses the accent color for both the icon and the bold label. The sidebar does not repeat avatar/nickname summary content.

| Section | Current controls |
|---|---|
| Profile | Avatar mode/crop, nickname, company, department, team |
| General | Auto-start, close behavior, language, Reset application settings |
| Appearance | Live chat preview, light/dark theme, accent color (Mist blue, Tea green or Graphite), message spacing (Compact, Standard or Relaxed), 100/110/125% font zoom, Reset appearance |
| Notifications | System notification, message-content privacy, optional sound |
| Chats & files | Save location, Allow direct file delivery (private chats only, on by default), Open File Cabinet guidance, send-key control, export/import, transfer records. Native Neiwangtong direct deliveries go into the displayed save folder itself. Manual acceptance uses a sender subfolder. |
| Network | Manual peers, CIDR ranges, per-range refresh/remove, confirmed UDP/TCP port editing, paused compatibility placeholders |
| Shortcuts | Record-style capture and show/hide bindings, conflict error, restore defaults, hide app during capture |
| About | Brand/trust statement, version, GPL license, source link, LAN update status/action, expandable runtime and attribution details |

**Settings → Appearance** follows General in the sidebar. Language remains under General. Changes to theme, accent, message spacing and font zoom take effect immediately. The live preview uses two sample messages without accessing real conversations. **Reset appearance** restores only Light, Mist blue, Standard spacing and 100% zoom. Spacing and fine rules separate settings groups. The selected navigation item uses the current accent.

Avatar mode, theme, accent, send key, file cabinet view and table view share flat buttons with a 4px gap. Only the selected button gets a tinted background. Keyboard focus stays visible. Standard buttons are 32px high. Cabinet icons use 2px strokes on a 24px grid. The send key buttons show the platform key symbols directly. The theme selector pairs sun and moon icons with Light and Dark labels and responds to the left and right arrow keys.

The Profile header indicates who can see the profile. The avatar preview is a rounded square, 56px wide or 48px in a short window. Two rows of ten animals align with the ten background colors. A check mark identifies the selected color. Initial mode shows just the colors. Presets apply immediately. Choosing a custom photo keeps the previous avatar until the user applies the crop.

Profile and group photos share a rounded square crop preview. At 125% zoom the title and hint share a row, keeping the controls in view. Drag to reposition, zoom in increments, or reset to the centered view. Output remains a square 192×192 WebP. The dialog retains validation errors and restores focus when closed.

Port inputs stay read-only until a modal explains that discovery, messaging, and file transfer require matching configurations and firewall policy. Confirmation unlocks one field, focuses/selects it, validates 1–65535 on blur, then relocks it.

### 8.2 File Cabinet tab

The third main-window tab replaces the list and content columns while preserving the rail.

The usual list width applies. On Windows and Linux, the File cabinet heading aligns with the window controls. macOS keeps a 32px drag area above the heading. Only contacts advertising `shr1` appear, online first and then by display name. Filter by local note, nickname, initials, department or IP. Offline contacts remain selectable. The content area explains unavailable access. Permissions are checked when opening the directory, without probing the full list.

**Browser content:**

- Peer header with permissions, list and grid controls, and refresh. The header is 64px high on Windows and Linux and 52px on macOS.
- 40px breadcrumb row.
- 30px details header with sortable columns.
- 40px list rows or an adaptive five-column grid.
- Bottom selection summary, Save as, Download and in-place progress. Upload availability follows permissions. Destination details appear on hover or keyboard focus.

In **My File Cabinet → Files** and a colleague’s **Details** view, click **Name** for ascending order by pinyin and number (Plan 2 before Plan 10), **Size** for largest first, or **Modified** for newest first. Click again to reverse the order. An arrow marks the active column and direction. Folders stay above files. Grid view keeps the same order. When a colleague uses an older version, sorting covers only loaded entries. The compact chat panel keeps its original layout.

Desktop file-manager semantics apply: single-click select, double-click enter, Ctrl/Cmd toggle, Shift range, arrows, Space, Enter, Backspace/Cmd+Up, F5/Cmd+R, Ctrl/Cmd+A for loaded entries, and Escape clear. The context menu contains Download, Save as, and Copy filename. Delete, rename, remote overwrite and thumbnails remain unavailable.

**My File Cabinet:** configure/open/change/stop the shared root, choose default Off/Read/Read+Upload, manage per-peer exceptions, and review the ten most recent completed incoming uploads. All changes save immediately. Invalid roots show a local inline reason.

**States:** setup guidance, empty folder, offline/unsupported/denied, first-page retry, load-more row retry that preserves loaded entries, a 5,000-entry truncation note, drag upload guidance, and explicit permission/destination explanations.

## 9. Visual tokens

Light with Mist blue is the default. Mist blue, Tea green and Graphite use primary colors `#416D9F`, `#08745E` and `#495768` in light mode, and `#86ADE0`, `#71D7B5` and `#C2CDDD` in dark mode.

Chat, Contacts, File cabinet and Settings share 18px headings with a 24px line height. Narrow chat panels use 17px headings, as do narrow File cabinet windows on Windows and Linux. Contact profiles display the name at 20px.

In both chat types, messages and the composer use 16px text with a 24px line height and normal letter spacing. Text bubbles have 16px of padding on each side. Message spacing adjusts only vertical measurements. Values below are in CSS pixels.

| Message spacing | Regular row gap | Consecutive text gap | Vertical bubble padding |
|---|---:|---:|---:|
| Compact | 8 | 3 | 5 |
| Standard (default) | 17 | 6 | 8 |
| Relaxed | 20 | 7 | 11 |

Recent chats use 14px names. Contact search, Contacts and File cabinet use 15px names. Regular names use weight 400. Selected names and unmuted unread chats use weight 700. Selected names use `--primary-hover`. Chat previews use `--text-2`. Timestamps use `--text-3`, switching to `--text-2` on hover or selection. The following table uses light Mist blue.

| Token | Light value or role |
|---|---|
| `--primary` | `#416D9F` |
| `--primary-rgb/weak/border` | `65, 109, 159` / `#EAF1F8` / `#B4C9E0` |
| `--on-primary` | `#FFFFFF` |
| `--text-1/2/3` | `#253449` / `#495E74` / `#596B80` |
| `--text-placeholder` | `#596B80` |
| `--bg-window/list/chat/input` | `#FFFFFF` / `#F5F7FA` / `#EFF3F7` / `#FFFFFF` |
| `--rail-bg/text/active` | `#243B57` / `#DFE9F7` / `#416487` |
| `--bg-pinned` | `#F0F3F8` |
| `--bubble-peer/mine` | `#FFFFFF` / `#D5E7F9` |
| `--line` | `#DCE3EB` |
| `--material-bar/panel/strong` | `#FFFFFF` / `#FFFFFF` / `#FFFFFF` |
| `--scrim` | theme-specific translucent modal backdrop |
| `--surface-hover/selected` | `#E8EEF4` / `#DCE9F6` |
| `--online/offline` | `#36788A` / `#A5B3AF` |
| `--danger/badge` | `#AC394A` / `#C73D4F` |
| `--font-xs/sm/md/lg` | 12 / 13 / 14 / 16px |
| Message spacing | See above, independent of font zoom |
| `--radius-control/panel/pill` | 8 / 12 / 999px |

With dark Mist blue, the window, list panel, chat and input backgrounds are `#171E29`, `#202A38`, `#18212B` and `#212C3A` respectively. Software rendering reduces shadow costs.

The 26px navigation rail icons and the File cabinet view share the same drawer and refresh shapes. The cabinet header uses a 22px refresh icon. Pins, muted bells and directory arrows use 16px icons.

## 10. Change record

- 2026-12-16 v2.14, application **1.0.0**. Search and Contacts show one entry per matching node across protocols. Existing chats keep separate histories and drafts. Recent chats use 14px names and show department or group details on hover.
- 2026-12-16 v2.13, application **0.87.0**. The message box shows pending attachments and uses thumbnails for images. Its height adjusts automatically and the resize handle is gone. File cabinet lists support column sorting. Windows 7 gets a gray border on the main and settings windows.
- 2026-12-16 v2.12, application **0.86.0**. The input box and side buttons float independently and default to 36px tall on one line. Double-click the top edge to restore automatic sizing. The last message and search results stay in the unobstructed area.
- 2026-12-16 v2.11, application **0.85.0**. Compatible chats now offer screenshots in the plus menu. The smiley sits outside the message box. The send arrow appears for drafts with content and lights up on hover or keyboard focus.
- 2026-12-15 v2.10, application **0.84.0**. Windows and Linux share one header row. Updated the composer, avatar shapes and receipt placement. Enter opens the highlighted contact in search results.
- 2026-12-15 v2.09, application **0.83.1**. Added a 1px gray border to the main and Settings windows on Linux. Fixed the border and maximize button sometimes failing to update after restoring the window.
- 2026-12-14 v2.08, application **0.83.0**. Added direct delivery and progress for native Neiwangtong private files, restored compatibility notifications and tray counts, and adjusted image receipts and built-in avatar spacing.
- 2026-12-14 v2.07, application **0.82.2**. Aligned recipient dialogs, reduced persistent labels and kept duplicate names distinct across the full directory.
- 2026-12-14 v2.06, application **0.82.0**. Unified recipient selection for groups, invitations and forwarding, with duplicate name details, keyboard navigation and retries.
- 2026-12-14 v2.05, application **0.81.0**. Simplified search and contacts, kept matching fields visible and fixed keyboard navigation between scopes.

- 2026-12-14 v2.04, application **0.80.0**. Simplified pinned rows, grouped sender names and added contextual receipt times.

- 2026-12-14 v2.03, application **0.79.0**. Added pending image previews, bulk removal and contextual help.

- 2026-12-14 v2.02, application **0.78.0**. Regular chats let you return to your reading position after following a quote. Regular and compatible chats share a button to jump to the latest message. While you read older messages, new messages stay unread and the button shows their count.

- 2026-12-14 v2.01, application **0.77.0**. The conversation list adds keyboard navigation and three filters called All, Unread and Draft. Regular and compatible chats show a live draft indicator. If a text submission fails after the user switches chats, only the original chat recovers the draft.

- 2026-12-14 v2.00, application **0.76.0**. Mist blue becomes the default accent. Appearance gets its own settings page with a live chat preview. Global search highlights matches. Enter steps through history results, and the chat header shows the current position.

- 2026-12-14 v1.99, application **0.75.0**. Updated accent colors, spacing, empty states and chat rows. Unified receipt grouping and line breaks. Documented combined contact ranking and history navigation across pages.

- **2026-09-16, v1.91, #308, documentation only:** record invitation, per-session selection/consent, persistent stop feedback, state/termination flows, and the proposed separate viewer. Presentation is pending; application **v0.57.0** has no such entry yet.

- **2026-09-16, proposal supplement:** describe Auto/Economy/Standard/Smooth selection, pending confirmation of default/persistence behavior. No implementation.
- **2026-08-10, v1.75, decision #285:** added the maintained English current-state UI and interaction reference plus bidirectional language navigation. Product UI language and runtime behavior remain unchanged. Repository version 0.51.0 → 0.51.1.
- **2026-08-26, v1.76, decision #286:** made capture startup failures visible through a dismissible, accessible in-app status or a system notification when the app was already hidden; Linux capture now waits for window hiding and compositor settling to avoid including the app. Repository version 0.51.1 → 0.51.2.
- **2026-08-27, v1.77, decision #287:** added an accessible sticker-import action with progress/result feedback, sized four-column sticker rows to their square items inside the fixed 200px scrolling region, and enabled saved stickers in groups when another member is online. Repository version 0.51.2 → 0.52.0.
- **2026-08-29, v1.78, decision #289:** ARM64 Wayland capture now uses the existing visible system-capture paste fallback before Electron 22 native screen enumeration and before hiding the main window. Other platform flows are unchanged. Repository version 0.53.0 → 0.53.1.
- **2026-08-31, v1.79, decision #290:** added member-panel display, edit, and clear flows for group descriptions and announcements. Both fields share one accessible Teleport text modal and the existing password-aware management path; successful saves refresh the group view immediately, while failures preserve input and show inline feedback. Repository version 0.53.1 → **0.54.0**.
- **2026-09-05, v1.80, decision #291:** PR #39 review fixes use one `GroupTextDialog`. Ordinary members reuse the group panel's existing management password when saving either field; success refreshes the group view, failure preserves input, and switching dialogs clears stale feedback. Typography, radii, and the scrim use existing tokens. Repository version 0.54.0 → **0.54.1**.
- **2026-09-05, v1.81, decision #293:** plain Escape hides only the main window. IME composition, modifiers, repeats, consumed events, dialogs, menus, and cabinet selection take precedence. First-run setup and an open settings window block hiding; use minimize if the tray is unavailable. Close preferences and global shortcuts remain intact. Repository version 0.54.2 → **0.54.3**.
- **2026-09-05, v1.82, decision #294:** keep the measured conversation menu inside the viewport through resize and existing page zoom. Repository version 0.54.3 → **0.54.4**.
- **2026-09-05, v1.83, decision #295:** isolate stale global-search responses and provide loading/failure feedback. Repository version 0.54.4 → **0.54.5**.
- **2026-09-05, v1.84, decision #301:** improve list metadata readability using the existing secondary token locally, preserving offline semantics, disabled controls, global tokens and geometry. Version **0.54.10 → 0.54.11**.
- **2026-09-05, v1.85, decision #302:** native list buttons add Tab/Enter/Space and local inset focus indicators, with expanded/current/presence semantics and existing mouse/IME/platform behavior. Version **0.54.11 → 0.54.12**.

- **2026-09-06, v1.86, decision #303:** add canvas-side conversation image navigation, disabled endpoints, request/error feedback and stable window bounds. Version **0.54.12 → 0.55.0**.

- **2026-09-06, v1.87, decision #304:** replace the separate OCR result panel with in-image native text selection, manual/cancellable recognition and cache restoration. Version **0.55.0 → 0.56.0**.

- **2026-09-06, v1.88, decision #305:** fix selection-box alignment and cross-line gesture cursor flicker. Version **0.56.0 → 0.56.1**.

- **2026-09-07, decision #306, v0.56.2:** built-in emoji retain transparent Unicode text beneath local SVGs for native selection/copy without extra line breaks; whole-message copy retains original text. The Win7 editor copies/cuts its existing logical draft selection. Linux text inputs use native insertText only for explicit NumLock-on Numpad digits or matching navigation keys, without modifiers or composition; consume events only on successful insertion. Readonly/disabled fields, NumLock-off navigation, Windows and macOS keep native behavior. No protocol, schema, IPC or dependency changes. UOS native event-chain verification remains a target-platform check.

## Decision #307: Language selection

General settings and onboarding expose “语言 / Language” with “简体中文” and “English”. Changes apply to open windows without losing input. Localize Naive UI, accessibility labels, prompts, tray and notifications; check long English labels at minimum sizes. User content stays verbatim. Native operating-system dialogs and installer chrome follow their own language settings.

- 2026-09-16, decision #310: v0.58.0 implements view-only remote assistance, independent windows, Auto (10/5/3 fps) and manual Economy/Standard/Smooth modes. Consent, one-frame backpressure, bounded deadlines, lock detection and forced window cleanup are covered by local tests. Physical target-platform permission and performance checks remain pending; this iteration is not a release.

## Earlier assistance UI review (#311, superseded by #312 for sharing window size)

Use the existing Teahouse tokens, native controls and window frame. Compact identity/rate/zoom controls leave more space for the image; narrow windows wrap controls without clipping Stop. Pending requests say Cancel. Source thumbnails scroll independently above a fixed Decline / Choose / Share action row, with visible keyboard focus and preparation feedback. The sharing window contracts to approximately 440×180 content pixels after consent, remains movable and always on top, and shows peer identity, IP, source and Stop. Long labels truncate with full tooltips. Place it on the main window display and keep resizing inside the current work area. Reuse IME-aware Escape handling including keyCode 229. No blur, continuous animation or new icon dependency.

- 2026-09-17, v1.94, #311: compact assistance UI and fixed source actions; application **0.58.1**.

## Assistance interaction refinement (#312)

Decision #312 (v0.59.0) supersedes the 440×180 sharing status: use the same opaque, frameless sharing window as a 320×56 DIP strip at the selected display work-area top-right edge. Keep identity/status and Stop visible, allow dragging, disable resizing/maximizing/minimizing after consent, and re-anchor on display metrics changes. Consent retains source selection and fixed actions. Viewers keep native frames. The initiator first sees target name/IP, view-only and consent explanation, Cancel and Send request; focus starts on Cancel, Tab stays in the dialog, IME-aware Escape cancels, and no IPC/request/history occurs before confirmation. One restrained chat card per request shows its local lifecycle, request/start/end times and actual connected duration; refusal wording respects the local role. No blur or continuous animations.

The confirmation uses the Chrome 108 native dialog focus scope. Global Escape handling recognizes open native dialogs; the dialog explicitly centers itself, and backdrop scrim tokens are defined on the pseudo-element because this Chromium baseline does not inherit root variables there.

- 2026-09-17, v1.96, #313, application **0.59.1**: place self-initiated assistance cards on the right and peer-initiated cards on the left, using the ordinary message row spacing and width constraint, capped at 340px. Status updates and history reload preserve direction. Omit delivery ticks for these lifecycle records; time separators and other system notices remain centered.

- 2026-09-17, v1.97, #314, application **0.59.2**: reuse one initiator-aligned card through request, start and end. Cap width at 260px and use ordinary mine/peer bubble colors. Two compact lines show icon/name/current status, then request time (start time once connected) and completed duration; other stages show View only. Target about 64px height at default font size, allowing wrapping for long dates, translations or enlarged text. Full request/start/end times, duration and reason remain in native hover and accessible text. Remove direction prose, the timing table and normal-session banner; keep request-failure feedback. No ticking timers or continuous animation.

## Diagnostics and feedback (#315)

Keep the seven navigation groups. Add a compact section under About, with Export diagnostics as the primary action and Copy environment info as secondary. Explain local-only export and excluded chat/file content. An unchecked Include real network addresses option applies to this window only; copied information always stays redacted. Use a native save dialog, a disabled busy action, inline accessible success/error feedback and Reveal in folder after success. Cancellation is silent. Ask for occurrence time and steps, and bundles from both sides for transfer problems. Reuse theme tokens; wrap and scroll at 640×480, without effects or a live dashboard.

- 2026-09-17: Decision #315, application **0.60.0**; diagnostics design recorded before implementation.


### PR #42 integration (decision #318, v0.61.0)

Preserves nameGXF's mention keyboard navigation, remark/nickname filtering, committed IME @ detection and mention-everyone support. Only the complete keywords 所有人 / 全体 / all / everyone expose the everyone candidate, so a short name query cannot select everyone by default. Arrow keys wrap; Enter confirms only a currently valid token. Caret/selection changes invalidate the picker, and mouse confirmation also revalidates the range without overwriting following prose. Composition keys and keyCode 229 remain native; both @ and full-width ＠ can open the picker.

Any current group member may mention everyone. Delivery remains per-member unicast excluding the sender; former members cannot send. The reserved mentions value `"@all"` marks the conversation and emphasizes notification titles while preserving mute, notification and focused-window gates. Older clients, including v0.60.3, receive the text without everyone emphasis. No new field, capability, database schema, dependency or external request. Editing the label into a different token removes the outgoing broadcast marker.

Official repository, download, issue and source links remain skyjt/teahouse; fork migration is excluded. This feature increments v0.60.3 to v0.61.0. The original PR's #308–#310 conflict with upstream decision numbers, so this integration uses #318. Twemoji SVGs are packaged as separate local assets loaded on demand, reducing inline graphics parsed by each window without raising JS/CSS budgets or changing Electron 22 / Chrome 108.

## Pending pasted attachments (Decision #319)

The composer displays a compact inline preview between toolbar and text input. Responsive one/two-column cards show a 72px image thumbnail or existing file icon, truncated filename with tooltip, size, and an always visible accessible remove button. The list scrolls within 176px. A count and Cancel all action sit above it; the existing send button shows the attachment count. Existing theme tokens, keyboard send preference, IME protection, and focus rings apply. Failed items remain with feedback; conversation changes discard pending items. No modal or added animation.

Implementation budget: the preview stays in the static App dependency graph to preserve the five-window entry contract. The App CSS budget increases from 116 to 119 KiB for the approximately 3 KiB preview styles. JS and bootstrap budgets are unchanged.
