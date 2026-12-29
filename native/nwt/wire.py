"""Classic 3.4.3055 contact, chat and group messages used by the desktop endpoint."""

import json
import re
import socket
import struct
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape

ID = re.compile(r"[0-9a-fA-F]{32}\Z")
PROBE_INSTANCE = slice(95, 111)
MAX_TEXT = 4096
IMAGE_REF = re.compile(r"([1-9][0-9]{0,19})\|([0-9a-fA-F]{32})\Z")
# Classic's shipped palettes refer to local artwork by ID or bare filename, with no file server.
_catalog = json.loads(Path(__file__).with_name("stock-faces.json").read_text(encoding="utf-8"))
STOCK_FACES = {}
FACE_IDS = {}
for _face in _catalog["original"] + _catalog["bus"]:
    _wire_id = _face.get("id", _face["file"])
    STOCK_FACES[_face["file"]] = STOCK_FACES[_wire_id] = _face["text"]
    FACE_IDS[_face["text"]] = _wire_id
# Some compositions share a leading pictograph, e.g. 👋 and 👋[欢迎].
_FACE_TOKEN = re.compile("|".join(re.escape(t) for t in sorted(FACE_IDS, key=len, reverse=True)))
TAGS = {
    1000: "X_HANDSHARK",
    1003: "X_CHANGE_INFO",
    1004: "X_SEND_MSG",
    1005: "X_SEND_MSG_ACK",
    1007: "X_SEND_FLASH_SCREEN",
    1009: "X_SEND_FILE",
    1010: "X_OPERATE_SEND_FILE",
    1011: "X_OPERATE_RECV_FILE",
    1013: "X_SEND_FOLDER",
    1016: "X_HEARTBEAT",
    1017: "X_QUIT",
    1018: "X_READY",
    3000: "X_QGROUP_INVITE",
    3001: "X_QGROUP_INVITE_RSP",
    3002: "X_QGROUP_PUSH_INFO",
    3003: "X_QGROUP_PUSH_USER",
    3004: "X_QGROUP_REQ_INFO",
    3005: "X_QGROUP_REQ_INFO_RSP",
    3006: "X_QGROUP_REQ_USER",
    3007: "X_QGROUP_REQ_USER_RSP",
    3008: "X_QGROUP_DISMISS",
    3009: "X_QGROUP_EXIT",
    3010: "X_QGROUP_KICK",
    3011: "X_QGROUP_SEND_MSG",
}


def valid_id(value):
    return isinstance(value, str) and ID.fullmatch(value) is not None


def user_face(element):
    """Classic advertises the file resource ID on USER_FACE and its MD5 as the text."""
    if element is not None:
        fid = element.get("id", "")
        digest = (element.text or "").strip()
        if re.fullmatch(r"[1-9][0-9]{0,19}", fid) and int(fid) < 2**64 and valid_id(digest):
            return int(fid), digest.lower()
    return None


def active_send(root):
    """A partial profile change can omit ACTIVE_SEND. Only a single explicit 1 opts in."""
    flags = root.findall("INFO/ACTIVE_SEND") + root.findall("ACTIVE_SEND")
    if not flags:
        return None
    return len(flags) == 1 and len(flags[0]) == 0 and flags[0].text == "1"


def fields(**values):
    return "".join("<{0}>{1}</{0}>".format(k, escape(str(v))) for k, v in values.items())


def doc(tag, body=""):
    return '<%s docver="1">%s</%s>' % (tag, body, tag) if body else '<%s docver="1" />' % tag


def probe(kind, uid, instance, broadcast, discovery_port=9011, enet_port=9012):
    data = bytearray(304)
    struct.pack_into("!IIII", data, 0, 304, kind, 1, 0x5FC1D8EC)
    data[20:24] = socket.inet_aton(broadcast)
    struct.pack_into("!HHH", data, 24, discovery_port, enet_port, enet_port)
    data[30:62] = uid.encode("ascii")
    data[PROBE_INSTANCE] = instance.encode("ascii")
    struct.pack_into("!I", data, 160, 500)
    data[164:168] = bytes.fromhex("00c00700")
    return bytes(data)


