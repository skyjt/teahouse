"""Download the image resource identified by an admitted classic chat message."""

import hashlib
import socket
import struct
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

from files import offered_size, receive_chunks

MAX_IMAGE = 32 * 1024 * 1024


class ImageFailure(ValueError):
    """A failure category that the desktop can show without exposing message content."""


def download(bind, ip, port, fid, digest):
    deadline = time.monotonic() + 30
    for attempt in range(2):
        stage = "connect"
        try:
            with socket.create_connection((ip, port), timeout=8, source_address=(bind, 0)) as sock:
                stage = "transfer"
                size = offered_size(sock, fid, deadline)
                if not 0 < size <= MAX_IMAGE:
                    raise ImageFailure("size")
                data = bytearray()
                for chunk in receive_chunks(sock, fid, size, deadline):
                    data.extend(chunk)
                if hashlib.md5(data).hexdigest() != digest:
                    raise ImageFailure("checksum")
                return data
        except ImageFailure:
            raise
        except PermissionError as exc:
            raise ImageFailure("permission") from exc
        except (ValueError, struct.error) as exc:
            raise ImageFailure("protocol") from exc
        except OSError as exc:
            if attempt or time.monotonic() + 8 >= deadline:
                raise ImageFailure("timeout" if isinstance(exc, (TimeoutError, socket.timeout)) else stage) from exc
            time.sleep(0.4)


class Images:
    def __init__(self, bind, complete):
        self.bind, self.complete = bind, complete
        self.offers = OrderedDict()
        self.waiting = OrderedDict()
        self.pending = {}
        self.pool = ThreadPoolExecutor(max_workers=3)

    def offer(self, uid, ip, port, part):
        key = (uid, part["key"])
        self.offers[key] = (ip, port, part["fileId"], time.monotonic())
        self.offers.move_to_end(key)
        if len(self.offers) > 512:
            self.offers.popitem(last=False)

    def load(self, uid, digest, current_ip):
        key = (uid, digest)
        if key in self.pending or key in self.waiting:
            return
        offer = self.offers.get(key)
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

    def tick(self):
        for key, (task, port) in list(self.pending.items()):
            if task.done():
                del self.pending[key]
                try:
                    data = task.result()
                except ImageFailure as exc:
                    self.complete(*key, None, str(exc), port)
                else:
                    self.complete(*key, data)
        # Only three futures may own image buffers, even if the desktop pipe is slow.
        while self.waiting and len(self.pending) < 3:
            key, (ip, port, fid, created) = self.waiting.popitem(last=False)
            if time.monotonic() - created > 120:
                self.complete(*key, None, "source")
            else:
                self.pending[key] = (self.pool.submit(download, self.bind, ip, port, fid, key[1]), port)

    def close(self):
        self.waiting.clear()
        for task, _ in self.pending.values():
            task.cancel()
        self.pool.shutdown(wait=False)
