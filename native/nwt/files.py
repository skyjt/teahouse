"""Single-file v1 transfers. Only a locally chosen file or destination enters this module."""

import ctypes
import errno
import hashlib
import io
import os
import ntpath
import queue
import secrets
import shutil
import socket
import stat
import struct
import sys
import tempfile
import threading
import time
from pathlib import Path, PureWindowsPath
from wire import doc, fields

READ_FLAGS = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
# Bound unattended transfers separately from files a user explicitly saves.
MAX_DIRECT_BYTES = 2 * 1024**3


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


def checked_source(task):
    info = os.fstat(task["stream"].fileno())
    if info.st_size != task["size"] or info.st_mtime_ns != task["mtime"]:
        raise OSError("source changed")
    return info


def serve_stream(sock, stream, fid, size, mtime, task=None):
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
        if task is not None:
            task["transferred"] = offset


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


def direct_filename(name):
    return (
        not PureWindowsPath(name).is_reserved()
        and not name.startswith(".") and not name.endswith((".", " "))
        and not any(c in '<>"|?*' for c in name)
    )


def direct_directory(value, *, create=False):
    if not isinstance(value, str) or not Path(value).is_absolute():
        return None
    try:
        selected = Path(value)
        # Only create the app's default folder, never recreate a missing custom location.
        if create is True:
            selected.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = selected.lstat()
        if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            return None
        folder = selected.resolve(strict=True)
        return folder if folder != folder.parent and os.access(folder, os.W_OK | os.X_OK) else None
    except (OSError, RuntimeError, ValueError):
        return None


def configured_directory(conf):
    return direct_directory(conf.get("directReceiveDir"), create=conf.get("createDirectDir"))


def publish_in_directory(temp, name, dir_fd):
    try:
        os.link(temp, name, src_dir_fd=dir_fd, dst_dir_fd=dir_fd, follow_symlinks=False)
    except OSError as exc:
        if exc.errno not in (errno.EPERM, errno.EOPNOTSUPP, errno.ENOSYS):
            raise
        # FAT/exFAT can support an exclusive rename without supporting hard links.
        symbol, flags = ("renameatx_np", 4) if sys.platform == "darwin" else ("renameat2", 1)
        rename = getattr(ctypes.CDLL(None, use_errno=True), symbol, None)
        if rename is None:
            raise
        if rename(dir_fd, os.fsencode(temp), dir_fd, os.fsencode(name), flags) != 0:
            code = ctypes.get_errno()
            raise OSError(code, os.strerror(code), name)


def publish_direct(temp, dest, dir_fd):
    # One atomic no-replace operation per candidate also protects simultaneous transfers.
    for index in range(128):
        name = dest.name if not index else f"{dest.stem} ({index}){dest.suffix}"
        try:
            if os.name == "nt":
                os.rename(temp, dest.with_name(name))  # Windows refuses an existing target.
            else:
                publish_in_directory(temp, name, dir_fd)
            return name
        except FileExistsError:
            continue
    raise FileExistsError("no unused name for direct transfer")


