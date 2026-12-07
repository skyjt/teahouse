"""Download the image resource identified by an admitted classic chat message."""

import errno
import hashlib
import secrets
import socket
import struct
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from typing import NamedTuple

from files import frame, offered_size, packet, read_offered_size, receive_chunks

MAX_IMAGE = 32 * 1024 * 1024
MAX_AVATAR = 128 * 1024


class Resource(NamedTuple):
    uid: str
    digest: str
    avatar: bool = False

    @property
    def limit(self):
        return MAX_AVATAR if self.avatar else MAX_IMAGE


class ImageFailure(ValueError):
    """A failure category the desktop can show without exposing message content."""


class ConnectFailure(ImageFailure):
    """The connection failed before the sender returned any file data."""


class CallbackUnavailable(ImageFailure):
    """The sender did not finish binding its callback socket to this image."""


def read_image(sock, fid, digest, deadline, requested=False, limit=MAX_IMAGE):
    size = (read_offered_size if requested else offered_size)(sock, fid, deadline)
    if not 0 < size <= limit:
        raise ImageFailure("size")
    data = bytearray()
    for chunk in receive_chunks(sock, fid, size, deadline):
        data.extend(chunk)
    if hashlib.md5(data).hexdigest() != digest:
        raise ImageFailure("checksum")
    return data


def download(bind, ip, port, fid, digest, limit=MAX_IMAGE):
    deadline = time.monotonic() + 30
    for attempt in range(2):
        connected = False
        try:
            with socket.create_connection((ip, port), timeout=8, source_address=(bind, 0)) as sock:
                connected = True
                return read_image(sock, fid, digest, deadline, limit=limit)
        except ImageFailure:
            raise
        except PermissionError as exc:
            raise ImageFailure("permission") from exc
        except (ValueError, struct.error) as exc:
            raise ImageFailure("protocol") from exc
        except OSError as exc:
            if not attempt and time.monotonic() + 8 < deadline:
                time.sleep(0.4)
                continue
            timed_out = isinstance(exc, (TimeoutError, socket.timeout))
            if connected:
                raise ImageFailure("timeout" if timed_out else "transfer") from exc
            reason = "timeout" if timed_out else "connect"
            if isinstance(exc, ConnectionRefusedError):
                reason = "refused"
            elif exc.errno in (errno.ENETUNREACH, errno.EHOSTUNREACH, 10051, 10065):
                reason = "unreachable"
            raise ConnectFailure(reason) from exc


class ReverseImage:
    """One pending image at the sender's admitted address. Only its task may supply the data."""

    def __init__(self, uid, attempt):
        self.uid, self.attempt = uid, attempt
        self.token = secrets.randbits(63) or 1
        self.condition = threading.Condition()
        self.queued = self.current = None
        self.closed = False

    def accept(self, sock):
        with self.condition:
            if self.closed or self.queued is not None:
                sock.close()
            else:
                self.queued = sock
                self.condition.notify()

    def pull(self, fid, digest, reason, limit=MAX_IMAGE):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            with self.condition:
                self.condition.wait_for(lambda: self.closed or self.queued is not None,
                                        timeout=max(0, deadline - time.monotonic()))
                if self.closed or self.queued is None:
                    break
                self.current, self.queued = self.queued, None
            with self.current as sock:
                try:
                    # Classic flushes its type-100 binding after it receives the complete size query.
                    # The query contains only the file ID this sender already offered to us.
                    sock.settimeout(2)
                    sock.sendall(packet(1, 500, fid))
                    binding = frame(sock, 100, 560, min(deadline, time.monotonic() + 2))
                    if struct.unpack_from("!Q", binding, 40)[0] != self.token:
                        continue
                except OSError:
                    # An early close/reset can occur while Classic is still preparing the picture.
                    deadline = min(deadline, time.monotonic() + 1)
                    continue
                except (ValueError, struct.error):
                    continue
                try:
                    return read_image(sock, fid, digest, time.monotonic() + 30, requested=True, limit=limit)
                except ImageFailure:
                    raise
                except (ValueError, struct.error) as exc:
                    raise ImageFailure("protocol") from exc
                except (TimeoutError, socket.timeout) as exc:
                    raise ImageFailure("timeout") from exc
                except OSError as exc:
                    raise ImageFailure("transfer") from exc
        raise CallbackUnavailable(reason)

    def close(self):
        with self.condition:
            self.closed = True
            if self.queued:
                self.queued.close()
                self.queued = None
            if self.current:
                try:
                    self.current.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
            self.condition.notify()


