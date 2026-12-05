"""Classic ENet message framing and the XTEA block format used by native peers."""

import struct

HEADER = struct.Struct(">II")
KEY = (0x38617366, 0x686A406B, 0x372A3230, 0x68626C61)
DELTA = 0x9E3779B9
MASK = 0xFFFFFFFF


def mix(word, total, index):
    return ((((word << 4) ^ (word >> 5)) + word) ^ (total + KEY[index])) & MASK


def transform(payload, decrypt):
    data = bytearray(payload)
    # Classic leaves a final partial block unchanged.
    for offset in range(0, len(data) - 7, 8):
        left, right = HEADER.unpack_from(data, offset)
        if decrypt:
            total = (32 * DELTA) & MASK
            for _ in range(32):
                right = (right - mix(left, total, (total >> 11) & 3)) & MASK
                total = (total - DELTA) & MASK
                left = (left - mix(right, total, total & 3)) & MASK
        else:
            total = 0
            for _ in range(32):
                left = (left + mix(right, total, total & 3)) & MASK
                total = (total + DELTA) & MASK
                right = (right + mix(left, total, (total >> 11) & 3)) & MASK
        HEADER.pack_into(data, offset, left, right)
    return bytes(data)


def encode_payload(command, xml):
    data = xml.encode("utf-8") if isinstance(xml, str) else xml
    return HEADER.pack(len(data) + HEADER.size, command) + transform(data, False)


def decode_payload(packet):
    if len(packet) < HEADER.size:
        return None
    size, command = HEADER.unpack_from(packet)
    if size != len(packet):
        return None
    return command, transform(packet[HEADER.size :], True)
