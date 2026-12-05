"""Normal reliable ENet channel, bounded by the host limits in transport.c."""

import ctypes as c
import sys
from pathlib import Path


class Transport:
    def __init__(self, ip, port):
        library = {"win32": "enet.dll", "darwin": "enet.dylib"}.get(sys.platform, "enet.so")
        self.lib = c.CDLL(str(Path(__file__).resolve().parent / library))
        ptr, integer, ushort, size = c.c_void_p, c.c_int, c.c_uint16, c.c_size_t

        def signature(name, result, *args):
            fn = getattr(self.lib, name)
            fn.restype, fn.argtypes = result, list(args)

        signature("nwt_open", ptr, c.c_char_p, ushort)
        signature("nwt_connect", integer, ptr, c.c_char_p, ushort)
        signature(
            "nwt_next", integer, ptr, c.POINTER(integer), ptr, c.POINTER(ushort), ptr, c.POINTER(size)
        )
        signature("nwt_send", integer, ptr, integer, c.c_char_p, size)
        signature("nwt_drop", None, ptr, integer)
        signature("nwt_close", None, ptr)
        self.host = self.lib.nwt_open(ip.encode("ascii"), port)
        if not self.host:
            raise OSError("enet-bind")
        self.buffer = c.create_string_buffer(65536)
        self.address = c.create_string_buffer(16)
        self.slot, self.port, self.size = integer(), ushort(), size()

    def connect(self, ip, port):
        return self.lib.nwt_connect(self.host, ip.encode("ascii"), port)

    def events(self):
        for _ in range(64):
            kind = self.lib.nwt_next(
                self.host,
                c.byref(self.slot),
                self.address,
                c.byref(self.port),
                self.buffer,
                c.byref(self.size),
            )
            if kind < 0:
                raise OSError("ENet service stopped")
            if kind == 0:
                return
            yield kind, self.slot.value, self.address.value.decode(
                "ascii"
            ), self.port.value, self.buffer[: self.size.value]

    def send(self, slot, data):
        return bool(self.lib.nwt_send(self.host, slot, data, len(data)))

    def drop(self, slot):
        self.lib.nwt_drop(self.host, slot)

    def close(self):
        if self.host:
            self.lib.nwt_close(self.host)
            self.host = None
