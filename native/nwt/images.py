"""Download the image resource identified by an admitted classic chat message."""

import base64
import hashlib
import socket
import struct
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

from files import offered_size, receive_chunks

MAX_IMAGE = 8 * 1024 * 1024


def download(bind, ip, port, fid, digest):
    deadline = time.monotonic() + 30
    with socket.create_connection((ip, port), timeout=8, source_address=(bind, 0)) as sock:
        size = offered_size(sock, fid, deadline)
        if not 0 < size <= MAX_IMAGE:
            raise ValueError("inline image size")
        data = bytearray()
        for chunk in receive_chunks(sock, fid, size, deadline):
            data.extend(chunk)
        if hashlib.md5(data).hexdigest() != digest:
            raise ValueError("inline image checksum")
        return base64.b64encode(data).decode("ascii")


class Images:
    def __init__(self, bind, complete):
        self.bind, self.complete = bind, complete
        self.offers = OrderedDict()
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
        if key in self.pending:
            return
        offer = self.offers.get(key)
        if (
            not offer
            or offer[0] != current_ip
            or not 1024 <= offer[1] <= 65535
            or time.monotonic() - offer[3] > 120
            or len(self.pending) >= 24
        ):
            self.complete(uid, digest, None)
            return
        ip, port, fid, _ = offer
        self.pending[key] = self.pool.submit(download, self.bind, ip, port, fid, digest)

    def tick(self):
        for key, task in list(self.pending.items()):
            if task.done():
                del self.pending[key]
                try:
                    data = task.result()
                except (OSError, ValueError, struct.error):
                    data = None
                self.complete(*key, data)

    def close(self):
        for task in self.pending.values():
            task.cancel()
        self.pool.shutdown(wait=False)