def read_probe(data):
    if len(data) != 304:
        return None
    total, kind, version, magic = struct.unpack_from("!4I", data)
    uid = data[30:62].decode("ascii", "replace")
    ports = struct.unpack_from("!3H", data, 24)
    if (total, version, magic) != (304, 1, 0x5FC1D8EC) or kind not in (1, 2, 4) or data[62] != 0:
        return None
    if not valid_id(uid) or not all(ports):
        return None
    return kind, uid.lower(), ports


def profile_info(nick, allow_direct):
    info = fields(
        NAME=nick,
        GROUP="Default",
        CORPORATION="",
        DEPARTMENT="",
        SEX=0,
        POST="",
        TEL="",
        MOBILE="",
        EMAIL="",
        SIGN="",
        SYS_FACE=0,
    )
    info += '<USER_FACE id="0"></USER_FACE>' + fields(
        STATUS=0, ACTIVE_SEND=int(allow_direct), ONLINE_POPUP=0, HIDE_IP=0, COLOR_NAME=0, SORT_NAME=0, DECORATE_NAME=0
    )
    return info


def profile(nick, corp, tcp_port=0, reverse_port=0, allow_direct=False):
    features = fields(
        MAJOR=3,
        MINOR=4,
        BUILD=3055,
        APP=1,
        MSG="2:1",
        FILE_TRAN=1 if tcp_port else "",
        FOLDER_TRAN="",
        REMOTE_ASSISTANCE="",
        FILE_SHARE="",
        QGROUP="2:1",
        QGROUP_MSG="2:1",
        QGROUP_FILE="",
        QGROUP_FOLDER="",
        OFFLINE_MSG="",
        OFFLINE_FILE="",
        LAN_UPDATE="",
        HIDE_RECORD="",
    )
    info = fields(CORP_ID=corp, CORP_TIME=int(time.time())) + profile_info(nick, allow_direct)
    net = fields(
        FILE_TRAN_TCP_PORT=socket.htons(tcp_port),
        FILE_TRAN_ENET_PORT=0,
        FOLDER_TRAN_TCP_PORT=0,
        FOLDER_TRAN_ENET_PORT=0,
        FILE_TRAN_TCP_REVERSE_PORT=socket.htons(reverse_port),
        FILE_TRAN_ENET_REVERSE_PORT=0,
        FOLDER_TRAN_TCP_REVERSE_PORT=0,
        FOLDER_TRAN_ENET_REVERSE_PORT=0,
        LAN_UPDATE_HTTP_PORT=0,
    )
    return doc(
        "X_HANDSHARK",
        "<FEATURE>" + features + "</FEATURE><INFO>" + info + "</INFO><NET>" + net + "</NET>",
    )


def parse_doc(cmd, data):
    if cmd not in TAGS or len(data) > 65528 or b"<!" in data:
        return None
    try:
        text = data.decode("utf-8", "strict").rstrip("\0")
        # The official group template closes this field with a different spelling.
        text = text.replace("</GROUP_INFO_VER>", "</QGROUP_INFO_VER>").replace("&nbsp;", " ")
        root = ET.fromstring(text)
    except (UnicodeError, ET.ParseError, ValueError):
        return None
    if root.tag != TAGS[cmd] or len(list(root.iter())) > 600:
        return None
    return root


def fragments(text):
    plain = [{"txt": {"t": "normal", "v": text}}]
    parts = []
    start = 0
    for match in _FACE_TOKEN.finditer(text):
        if start < match.start():
            parts.append({"txt": {"t": "normal", "v": text[start:match.start()]}})
        parts.append({"img": {"t": "feihu", "v": FACE_IDS[match.group()]}})
        start = match.end()
        # Leave oversized emoji-only pastes as plain text within Classic's frame budget.
        if len(parts) > 128:
            return plain
    if not parts:
        return plain
    if start < len(text):
        parts.append({"txt": {"t": "normal", "v": text[start:]}})
    return parts if len(parts) <= 128 else plain


