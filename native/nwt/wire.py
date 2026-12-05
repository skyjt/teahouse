"""Classic 3.4.3055 contact, chat and group messages used by the desktop endpoint."""

import json
import re
import socket
import struct
import time
import uuid
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape

ID = re.compile(r"[0-9a-fA-F]{32}\Z")
MAX_TEXT = 4096
# Stock faces identified in both directions with the 3.4.3055 picker.
STOCK_FACES = {"1251": "😀", "1288": "😍", "1297": "👍", "1319": "🍎"}
FACE_IDS = {value: key for key, value in STOCK_FACES.items()}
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
    data[95:111] = instance.encode("ascii")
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


def profile(nick, corp, tcp_port=0):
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
    info = fields(
        CORP_ID=corp,
        CORP_TIME=int(time.time()),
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
        STATUS=0, ACTIVE_SEND=1, ONLINE_POPUP=0, HIDE_IP=0, COLOR_NAME=0, SORT_NAME=0, DECORATE_NAME=0
    )
    net = fields(
        FILE_TRAN_TCP_PORT=socket.htons(tcp_port),
        FILE_TRAN_ENET_PORT=0,
        FOLDER_TRAN_TCP_PORT=0,
        FOLDER_TRAN_ENET_PORT=0,
        FILE_TRAN_TCP_REVERSE_PORT=0,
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
    if not any(char in text for char in FACE_IDS):
        return plain
    parts = []
    start = 0
    for i, char in enumerate(text):
        if char in FACE_IDS:
            if start < i:
                parts.append({"txt": {"t": "normal", "v": text[start:i]}})
            parts.append({"img": {"t": "feihu", "v": FACE_IDS[char]}})
            start = i + 1
    if start < len(text):
        parts.append({"txt": {"t": "normal", "v": text[start:]}})
    # Large emoji-only pastes can exceed the native frame limit when expanded as XML.
    return parts if len(parts) <= 128 else plain


def text_doc(text, number, gid=None, receipt=False):
    inner = {
        "app": "shiyeline",
        "dt": [{"txt": {"t": "normal", "v": text}}] if receipt else fragments(text),
        "ft": {"b": "0", "c": "0x000000", "i": "0", "n": "微软雅黑", "s": "9", "u": "0"},
        "id": uuid.uuid4().hex,
        "type": "8" if receipt else "0",
        "ver": "6.0",
    }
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


def read_text(root):
    value = root.findtext("MSG", "")
    try:
        inner = json.loads(value)
    except (ValueError, RecursionError):
        return "unsupported", ""
    if not isinstance(inner, dict) or inner.get("app") != "shiyeline":
        return "unsupported", ""
    kind = str(inner.get("type", ""))
    if kind not in ("0", "1"):
        return ("receipt" if kind == "8" else "unsupported"), ""
    items = inner.get("dt")
    if not isinstance(items, list) or not items or len(items) > 256:
        return "unsupported", ""
    parts = []
    unsupported = False
    for entry in items:
        picture = entry.get("img") if isinstance(entry, dict) else None
        if (
            isinstance(picture, dict)
            and picture.get("t") == "feihu"
            and isinstance(picture.get("v"), str)
            and picture["v"] in STOCK_FACES
        ):
            parts.append(STOCK_FACES[picture["v"]])
            continue
        frag = entry.get("txt") if isinstance(entry, dict) else None
        if not isinstance(frag, dict) or not isinstance(frag.get("v"), str) or frag.get("t") != "normal":
            unsupported = True
            continue
        parts.append(frag["v"])
    text = "".join(parts)
    if not text.strip() or len(text) > MAX_TEXT:
        return "unsupported", ""
    if unsupported:
        return "unsupported", text
    return ("requested" if kind == "1" else "text"), text


def message_number(root):
    value = root.findtext("MSG_ID", "")
    return value if re.fullmatch(r"[0-9]{1,20}", value) and 0 < int(value) < 2**64 else None