class Images:
    def __init__(self, bind, complete, request_reverse=None, avatar_complete=None):
        self.bind, self.complete, self.request_reverse = bind, complete, request_reverse
        self.avatar_complete = avatar_complete
        self.offers = OrderedDict()
        self.waiting = OrderedDict()
        self.avatars_waiting = OrderedDict()
        self.pending, self.reverse = {}, {}
        self.pool = ThreadPoolExecutor(max_workers=3)
        self.listener, self.port = None, 0
        if request_reverse:
            listener = socket.socket()
            try:
                listener.bind((bind, 0))
                listener.listen(4)
                listener.setblocking(False)
                self.listener, self.port = listener, listener.getsockname()[1]
            except OSError:
                listener.close()

    def offer(self, uid, ip, port, part):
        key = (uid, part["key"])
        self.offers[key] = (ip, port, part["fileId"], time.monotonic())
        self.offers.move_to_end(key)
        if len(self.offers) > 512:
            self.offers.popitem(last=False)

    def load(self, uid, digest, current_ip):
        key = Resource(uid, digest)
        if key in self.pending or key in self.waiting:
            return
        offer = self.offers.get((uid, digest))
        if not offer or offer[0] != current_ip or time.monotonic() - offer[3] > 120:
            self.complete(uid, digest, None, "source")
            return
        if not 1024 <= offer[1] <= 65535:
            self.complete(uid, digest, None, "port")
            return
        if len(self.waiting) + len(self.pending) >= 24:
            self.complete(uid, digest, None, "busy")
            return
        self.waiting[key] = offer

    def load_avatar(self, uid, digest, ip, port, fid):
        key = Resource(uid, digest, avatar=True)
        if key in self.pending or key in self.avatars_waiting:
            return
        if not 1024 <= port <= 65535 or len(self.avatars_waiting) >= 128:
            self.avatar_complete(uid, digest, None)
            return
        self.avatars_waiting[key] = (ip, port, fid, time.monotonic())

    def finish(self, key, *result):
        callback = self.avatar_complete if key.avatar else self.complete
        callback(key.uid, key.digest, *result)

    def accept_reverse(self):
        if not self.listener:
            return
        for _ in range(4):
            try:
                sock, (ip, _) = self.listener.accept()
            except OSError:
                return
            request = self.reverse.get(ip)
            if request:
                request.accept(sock)
            else:
                sock.close()

    def tick(self):
        self.accept_reverse()
        for key, (task, offer, request) in list(self.pending.items()):
            if not task.done():
                continue
            ip, port, fid, created = offer
            if request:
                request.close()
                self.reverse.pop(ip, None)
            try:
                data = task.result()
            except ImageFailure as exc:
                retry = isinstance(exc, CallbackUnavailable) and request and request.attempt == 1
                if self.port and (isinstance(exc, ConnectFailure) or retry) and time.monotonic() - created <= 120:
                    # The size query must precede binding. Serialize callbacks at each sender address.
                    if ip in self.reverse:
                        continue
                    callback = ReverseImage(key.uid, request.attempt + 1 if request else 1)
                    if self.request_reverse(key.uid, ip, callback.token):
                        self.reverse[ip] = callback
                        job = self.pool.submit(callback.pull, fid, key.digest, str(exc), key.limit)
                        self.pending[key] = (job, offer, callback)
                        continue
                self.finish(key, None, str(exc), port)
            else:
                self.finish(key, data)
            del self.pending[key]
        while (self.waiting or self.avatars_waiting) and len(self.pending) < 3:
            # Newly visible contact photos yield to chat attachments.
            key, offer = (self.waiting or self.avatars_waiting).popitem(last=False)
            ip, port, fid, created = offer
            if time.monotonic() - created > 120:
                self.finish(key, None, "source")
            else:
                self.pending[key] = (self.pool.submit(download, self.bind, ip, port, fid, key.digest, key.limit), offer, None)

    def forget(self, uid):
        for key in list(self.avatars_waiting):
            if key.uid == uid:
                del self.avatars_waiting[key]
                self.finish(key, None)
        for request in self.reverse.values():
            if request.uid == uid:
                request.close()

    def close(self):
        self.waiting.clear()
        self.avatars_waiting.clear()
        if self.listener:
            self.listener.close()
        for request in self.reverse.values():
            request.close()
        for task, _, _ in self.pending.values():
            task.cancel()
        self.pool.shutdown(wait=False)