def text_doc(text, number, gid=None, receipt=False, image=None):
    inner = {
        "app": "shiyeline",
        "dt": [{"txt": {"t": "normal", "v": text}}] if receipt else fragments(text),
        "ft": {"b": "0", "c": "0x000000", "i": "0", "n": "微软雅黑", "s": "9", "u": "0"},
        "id": uuid.uuid4().hex,
        "type": "8" if receipt else "0",
        "ver": "6.0",
    }
    if image:
        fid, digest = image
        inner["dt"] = [{"img": {"t": "feihu", "v": "%d|%s" % (fid, digest)}}]
    if receipt:
        inner["ft"] = {"s": "10"}
    if gid:
        body = fields(
            QGROUP_ID=gid,
            MSG_ID=number,
            MSG=json.dumps(inner, ensure_ascii=False, separators=(",", ":")),
            HIDE_RECORD=0,
        )
        return doc("X_QGROUP_SEND_MSG", body)
    # Format only JSON structure. A global replacement also rewrites JSON inside SQL literals.
    pretty = json.dumps(inner, ensure_ascii=False, indent=3, separators=(",", " : ")) + "\n"
    body = (
        fields(MSG_ID=number, RECEIPT=0)
        + "<MSG>"
        + escape(pretty, {'"': "&quot;", " ": "&nbsp;"})
        + "</MSG>"
    )
    return doc("X_SEND_MSG", body + fields(MSG_TIME=0, OFFLINE=0, HIDE_RECORD=0))


# Classic 3.4.3055 uses the short fragment names txt / img / fmt / lnk.
# Keep the long spellings too. Never search arbitrary metadata for web addresses.
LINK_KEYS = ("href", "url", "lnk", "link", "hyperlink")
LINK_FIELDS = LINK_KEYS + ("target",)
WEB_URL = re.compile(r'https?://[^\s<>"，。！？；：、]+', re.I)


def web_address(value, explicit_link):
    """Return a visible address, not markup or a replacement for the sender's URL."""
    if not isinstance(value, str):
        return None
    address = value.strip()
    if not address or re.search(r'[\s\x00-\x1f\x7f<>"\\]', address):
        return None
    explicit = address.lower().startswith(("https://", "http://"))
    try:
        parsed = urlsplit(address if explicit else "//" + address)
        if not parsed.hostname or parsed.port == 0:
            return None
        if explicit:
            return value
        # Bare domains and intranet addresses remain plain text, with no guessed scheme.
        host = parsed.hostname
        if parsed.username is not None or parsed.netloc.endswith(":"):
            return None
        if ":" not in host:
            labels = host.split(".")
            if any(not re.fullmatch(r"[^\W_](?:[\w-]{0,61}[^\W_])?", label) for label in labels):
                return None
            # Only a link field may use a single LAN hostname plus a numeric port.
            # Never reinterpret a non-web scheme as such a hostname.
            if len(labels) == 1 and host != "localhost":
                if not explicit_link or parsed.port is None or host in (
                    "http", "https", "file", "javascript", "vbscript", "data", "mailto", "tel", "ftp", "smb"
                ):
                    return None
        return value
    except ValueError:
        # Malformed IPv6 addresses and ports must not break the session.
        pass
    return None


def link_target(fragment, explicit_link):
    # A target field takes precedence over any label in v. Only unwrap the fragment
    # and its immediate value object, never embedded file, image or recall records.
    for _ in range(2):
        if not isinstance(fragment, dict):
            break
        key = next((key for key in LINK_FIELDS if key in fragment), "v")
        explicit_link = explicit_link or key in LINK_KEYS or fragment.get("t") in LINK_KEYS
        fragment = fragment.get(key)
    return web_address(fragment, explicit_link)