class Files:
    def __init__(self, bind, emit, signal):
        self.emit, self.signal = emit, signal
        self.bind = bind
        self.tasks, self.workers = {}, set()
        self.pictures = {}
        self.direct_dir = None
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
        saved = {"savedName": Path(t["savedPath"]).name, "savedPath": t["savedPath"]} if state == "saved" else {}
        self.emit("fileState", key=t["key"], state=state, **saved)

    def report_progress(self, t, now, final=False):
        # Workers only replace a byte count. Coalesce it on the endpoint thread
        # instead of adding a pipe message (or a queue entry) for every chunk.
        done = t.get("transferred")
        if done is None:
            return
        if "reported" not in t:
            self.emit("fileProgress", key=t["key"], transferred=0)
            t.update(reported=0, reportDue=now + 0.25)
        if done > t["reported"] and (final or now >= t["reportDue"]):
            self.emit("fileProgress", key=t["key"], transferred=done)
            t.update(reported=done, reportDue=now + 0.25)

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
        remote_name = root.findtext("NAME", "")
        name = ntpath.basename(remote_name)
        t = self.create(uid, ip, task, fid or task, name, size, "in")
        with self.lock:
            previous = self.tasks.get(t["key"])
            if previous:
                if (fid, name, size, ip) != (previous["fid"], previous["name"], previous["size"], previous["ip"]) or root.findtext("PWD"):
                    previous["safeDirectName"] = False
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
            t["safeDirectName"] = ".." not in PureWindowsPath(remote_name).parts and direct_filename(name)
            self.tasks[t["key"]] = t
            self.initial(t)

    def start_pull(self, t, dest, directory_identity=None, automatic=False):
        if not self.limit.acquire(False):
            return "offer-limit"
        if not self.op(t, True, 2):
            self.limit.release()
            return "network"
        t["direct"] = automatic
        t["transferred"] = 0
        t.pop("reported", None)
        self.state(t, "saving")
        threading.Thread(target=self.pull, args=(t, dest, directory_identity), daemon=True).start()
        return "ok"

    def action(self, key, action, dest=None):
        with self.lock:
            t = self.tasks.get(key)
            if not t:
                return "disabled"
            if action in ("save", "saveNew") and t["direction"] == "in" and t["state"] in ("offered", "failed"):
                if action == "saveNew":
                    if not isinstance(dest, str):
                        return "file-unavailable"
                    path = Path(dest)
                    folder = direct_directory(str(path.parent))
                    if not folder:
                        return "file-unavailable"
                    try:
                        identity = folder.lstat()
                    except OSError:
                        return "file-unavailable"
                    return self.start_pull(t, folder / path.name, identity)
                return self.start_pull(t, dest)
            if action == "decline" and t["direction"] == "in" and t["state"] in ("offered", "failed"):
                if not self.op(t, True, 3):
                    return "network"
                self.end(t, "declined")
                return "ok"
            if action == "cancel" and t["direction"] == "out" and t["state"] == "waiting":
                if not self.op(t, False, 1):
                    return "network"
                self.end(t, "cancelled")
                return "ok"
            return "disabled"

    def request_direct(self, key, permitted):
        with self.lock:
            t = self.tasks.get(key) if isinstance(key, str) else None
            if (not t or t["direction"] != "out" or t["state"] != "waiting" or t["sock"]
                    or "transferred" in t or time.monotonic() >= t["expires"] or not t["stream"]):
                return "file-unavailable"
            if (t.get("direct") or t["size"] > MAX_DIRECT_BYTES or not direct_filename(t["name"])
                    or not permitted(t["uid"], t["ip"])):
                return "direct-unavailable"
            try:
                checked_source(t)
            except (OSError, ValueError):
                return "file-unavailable"
            # Upgrade the outstanding offer in place. A failed send is retryable
            # and never consumes the ordinary offer or opens another stream.
            if not self.op(t, False, 2):
                return "network"
            t["direct"] = True
            return "ok"

    def operate(self, uid, cmd, root, ip):
        task = number(root.findtext("TASK_ID", ""))
        direction = "out" if cmd == 1011 else "in"
        op = root.findtext("OP", "")
        with self.lock:
            t = self.tasks.get("native-file/%s/%s/%s" % (direction, uid, task))
            if not t or t["ip"] != ip or t["state"] == "saved":
                return
            if cmd == 1010 and root.tag == "X_OPERATE_SEND_FILE" and op == "2":
                # Classic 3.4.3055 sends this follow-up only after the sender clicks 主动发送.
                if (self.direct_dir and t["state"] == "offered" and t["safeDirectName"]
                        and t["size"] <= MAX_DIRECT_BYTES and "directToken" not in t
                        and len(root.findall("OP")) == 1 and len(root.findall("TASK_ID")) == 1):
                    t["directToken"] = secrets.token_hex(16)
                    self.emit("directFileRequest", uid=uid, key=t["key"], token=t["directToken"])
            elif cmd == 1011 and op == "2" and t["state"] == "waiting":
                # The receiver may have accepted manually before the TCP request arrives.
                t.setdefault("transferred", 0)
            elif op in ("1", "3"):
                self.end(t, "declined" if direction == "out" and op == "3" else "cancelled")

    def authorize_direct(self, key, token, directory):
        # Only the local parent can answer a particular live request with its chosen directory.
        with self.lock:
            t = self.tasks.get(key)
            if not t or not token or t.get("directToken") != token:
                return "disabled"
            del t["directToken"]
            folder = self.direct_dir
            if (t["state"] != "offered" or time.monotonic() >= t["expires"] or not t["safeDirectName"]
                    or not folder or direct_directory(directory) != folder):
                return "disabled"
            pending = sum(f["size"] for f in self.tasks.values() if f.get("direct") and f["state"] == "saving")
            try:
                if pending + t["size"] > min(MAX_DIRECT_BYTES, shutil.disk_usage(folder).free):
                    return "offer-limit"
                identity = folder.lstat()
                if not stat.S_ISDIR(identity.st_mode) or getattr(identity, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                    return "file-unavailable"
            except OSError:
                return "file-unavailable"
            return self.start_pull(t, folder / t["name"], identity, automatic=True)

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
                s = checked_source(t)
                t["transferred"] = 0
            serve_stream(sock, f, fid, t["size"], max(0, int(s.st_mtime)), t)
            with self.lock:
                if self.tasks.get(t["key"]) is t:
                    t["state"] = "served"
                    self.events.put((t, "served"))
        except (OSError, ValueError, OverflowError, struct.error):
            if t:
                self.events.put((t, "failed"))
        finally:
            sock.close()
            with self.lock:
                self.workers.discard(sock)
            self.limit.release()

    def pull(self, t, dest, directory_identity=None):
        temp = None
        dir_fd = None
        try:
            dest = Path(dest)
            with socket.create_connection(
                (t["ip"], t["port"]), timeout=12, source_address=(self.bind, 0)
            ) as sock:
                with self.lock:
                    if self.tasks.get(t["key"]) is not t:
                        return
                    t["sock"] = sock
                sock.settimeout(20)
                deadline = time.monotonic() + 600 if t.get("direct") else None
                size = offered_size(sock, t["fid"], deadline)
                if size != t["size"]:
                    raise ValueError("file metadata changed")
                if directory_identity is not None and os.name == "posix":
                    dir_fd = os.open(dest.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                    if not os.path.samestat(os.fstat(dir_fd), directory_identity):
                        raise OSError("receive directory changed")
                    name = ".teahouse-nwt-" + secrets.token_hex(16)
                    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=dir_fd)
                    temp = name
                else:
                    if directory_identity is not None and not os.path.samestat(dest.parent.lstat(), directory_identity):
                        raise OSError("receive directory changed")
                    fd, temp = tempfile.mkstemp(prefix=".teahouse-nwt-", dir=dest.parent)
                with os.fdopen(fd, "wb") as output:
                    for chunk in receive_chunks(sock, t["fid"], size, deadline):
                        t["transferred"] += output.write(chunk)
                with self.lock:
                    if self.tasks.get(t["key"]) is not t or self.closed:
                        return
                    if directory_identity is None:
                        os.replace(temp, dest)
                        temp = None
                        t["savedPath"] = str(dest)
                    else:
                        if (t.get("direct") and self.direct_dir != dest.parent) or not os.path.samestat(dest.parent.lstat(), directory_identity):
                            raise OSError("receive location or permission changed")
                        t["savedPath"] = str(dest.with_name(publish_direct(temp, dest, dir_fd)))
                    # Commit under the same lock as publication. A late sender cancel
                    # can arrive before tick() reports this path and the receipt.
                    t["state"] = "saved"
                    self.events.put((t, "saved"))
        except (OSError, ValueError, struct.error, OverflowError):
            self.events.put((t, "failed"))
        finally:
            if temp:
                try:
                    os.unlink(temp, dir_fd=dir_fd)
                except OSError:
                    pass
            if dir_fd is not None:
                os.close(dir_fd)
            self.limit.release()

    def tick(self):
        with self.lock:
            now = time.monotonic()
            while not self.events.empty():
                t, state = self.events.get_nowait()
                if self.tasks.get(t["key"]) is not t:
                    continue
                if state == "failed" and t["direction"] == "in":
                    t["sock"] = None
                    self.op(t, True, 1)
                    self.state(t, "failed")
                else:
                    if state in ("saved", "served"):
                        self.report_progress(t, now, final=True)
                    self.end(t, state)
            for t in list(self.tasks.values()):
                if t["expires"] < now and not t["sock"] and t["state"] != "saving":
                    self.end(t, "expired")
                elif t["state"] in ("waiting", "saving"):
                    self.report_progress(t, now)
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
                self.end(t, t["state"] if t["state"] in ("saved", "served") else "expired")
            for sock in self.workers:
                sock.close()
