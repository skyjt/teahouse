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
    pretty = json.dumps(inner, ensure_ascii=False, indent=3).replace('": ', '" : ') + "\n"
    body = (
        fields(MSG_ID=number, RECEIPT=0)
        + "<MSG>"
        + escape(pretty, {'"': "&quot;", " ": "&nbsp;"})
        + "</MSG>"
    )
    return doc("X_SEND_MSG", body + fields(MSG_TIME=0, OFFLINE=0, HIDE_RECORD=0))


def web_link(entry):
    """Recover a visible web address only from a text or explicit link fragment."""
    if not isinstance(entry, dict) or "img" in entry:
        return None
    for key in ("txt", "url", "link", "href", "hyperlink"):
        if key not in entry:
            continue
        link = entry[key]
        # Use the actual address, never a display label as a disguised click target.
        if isinstance(link, dict):
            link = link.get("href") or link.get("url") or link.get("v")
        if not isinstance(link, str):
            continue
        address = link.strip()
        if not re.fullmatch(r'https?://[^\s\x00-\x1f\x7f<>"\\]+', address, re.IGNORECASE):
            continue
        try:
            parsed = urlsplit(address)
            if parsed.hostname and parsed.port != 0:
                return address
        except ValueError:
            # Malformed IPv6 addresses and ports must not break the session.
            continue
    return None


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
    if kind not in ("0", "1") or not isinstance(items, list) or not 1 <= len(items) <= 256:
        return "unsupported", unsupported
    parts = []
    text = []
    previous_link = False
    total_text = 0
    truncated = False
    for entry in items:
        frag = entry.get("txt") if isinstance(entry, dict) else None
        pic = entry.get("img") if isinstance(entry, dict) else None
        is_link = False
        if isinstance(frag, dict) and frag.get("t") == "normal" and isinstance(frag.get("v"), str):
            value = frag["v"]
        elif isinstance(pic, dict) and pic.get("t") == "feihu" and isinstance(pic.get("v"), str):
            value = STOCK_FACES.get(pic["v"])
        else:
            value = web_link(entry)
            is_link = value is not None
        if value is not None:
            # The desktop detects links in merged text. Keep adjacent words and URLs separate.
            if text and value and not value[0].isspace() and (
                (previous_link and value[0] not in "，。！？；：、")
                or (is_link and re.search(r"(?:[a-z0-9_]|https?://\S+)\Z", text[-1], re.I))
            ):
                value = " " + value
            remaining = MAX_TEXT - total_text
            # Never turn a clipped link into a different clickable address.
            kept = "" if is_link and len(value) > remaining else value[:remaining]
            if kept:
                text.append(kept)
                previous_link = is_link
                total_text += len(kept)
            if len(kept) < len(value) and not truncated:
                if text:
                    parts.append({"kind": "text", "text": "".join(text)})
                    text.clear()
                parts.append({"kind": "unavailable"})
                truncated = True
            continue
        if text:
            parts.append({"kind": "text", "text": "".join(text)})
            text.clear()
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
        parts.append({"kind": "text", "text": "".join(text)})
    if not parts:
        return "unsupported", unsupported
    return ("requested" if kind == "1" else "text"), parts


def message_number(root):
    value = root.findtext("MSG_ID", "")
    return value if re.fullmatch(r"[0-9]{1,20}", value) and 0 < int(value) < 2**64 else None
