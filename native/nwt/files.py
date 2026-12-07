"""Single-file v1 transfers. Only a locally chosen file or destination enters this module."""

import hashlib
import io
import os
import ntpath
import queue
import secrets
import socket
import stat
import struct
import tempfile
import threading
import time
from pathlib import Path
from wire import doc, fields

READ_FLAGS = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)


def packet(kind, length, *values):
    b = bytearray(length)
    struct.pack_into("!III", b, 0, length, 1, kind)
    if values:
        struct.pack_into("!" + "Q" * len(values), b, 52, *values)
    return b


def take(sock, size, deadline=None):
    data = bytearray()
    while len(data) < size:
        if deadline is not None:
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError("transfer timed out")
            sock.settimeout(min(left, 8))
        part = sock.recv(size - len(data))
        if not part:
            raise OSError("incomplete file frame")
        data.extend(part)
    return data


def frame(sock, expected, exact=0, deadline=None):
    total, ver, kind = struct.unpack("!III", take(sock, 12, deadline))
    if ver != 1 or kind != expected or not 52 <= total <= 0x80000 or (exact and total != exact):
        raise ValueError("invalid file frame")
    return take(sock, total - 12, deadline)


def offered_size(sock, fid, deadline=None):
    sock.sendall(packet(1, 500, fid))
    return read_offered_size(sock, fid, deadline)


def read_offered_size(sock, fid, deadline=None):
    key, size, _mtime = struct.unpack_from("!QQQ", frame(sock, 2, 108, deadline), 40)
    if key != fid:
        raise ValueError("different file ID")
    return size


def receive_chunks(sock, fid, size, deadline=None):
    sock.sendall(packet(3, 108, fid, 0))
    done = 0
    while done < size:
        b = frame(sock, 4, deadline=deadline)
        key, total, offset, count = struct.unpack_from("!QQQI", b, 40)
        if (
            (key, total, offset) != (fid, size, done)
            or not 0 < count <= size - done
            or count != len(b) - 88
        ):
            raise ValueError("invalid file chunk")
        done += count
        yield b[88:]


def serve_stream(sock, stream, fid, size, mtime):
    sock.sendall(packet(2, 108, fid, size, mtime))
    key, offset = struct.unpack_from("!QQ", frame(sock, 3, 108), 40)
    if key != fid or offset > size:
        raise ValueError("invalid file range")
    stream.seek(offset)
    while offset < size:
        part = stream.read(min(32768, size - offset))
        if not part:
            raise OSError("source shortened")
        b = packet(4, 100 + len(part), fid, size, offset)
        struct.pack_into("!I", b, 76, len(part))
        b[100:] = part
        sock.sendall(b)
        offset += len(part)


def number(value):
    return (
        int(value)
        if isinstance(value, str)
        and value.isascii()
        and value.isdigit()
        and len(value) <= 20
        and int(value) < 2**64
        else None
    )


def filename(name):
    return (
        isinstance(name, str)
        and 0 < len(name) <= 255
        and name not in (".", "..")
        and not any(c in "/\\:" or ord(c) < 32 for c in name)
    )