def text_fragment(entry):
    """Return (display text, standalone link), with None reserved for unknown content."""
    if not isinstance(entry, dict) or any(k in entry for k in ("img", "file", "file2", "retrieve")):
        return None, False
    for key in LINK_KEYS:
        if key in entry:
            return link_target(entry[key], True), True
    frag = entry.get("txt", entry.get("text"))
    if isinstance(frag, str):
        return frag, False
    if isinstance(frag, dict):
        value = frag.get("v")
        if (frag.get("t", "normal") in ("normal", "compatible", "sys", "md")
                and isinstance(value, str) and not any(k in frag for k in LINK_FIELDS)):
            return value, False
        return link_target(frag, False), True
    if "fmt" in entry:
        fmt = entry["fmt"]
        if isinstance(fmt, dict):
            fmt = fmt.get("t") or fmt.get("v")
        # Formatting is local to this run. It must not cause a failure reply for a readable message.
        return ("\n" if fmt in ("nl", "br", "\n") else ""), False
    if "nl" in entry or "br" in entry:
        return "\n", False
    return None, False


def text_part(text, links):
    part = {"kind": "text", "text": text}
    # Preserve clickable boundaries without inserting separators into the message.
    # Coordinates count Unicode code points in this bubble, not bytes or UTF-16 units.
    if links and links != [[0, len(text)]]:
        part["linkRanges"] = links
    return part


def read_content(root):
    """Keep the wire message as one unit and preserve the order of its display parts."""
    unsupported = [{"kind": "unavailable"}]
    try:
        inner = json.loads(root.findtext("MSG", ""))
    except (ValueError, RecursionError):
        return "unsupported", unsupported
    if not isinstance(inner, dict) or inner.get("app") != "shiyeline":
        return "unsupported", unsupported
    kind = str(inner.get("type", ""))
    if kind == "8":
        return "receipt", []
    items = inner.get("dt")
    if not isinstance(items, list) or not 1 <= len(items) <= 256:
        return "unsupported", unsupported
    if kind == "4":
        for item in items:
            request = item.get("retrieve") if isinstance(item, dict) else None
            if isinstance(request, dict) and valid_id(request.get("v")):
                return "recall", []
    if kind not in ("0", "1"):
        return "unsupported", unsupported
    parts = []
    text = ""
    links = []
    total_text = 0
    truncation = None
    for entry in items:
        pic = entry.get("img") if isinstance(entry, dict) else None
        if isinstance(pic, dict) and pic.get("t") == "feihu" and isinstance(pic.get("v"), str):
            value, is_link = STOCK_FACES.get(pic["v"]), False
        else:
            value, is_link = text_fragment(entry)
        if value is not None:
            if not value or truncation is not None:
                continue
            remaining = MAX_TEXT - total_text
            if len(value) <= remaining:
                # Classic can mark SQL columns, numbers and addresses as links too.
                # Bare names stay plain text. Only explicit web URLs need range hints.
                if is_link and value.lstrip().lower().startswith(("http://", "https://")):
                    links.append([len(text), len(text) + len(value)])
                text += value
                total_text += len(value)
                continue
            # Check across adjacent text runs too: a URL can span several txt fragments.
            if not is_link:
                end = len(text) + remaining
                run = text + value
                for match in WEB_URL.finditer(run, links[-1][1] if links else 0):
                    if match.start() < end < match.end():
                        end = match.start()
                        break
                text = run[:end]
            if text:
                parts.append(text_part(text, links))
            text, links = "", []
            truncation = len(parts)
            parts.append({"kind": "unavailable"})
            continue
        if text:
            parts.append(text_part(text, links))
            text, links = "", []
        match = (
            IMAGE_REF.fullmatch(pic["v"])
            if isinstance(pic, dict) and pic.get("t") == "feihu" and isinstance(pic.get("v"), str)
            else None
        )
        if match and int(match[1]) < 2**64:
            parts.append({"kind": "image", "fileId": int(match[1]), "key": match[2].lower()})
        else:
            parts.append({"kind": "unavailable", "image": isinstance(pic, dict)})
    if text:
        parts.append(text_part(text, links))
    # A truncation marker can be the only extra part. Preserve the actual media
    # instead of causing the desktop to discard the whole oversized parts array.
    if len(parts) > 256 and truncation is not None:
        del parts[truncation]
    if not parts:
        return "unsupported", unsupported
    return ("requested" if kind == "1" else "text"), parts


def message_number(root):
    value = root.findtext("MSG_ID", "")
    return value if re.fullmatch(r"[0-9]{1,20}", value) and 0 < int(value) < 2**64 else None