class Files:
    def __init__(self, bind, emit, signal):
        self.emit, self.signal = emit, signal
        self.bind = bind
        self.tasks, self.workers = {}, set()
        self.pictures = {}
        self.lock = threading.RLock()
        self.events = queue.Queue()
        self.limit = threading.BoundedSemaphore(12)
        self.server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.server.bind((bind, 0))
        self.server.listen(16)
        self.server.setblocking(False)
        self.port = self.server.getsockname()[1]
        self.closed = False

    def create(self, uid, ip, task, fid, name, size, direction):
        key = "native-file/%s/%s/%d" % (direction, uid, task)
        return dict(
            key=key,
            uid=uid,
            ip=ip,
            task=task,
            fid=fid,
            name=name,
            size=size,
            direction=direction,
            expires=time.monotonic() + 600,
            state="waiting" if direction == "out" else "offered",
            stream=None,
            sock=None,
        )

    def initial(self, t):
        self.emit(
            "file",
            key=t["key"],
            uid=t["uid"],
            ip=t["ip"],
            name=t["name"],
            size=t["size"],
            direction=t["direction"],
            state=t["state"],
        )

    def state(self, t, state):
        t["state"] = state
        self.emit("fileState", key=t["key"], state=state)

    def end(self, t, state):
        self.tasks.pop(t["key"], None)
        sock = t.get("sock")
        if sock:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            sock.close()
        if t["stream"]:
            t["stream"].close()
        self.state(t, state)

    def op(self, t, receiver, op):
        return self.signal(
            t["uid"],
            1011 if receiver else 1010,
            doc(
                "X_OPERATE_RECV_FILE" if receiver else "X_OPERATE_SEND_FILE",
                fields(TASK_ID=t["task"], OP=op),
            ),
        )

    def offer(self, uid, ip, path):
        with self.lock:
            if len(self.tasks) >= 32:
                return "offer-limit"
            name = os.path.basename(path)
            if not filename(name):
                return "file-unavailable"
            fd = os.open(path, READ_FLAGS)
            try:
                f = os.fdopen(fd, "rb")
            except (ValueError, OSError):
                os.close(fd)
                return "file-unavailable"
            try:
                s = os.fstat(fd)
                if not stat.S_ISREG(s.st_mode) or s.st_size > 2**53 - 1:
                    return "file-unavailable"
                task = secrets.randbits(62) or 1
                t = self.create(uid, ip, task, task, name, s.st_size, "out")
                if not self.signal(
                    uid,
                    1009,
                    doc(
                        "X_SEND_FILE",
                        fields(
                            TASK_ID=task,
                            FILE_ID=task,
                            NAME=name,
                            PWD="",
                            SIZE=s.st_size,
                            LAST_MODIFY=max(0, int(s.st_mtime)),
                            OFFLINE=0,
                        ),
                    ),
                ):
                    return "network"
                t.update(stream=f, mtime=s.st_mtime_ns)
                self.tasks[t["key"]] = t
                f = None
                self.initial(t)
                return "ok"
            finally:
                if f is not None:
                    f.close()

    def picture(self, path, digest, limit):
        # Keep the selected bytes immutable while multiple group members fetch their copies.
        with self.lock:
            if len(self.pictures) >= 128:
                return None
            with os.fdopen(os.open(path, READ_FLAGS), "rb") as f:
                st = os.fstat(f.fileno())
                if not stat.S_ISREG(st.st_mode) or not 0 < st.st_size <= limit:
                    raise ValueError("inline image size")
                if sum(len(p["data"]) for p in self.pictures.values()) + st.st_size > 64 * 1024 * 1024:
                    return None
                data = f.read(st.st_size + 1)
            if len(data) != st.st_size or hashlib.md5(data).hexdigest() != digest:
                raise ValueError("selected image changed")
            fid = secrets.randbelow(2**31 - 1) + 1
            while fid in self.pictures or any(t["fid"] == fid for t in self.tasks.values()):
                fid = secrets.randbelow(2**31 - 1) + 1
            self.pictures[fid] = dict(data=data, peers={}, expires=time.monotonic() + 600)
            return fid

    def forget_pictures(self, uid):
        with self.lock:
            for picture in self.pictures.values():
                picture["peers"].pop(uid, None)

    def incoming(self, uid, ip, port, root):
        task, fid, size = (number(root.findtext(k, "")) for k in ("TASK_ID", "FILE_ID", "SIZE"))
        if task is None:
            return
        # Classic sends its complete Windows path. Only the basename is offered to the local file picker.
        name = ntpath.basename(root.findtext("NAME", ""))
        t = self.create(uid, ip, task, fid or task, name, size, "in")
        with self.lock:
            if t["key"] in self.tasks:
                return
            if (
                fid is None
                or size is None
                or size > 2**53 - 1
                or not filename(name)
                or not 1024 <= port <= 65535
                or root.findtext("PWD", "")
                or len(self.tasks) >= 32
            ):
                self.op(t, True, 3)
                return
            t["port"] = port
            self.tasks[t["key"]] = t
            self.initial(t)

    def action(self, key, action, dest=None):
        with self.lock:
            t = self.tasks.get(key)
            if not t:
                return "disabled"
            if action == "save" and t["direction"] == "in" and t["state"] in ("offered", "failed"):
                if not self.limit.acquire(False):
                    return "offer-limit"
                if not self.op(t, True, 2):
                    self.limit.release()
                    return "network"
                self.state(t, "saving")
                threading.Thread(target=self.pull, args=(t, dest), daemon=True).start()
                return "ok"
            if action == "decline" and t["direction"] == "in" and t["state"] in ("offered", "failed"):
                if not self.op(t, True, 3):
                    return "network"
                self.end(t, "declined")
                return "ok"
            if action == "cancel" and t["direction"] == "out":
                if not self.op(t, False, 1):
                    return "network"
                self.end(t, "cancelled")
                return "ok"
            return "disabled"

    def operate(self, uid, cmd, root):
        task = number(root.findtext("TASK_ID", ""))
        direction = "out" if cmd == 1011 else "in"
        t = self.tasks.get("native-file/%s/%s/%s" % (direction, uid, task))
        op = root.findtext("OP", "")
        if t and op in ("1", "3"):
            with self.lock:
                self.end(t, "declined" if direction == "out" and op == "3" else "cancelled")

    def serve(self, sock, ip):
        t = None
        try:
            sock.settimeout(15)
            first = frame(sock, 1, 500)
            fid = struct.unpack_from("!Q", first, 40)[0]
            with self.lock:
                picture = self.pictures.get(fid)
                data = (
                    picture["data"]
                    if picture
                    and ip in picture["peers"].values()
                    and picture["expires"] > time.monotonic()
                    else None
                )
            if data is not None:
                with io.BytesIO(data) as stream:
                    serve_stream(sock, stream, fid, len(data), 0)
                return
            with self.lock:
                match = next(
                    (
                        x
                        for x in self.tasks.values()
                        if x["ip"] == ip
                        and x["fid"] == fid
                        and x["direction"] == "out"
                        and x["state"] == "waiting"
                        and not x["sock"]
                    ),
                    None,
                )
                if not match:
                    return
                t = match
                t["sock"] = sock
                f = t["stream"]
                s = os.fstat(f.fileno())
                if s.st_size != t["size"] or s.st_mtime_ns != t["mtime"]:
                    raise OSError("source changed")
            serve_stream(sock, f, fid, t["size"], max(0, int(s.st_mtime)))
            self.events.put((t, "served"))
        except (OSError, ValueError, OverflowError, struct.error):
            if t:
                self.events.put((t, "failed"))
        finally:
            sock.close()
            with self.lock:
                self.workers.discard(sock)
            self.limit.release()

    def pull(self, t, dest):
        temp = None
        try:
            with socket.create_connection(
                (t["ip"], t["port"]), timeout=12, source_address=(self.bind, 0)
            ) as sock:
                with self.lock:
                    if self.tasks.get(t["key"]) is not t:
                        return
                    t["sock"] = sock
                sock.settimeout(20)
                size = offered_size(sock, t["fid"])
                if size != t["size"]:
                    raise ValueError("file metadata changed")
                fd, temp = tempfile.mkstemp(prefix=".teahouse-nwt-", dir=str(Path(dest).parent))
                with os.fdopen(fd, "wb") as output:
                    for chunk in receive_chunks(sock, t["fid"], size):
                        output.write(chunk)
                with self.lock:
                    if self.tasks.get(t["key"]) is not t or self.closed:
                        return
                    os.replace(temp, dest)
                    temp = None
                self.events.put((t, "saved"))
        except (OSError, ValueError, struct.error, OverflowError):
            self.events.put((t, "failed"))
        finally:
            if temp:
                try:
                    os.unlink(temp)
                except FileNotFoundError:
                    pass
            self.limit.release()

    def tick(self):
        with self.lock:
            while not self.events.empty():
                t, state = self.events.get_nowait()
                if self.tasks.get(t["key"]) is not t:
                    continue
                if state == "failed" and t["direction"] == "in":
                    t["sock"] = None
                    self.op(t, True, 1)
                    self.state(t, "failed")
                else:
                    if state == "saved":
                        # Classic needs a displayable status to close the sender's transfer row.
                        self.signal(
                            t["uid"],
                            1012,
                            doc(
                                "X_PROGRESS_RECV_FILE",
                                fields(
                                    TASK_ID=t["task"],
                                    TOTAL_SIZE=t["size"],
                                    RECVD_SIZE=t["size"],
                                    SPEED="已完成",
                                ),
                            ),
                        )
                    self.end(t, state)
            for t in list(self.tasks.values()):
                if t["expires"] < time.monotonic() and not t["sock"] and t["state"] != "saving":
                    self.end(t, "expired")
            for fid in [fid for fid, p in self.pictures.items() if p["expires"] <= time.monotonic()]:
                del self.pictures[fid]
            try:
                sock, (ip, _) = self.server.accept()
            except BlockingIOError:
                return
            permitted = any(
                t["ip"] == ip and t["direction"] == "out" for t in self.tasks.values()
            ) or any(ip in p["peers"].values() for p in self.pictures.values())
            if not permitted or not self.limit.acquire(False):
                sock.close()
                return
            self.workers.add(sock)
            threading.Thread(target=self.serve, args=(sock, ip), daemon=True).start()

    def close(self):
        with self.lock:
            self.closed = True
            self.pictures.clear()
            self.server.close()
            for t in list(self.tasks.values()):
                self.end(t, "expired")
            for sock in self.workers:
                sock.close()
