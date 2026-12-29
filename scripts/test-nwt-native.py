"""Native interoperability regression tests. The transport test uses two loopback addresses."""

import base64
import errno
import hashlib
import io
import ipaddress
import json
import os
import queue
import runpy
import select
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
import zlib
from collections import OrderedDict
from contextlib import closing
from itertools import permutations
from unittest.mock import Mock, patch
from pathlib import Path
from xml.etree import ElementTree

RUNTIME = Path(os.environ.get("NWT_TEST_RUNTIME", Path(__file__).resolve().parents[1] / "build/nwt-runtime"))
sys.path.insert(0, str(RUNTIME))
from endpoint import Endpoint
from presence import PresenceChecks
from native_transport import Transport
from groups import Groups
from images import MAX_IMAGE, ConnectFailure, ImageFailure, Images, download
from files import Files, MAX_DIRECT_BYTES, direct_directory, publish_direct, packet, frame, receive_chunks, serve_stream
from wire import FACE_IDS, STOCK_FACES, doc, fields, parse_doc, probe, profile, read_content, text_doc
from wire_codec import decode_payload, encode_payload

# PNG exported by classic 3.4.3055 after pasting a 7x5 Windows CF_DIB/CF_DIBV5 test pattern.
CLIPBOARD_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAcAAAAFCAIAAAAG+GGPAAAACXBIWXMAAA7EAAAOxAGVKw4b"
    "AAAATUlEQVQImQ3IQQrAQAgDwFRjNhZhwf8/tp3jAGa6ZLXP2Ne9fgFlilK1NDpXXjXASP7P"
    "Zg11eZYG4skIRXZwom5o4+CXeIRo5IAXtdAHk9ACd6BcbrIAAAAASUVORK5CYII="
)

def fixture_png(width=1024, height=110):
    def chunk(kind, data):
        return struct.pack("!I", len(data)) + kind + data + struct.pack("!I", zlib.crc32(kind + data))

    rows = b"".join(b"\0" + os.urandom(width * 3) for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


class Client:
    def __init__(self, address, other, discovery, enet, folder, uid=None, cached=(), **config):
        self.uid = uid or uuid.uuid4().hex
        self.process = subprocess.Popen(
            [sys.executable, "-I", "-B", "-u", str(RUNTIME / "endpoint.py")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        self.events = queue.Queue()
        self.history = []
        self.sequence = 0
        self.reader = threading.Thread(target=self.read, daemon=True)
        self.reader.start()
        self.write(
            dict(
                uid=self.uid,
                nick="茶话间 " + address,
                stateFile=str(folder / self.uid),
                bind=address,
                interfaces=[dict(address=address, netmask="255.0.0.0")],
                targets=[other] if other else [],
                cacheBatches=(len(cached) + 255) // 256,
                discoveryPort=discovery,
                enetPort=enet,
                **config,
            )
        )
        for i in range(0, len(cached), 256):
            self.write({"op": "cacheContacts", "contacts": cached[i:i + 256]})
        self.take("ready")

    def read(self):
        for line in self.process.stdout:
            self.events.put(json.loads(line))
        self.events.put({"event": "closed"})

    def write(self, data):
        self.process.stdin.write(json.dumps(data) + "\n")
        self.process.stdin.flush()

    def take(self, event, **fields):
        until = time.monotonic() + 10
        while True:
            for i, e in enumerate(self.history):
                if e["event"] == event and all(e.get(k) == v for k, v in fields.items()):
                    return self.history.pop(i)
            try:
                e = self.events.get(timeout=max(0, until - time.monotonic()))
            except queue.Empty:
                raise AssertionError(("missing event", event, fields, self.history))
            if e["event"] == "closed":
                raise AssertionError(("endpoint exited", self.process.poll(), self.history))
            self.history.append(e)

    def request(self, operation, **fields):
        self.sequence += 1
        self.write(dict(req=self.sequence, op=operation, **fields))
        return self.take("reply", req=self.sequence)["result"]

    def image_bytes(self, uid, digest):
        ready = self.take("image", uid=uid, key=digest)
        if "size" not in ready:
            raise AssertionError(ready)
        data = bytearray()
        while len(data) < ready["size"]:
            chunk = self.take("imageChunk", uid=uid, key=digest, offset=len(data))
            data.extend(base64.b64decode(chunk["data"], validate=True))
        return data

    def close(self):
        if self.process.poll() is None:
            self.write({"op": "stop"})
        try:
            self.process.wait(3)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.process.stdin.close()
        self.reader.join(1)
        self.process.stdout.close()


class NativeBuildTest(unittest.TestCase):
    def test_shared_download_cache_checks_restored_and_downloaded_bytes(self):
        script = str(Path(__file__).with_name("prepare-nwt-native.py"))
        data = b"pinned archive"
        args = ("archive.tgz", "https://example.invalid/archive.tgz", hashlib.sha256(data).hexdigest())
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "shared downloads"
            with patch.dict(os.environ, NWT_DOWNLOAD_CACHE=str(cache)), patch("urllib.request.urlopen") as download:
                download.side_effect = [io.BytesIO(data), io.BytesIO(b"wrong archive"), io.BytesIO(data)]
                path = runpy.run_path(script)["dependency"](*args)
                self.assertEqual(path, cache / args[0])
                dependency = runpy.run_path(script)["dependency"]
                self.assertEqual(dependency(*args), path)
                download.assert_called_once()
                path.write_bytes(b"corrupt cache")
                with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                    dependency(*args)
                self.assertEqual(dependency(*args).read_bytes(), data)


class NativeTest(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "linux", "Linux directed loopback broadcast")
    def test_pinned_adapter_receives_discovery_and_binds_media(self):
        local, other, broadcast = "127.0.0.1", "127.0.0.2", "127.255.255.255"
        ep = Endpoint(dict(uid="a" * 32, nick="local", bind=local, listenBroadcast=True,
                           discoveryPort=0, enetPort=0,
                           interfaces=[dict(address=local, netmask="255.0.0.0")]))
        self.addCleanup(ep.close)
        self.assertEqual(ep.files.server.getsockname()[0], local)
        self.assertEqual(ep.images.listener.getsockname()[0], local)
        addr, port = ep.discovery.getsockname()
        self.assertEqual(addr, local)
        self.assertEqual(ep.broadcast_listener.getsockname(), (broadcast, port))
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender, patch("endpoint.emit") as events:
            sender.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sender.bind((other, 0))
            uid = "b" * 32
            packet = probe(1, uid, "0123456789abcdef", broadcast, sender.getsockname()[1])
            sender.sendto(packet, (broadcast, port))
            self.assertTrue(select.select([ep.broadcast_listener], [], [], 1)[0])
            ep.discover()
            events.assert_called_with("discovered", uid=uid, ip=other)
            sender.settimeout(1)
            self.assertEqual(sender.recvfrom(1024)[1], (local, port))

    def test_pinned_adapter_never_opens_sockets_on_an_unlisted_address(self):
        with patch("endpoint.socket.socket") as create, self.assertRaisesRegex(ValueError, "adapter-unavailable"):
            Endpoint(dict(uid="a" * 32, nick="local", bind="127.0.0.2", listenBroadcast=True,
                          interfaces=[dict(address="127.0.0.1", netmask="255.0.0.0")]))
        create.assert_not_called()

    @unittest.skipUnless(sys.platform == "linux", "Linux directed loopback broadcast")
    def test_failed_enet_start_releases_both_discovery_sockets(self):
        local = "127.0.0.1"
        with socket.socket(type=socket.SOCK_DGRAM) as reserve:
            reserve.bind((local, 0))
            port = reserve.getsockname()[1]
        with patch("endpoint.Transport", side_effect=OSError("enet-bind")):
            try:
                Endpoint(dict(uid="a" * 32, nick="local", bind=local, listenBroadcast=True,
                              discoveryPort=port, enetPort=0,
                              interfaces=[dict(address=local, netmask="255.0.0.0")]))
            except OSError as exc:
                self.assertEqual(str(exc), "enet-bind")
                # Rebind before the failed endpoint's traceback is discarded.
                for address in (local, "127.255.255.255"):
                    with socket.socket(type=socket.SOCK_DGRAM) as retry:
                        retry.bind((address, port))
            else:
                self.fail("ENet startup must fail")

    def test_cardless_handshake_registers_in_any_packet_order(self):
        uid, ip = "b" * 32, "127.0.0.2"
        beacon = probe(2, uid, "0123456789abcdef", "127.255.255.255")
        hello = encode_payload(1000, profile("联系人", "c" * 32))
        ready = encode_payload(1018, doc("X_READY", fields(USER_ID=uid, PARAM=0)))
        for order in permutations(("discovery", "profile", "ready")):
            with self.subTest(order=order):
                ep = Endpoint(dict(uid="a" * 32, nick="local", bind="127.0.0.1",
                                   discoveryPort=0, enetPort=0, targets=[ip]))
                self.addCleanup(ep.close)
                peer = ep.slots[0] = dict(ip=ip, port=9012)
                with patch.object(ep, "discovery") as sock, patch("endpoint.emit") as event:
                    for step in order:
                        self.assertIsNone(ep.slot_for(uid))
                        if step == "discovery":
                            sock.recvfrom.side_effect = [(beacon, (ip, 9011)), BlockingIOError()]
                            ep.discover()
                        else:
                            ep.on_data(0, peer, hello if step == "profile" else ready)
                    self.assertEqual(ep.slot_for(uid), 0)
                    sock.recvfrom.side_effect = [(beacon, (ip, 9011)), BlockingIOError()]
                    ep.discover()
                    self.assertEqual([c.kwargs["name"] for c in event.call_args_list if c.args == ("peer",)],
                                     ["联系人"])

    def test_late_discovery_only_registers_matching_sessions(self):
        uid, ip = "b" * 32, "127.0.0.2"
        ep = Endpoint(dict(uid="a" * 32, nick="local", bind="127.0.0.1",
                           discoveryPort=0, enetPort=0, targets=[ip]))
        self.addCleanup(ep.close)
        handshake = dict(ip=ip, port=9012, name="联系人", ready=uid)
        ep.slots = {0: dict(handshake, ip="127.0.0.3"), 1: dict(handshake, port=9123),
                    2: dict(handshake, ready="c" * 32), 3: dict(handshake, card="c" * 32),
                    4: dict(handshake), 5: dict(handshake)}
        beacon = probe(1, uid, "0123456789abcdef", "127.255.255.255")
        with patch.object(ep, "discovery") as sock, patch("endpoint.emit"):
            sock.recvfrom.side_effect = [(beacon, (ip, 9011)), BlockingIOError()]
            ep.discover()
        self.assertEqual([slot for slot, peer in ep.slots.items() if peer.get("uid") == uid], [4, 5])
        self.assertIsNotNone(ep.slot_for(uid))
        ep.forget(ep.slot_for(uid))
        self.assertIsNotNone(ep.slot_for(uid))

    def test_quit_closes_both_directions_but_preserves_a_restarted_client(self):
        uid, ip = "1" * 32, "127.0.0.2"
        for restarted in (False, True):
            with self.subTest(restarted=restarted), patch("endpoint.emit") as event:
                ep = Endpoint.__new__(Endpoint)
                ep.uid = "2" * 32
                ep.slots = {slot: {"uid": uid, "ip": ip, "port": 9012} for slot in (1, 2)}
                ep.by_uid, ep.present = {uid: 2}, {uid: ip}
                ep.announced, ep.retry_at = {ip: (uid, 10, 9012)}, {}
                ep.net, ep.groups, ep.files, ep.images = Mock(), Mock(), Mock(), Mock()
                for slot, instance in ((1, "a" * 16), (2, ("b" if restarted else "a") * 16)):
                    ep.on_data(slot, ep.slots[slot], probe(4, uid, instance, "127.255.255.255"))
                ep.on_data(1, ep.slots[1], encode_payload(1017, doc("X_QUIT")))
                if restarted:
                    self.assertEqual(ep.slot_for(uid), 2)
                    self.assertIn(ip, ep.announced)
                    ep.net.drop.assert_called_once_with(1)
                    event.assert_not_called()
                else:
                    self.assertIsNone(ep.slot_for(uid))
                    self.assertNotIn(ip, ep.announced)
                    self.assertEqual(set(call.args[0] for call in ep.net.drop.call_args_list), {1, 2})
                    event.assert_called_once_with("offline", uid=uid)

    def test_320_simultaneous_native_sessions_exchange_data_in_both_directions(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as reserve:
            reserve.bind(("127.0.0.1", 0))
            port = reserve.getsockname()[1]
        receiver = Transport("127.0.0.1", port)
        self.addCleanup(receiver.close)
        sender = Transport("127.0.0.1", 0)
        self.addCleanup(sender.close)
        slots = {sender.connect("127.0.0.1", port) for _ in range(320)}
        self.assertNotIn(-1, slots)
        self.assertEqual(len(slots), 320)
        echoed = set()
        deadline = time.monotonic() + 20
        while echoed != slots and time.monotonic() < deadline:
            for kind, slot, _, _, data in sender.events():
                if kind == 1:
                    self.assertTrue(sender.send(slot, struct.pack("!I", slot)))
                elif kind == 3:
                    self.assertEqual(data, struct.pack("!I", slot))
                    echoed.add(slot)
            for kind, slot, _, _, data in receiver.events():
                if kind == 3:
                    self.assertTrue(receiver.send(slot, data))
            time.sleep(0.002)
        self.assertEqual(len(echoed), 320)

    def test_single_discovery_reply_retries_without_starving_new_contacts(self):
        ep = Endpoint.__new__(Endpoint)
        ep.checks, ep.present, ep.wanted = PresenceChecks(), {}, {}
        ep.slots, ep.pending_dials, ep.by_uid, ep.retry_at = {}, {}, {}, {}
        ep.announced = {str(i): (str(i), 10, 9012) for i in range(40)}
        ep.allowed = lambda ip: ip != "39"
        ep.net = Mock()
        ep.net.connect.return_value = -1
        for now in (10, 10.25, 10.5):
            ep.dial_contacts(now)
        self.assertEqual([c.args[0] for c in ep.net.connect.call_args_list], [str(i) for i in range(39)])
        ep.announced["new"] = ("new", 13, 9012)
        ep.net.connect.reset_mock()
        ep.dial_contacts(13)
        ep.dial_contacts(13.25)
        ep.dial_contacts(13.5)
        called = [c.args[0] for c in ep.net.connect.call_args_list]
        self.assertIn("new", called)
        self.assertIn("0", called)
        ep.net.connect.reset_mock()
        ep.dial_contacts(700)
        ep.net.connect.assert_not_called()

    def test_routed_probes_use_the_configured_networks_and_manual_addresses(self):
        endpoint = Endpoint.__new__(Endpoint)
        endpoint.temporary_ranges, endpoint.scan_ranges = OrderedDict(), set()
        endpoint.cold_retries, endpoint.checks = 2, PresenceChecks()
        endpoint.beacon = Mock()
        interfaces = [{"address": "198.51.100.2", "netmask": "255.255.255.252"}]
        scope = {"interfaces": interfaces, "targets": ["203.0.113.7"],
                 "manualPeers": ["203.0.113.9", "203.0.113.10:17878"],
                 "scanRanges": ["192.0.2.8/29", "10.0.0.0/8", "::1/128", "invalid"]}
        endpoint.configure(scope)
        for ip in ["192.0.2.8", "192.0.2.12", "192.0.2.15", "198.51.100.2",
                   "203.0.113.7", "203.0.113.9", "203.0.113.10", "10.0.0.1"]:
            endpoint.command({"op": "probe", "ip": ip})
        self.assertEqual([c.args[0] for c in endpoint.beacon.call_args_list],
                         ["192.0.2.12", "203.0.113.7", "203.0.113.9"])
        endpoint.beacon.reset_mock()
        endpoint.announce()
        checks = PresenceChecks()
        checks.schedule(1, endpoint.targets, {})
        checks.send_due(1, lambda ip, now: endpoint.allowed(ip), endpoint.beacon)
        self.assertEqual({c.args[0] for c in endpoint.beacon.call_args_list},
                         {"198.51.100.3", "203.0.113.7", "203.0.113.9"})
        endpoint.configure({"interfaces": interfaces})
        self.assertFalse(endpoint.allowed("192.0.2.12"))
        self.assertFalse(endpoint.allowed("203.0.113.9"))
        endpoint.command({"op": "scanRange", "cidr": "192.0.2.8/29"})
        self.assertTrue(endpoint.allowed("192.0.2.12"))
        with patch("endpoint.time.monotonic", return_value=time.monotonic() + 301):
            self.assertFalse(endpoint.allowed("192.0.2.12"))
        endpoint.configure(scope)
        endpoint.configure({"interfaces": interfaces})
        self.assertFalse(endpoint.allowed("192.0.2.12"))

    def test_thousand_cached_contacts_only_check_presence_and_prioritize_selected_uid(self):
        ep = Endpoint({"uid": "a"*32, "nick": "cached", "bind": "127.0.0.1", "discoveryPort": 0,
                       "enetPort": 0, "scanRanges": ["192.0.0.0/22", "198.51.100.0/24"]})
        self.addCleanup(ep.close)
        rows = [(format(i, '032x'), str(ip)) for i, ip in enumerate(ipaddress.ip_network("192.0.0.0/22").hosts(), 1)][:1000]
        ep.restore_contacts(rows + [("b"*32, "203.0.113.8")])
        now = 1000
        with patch("endpoint.time.monotonic", return_value=now), patch.object(ep, "beacon") as sent:
            ep.command({"op": "refreshPresence"})
            for i in range(127):
                ep.command({"op": "refreshPresence"})
                ep.checks.send_due(now + i * .25, ep.should_probe, sent)
            self.assertEqual([c.args[0] for c in sent.call_args_list], [ip for _, ip in rows])
        replies = [(probe(2, uid, "0123456789abcdef", "0.0.0.0"), (ip, 9011)) for uid, ip in rows]
        with patch.object(ep, "discovery") as sock, patch("endpoint.emit") as event, patch.object(ep.net, "connect", return_value=-1) as dial:
            sock.recvfrom.side_effect = replies + [BlockingIOError(), BlockingIOError()]
            for _ in range(8):
                ep.discover()
            ep.dial_contacts(time.monotonic())
            dial.assert_not_called()
            self.assertEqual(len(ep.present), 1000)
            self.assertEqual(sum(c.args == ("present",) for c in event.call_args_list), 1000)
            self.assertFalse(ep.awaiting_profiles)
            uid, ip = rows[-1]
            ep.command({"op": "openPeer", "uid": uid})
            ep.dial_contacts(time.monotonic() + 1)
            self.assertEqual([c.args for c in dial.call_args_list], [(ip, 9012)])
            # The same office address starts reporting a different UID.
            other = "c"*32
            sock.recvfrom.side_effect = [(probe(2, other, "0123456789abcdef", "0.0.0.0"), (ip, 9011)), BlockingIOError()]
            ep.discover()
            self.assertNotIn(uid, ep.present)
            event.assert_any_call("offline", uid=uid)
            event.assert_any_call("discovered", uid=other, ip=ip)
            self.assertIsNone(ep.resolve("nwt:" + uid))
            ep.slots[1] = {"ip": ip, "uid": other}
            with patch.object(ep, "send_to") as send:
                self.assertEqual(ep.command({"op": "text", "target": "nwt:" + uid, "num": "7",
                                             "text": "private"}), "peer-unreachable")
                send.assert_not_called()
            ep.slots.clear()
            # Removing a configured range stops queued checks for it as well.
            ep.configure({"scanRanges": ["198.51.100.0/24"]})
            ep.checks.schedule(now + 200, [], {}, force=True)
            with patch.object(ep, "beacon") as outside:
                for i in range(126):
                    ep.checks.send_due(now + 200 + i * .25, ep.should_probe, outside)
                outside.assert_not_called()

    def test_missed_checks_back_off_but_a_manual_refresh_can_recheck(self):
        checks = PresenceChecks()
        checks.addresses["a"*32] = "192.0.2.60"
        beacon = Mock()
        def run(second, force=False):
            checks.schedule(second, [], {}, force)
            checks.send_due(second, lambda ip, now: True, beacon)
        for second in (100, 160, 220):
            run(second)
        self.assertEqual(beacon.call_count, 2)
        run(221, True)
        self.assertEqual(beacon.call_count, 3)
        run(222, True)
        self.assertEqual(beacon.call_count, 3)

    def test_cached_chat_before_sweep_reaches_one_peer_and_receives_reply(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as d, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as n:
                d.bind(("127.0.0.1", 0))
                n.bind(("127.0.0.1", 0))
                discovery, enet = d.getsockname()[1], n.getsockname()[1]
            auid, buid = "e"*32, "f"*32
            backlog = [(format(i, "032x"), "127.13.%d.%d" % divmod(i, 256)) for i in range(1000)]
            a = Client("127.0.0.1", None, discovery, enet, folder, auid, backlog + [(buid, "127.0.0.2")])
            self.addCleanup(a.close)
            b = Client("127.0.0.2", None, discovery, enet, folder, buid, backlog + [(auid, "127.0.0.1")])
            self.addCleanup(b.close)
            start = time.monotonic()
            self.assertEqual(a.request("text", target="nwt:" + buid, num="701", text="缓存 first 🙂"), "ok")
            self.assertEqual(b.take("message", uid=auid, num="701")["text"], "缓存 first 🙂")
            self.assertEqual(a.take("ack", uid=buid)["num"], "701")
            self.assertLess(time.monotonic() - start, 8)
            self.assertEqual(b.request("text", target="nwt:" + auid, num="702", text="收到"), "ok")
            self.assertEqual(a.take("message", uid=buid, num="702")["text"], "收到")
            self.assertEqual(a.request("nudge", target="nwt:" + buid), "ok")
            b.take("nudge", uid=auid)

    def test_classic_wire_vectors(self):
        for cmd, value, hex_packet in (
            (1004, "<A/>", "0000000c000003ec3c412f3e"),
            (1018, "hello Teahouse!", "00000017000003faa8195fcb9439faac61686f75736521"),
            (3011, "群聊 test <&>", "0000001700000bc3f7712b7c3b3faaa6657374203c263e"),
        ):
            packet = bytes.fromhex(hex_packet)
            self.assertEqual(encode_payload(cmd, value), packet)
            self.assertEqual(decode_payload(packet), (cmd, value.encode()))
        self.assertIsNone(decode_payload(packet[:-1]))

    def test_contacts_text_nudges_and_user_selected_files(self):
        with tempfile.TemporaryDirectory() as d, socket.socket(type=socket.SOCK_DGRAM) as s:
            folder = Path(d)
            # Reserve distinct random ports, then release them for both ENet hosts.
            s.bind(("127.0.0.1", 0))
            discovery = s.getsockname()[1]
            with socket.socket(type=socket.SOCK_DGRAM) as t:
                t.bind(("127.0.0.1", 0))
                enet = t.getsockname()[1]
            s.close()
            a = Client("127.0.0.1", "127.0.0.2", discovery, enet, folder, listenBroadcast=sys.platform == "linux")
            self.addCleanup(a.close)
            b = Client("127.0.0.2", "127.0.0.1", discovery, enet, folder)
            self.addCleanup(b.close)
            self.assertTrue(a.take("peer", uid=b.uid)["file"])
            self.assertTrue(b.take("peer", uid=a.uid)["file"])
            gid = uuid.uuid4().hex
            self.assertEqual(a.request("groupCreate", name="中英 <&> Group", invitees=[b.uid], gid=gid), "ok")
            self.assertEqual(a.request("groupCreate", name="重复", invitees=[b.uid], gid=gid), "group-unavailable")
            incoming = b.take("group", state="invited", name="中英 <&> Group")
            self.assertEqual(incoming["id"], gid)
            gid = incoming["id"]
            self.assertEqual(b.request("groupAnswer", gid=gid, accept=True), "ok")
            self.assertEqual(len(b.take("group", id=gid, state="joined")["members"]), 2)
            for sender, receiver in ((a, b), (b, a)):
                msg = "群回信 Group reply 👍"
                self.assertEqual(
                    sender.request("text", target="group:" + gid, num="524", text=msg), "ok"
                )
                self.assertEqual(receiver.take("message", uid=sender.uid, gid=gid)["text"], msg)
            for sender, receiver in ((a, b), (b, a)):
                target = "nwt:" + receiver.uid
                message = "中文 English 🍵 <&> literal &nbsp;\n换行"
                self.assertEqual(
                    sender.request("text", target=target, num="9000000000000123", text=message), "ok"
                )
                self.assertEqual(receiver.take("message", uid=sender.uid)["text"], message)
                sender.take("ack", uid=receiver.uid, num="9000000000000123")
                self.assertEqual(sender.request("nudge", target=target), "ok")
                receiver.take("nudge", uid=sender.uid)
            for name, data in [("中文图片.png", os.urandom(171711)), ("empty.bin", b"")]:
                src = folder / name
                src.write_bytes(data)
                self.assertEqual(a.request("offer", target="nwt:" + b.uid, path=str(src)), "ok")
                out = a.take("file", direction="out")
                inc = b.take("file", direction="in")
                self.assertEqual(inc["name"], name)
                dest = folder / ("received-" + name)
                self.assertEqual(b.request("save", key=inc["key"], path=str(dest)), "ok")
                saved = b.take("fileState", key=inc["key"], state="saved")
                self.assertEqual((saved["savedName"], saved["savedPath"]), (dest.name, str(dest)))
                a.take("fileState", key=out["key"], state="served")
                self.assertEqual(
                    hashlib.sha256(dest.read_bytes()).digest(), hashlib.sha256(data).digest()
                )
            for op, expected in (("decline", "declined"), ("cancel", "cancelled")):
                self.assertEqual(b.request("offer", target="nwt:" + a.uid, path=str(src)), "ok")
                out = b.take("file", direction="out")
                inc = a.take("file", direction="in")
                actor, key = (a, inc["key"]) if op == "decline" else (b, out["key"])
                self.assertEqual(actor.request(op, key=key), "ok")
                a.take("fileState", key=inc["key"], state=expected)
                b.take("fileState", key=out["key"], state=expected)
            self.assertEqual(
                a.request("text", target="group:" + uuid.uuid4().hex, num="1", text="test"), "disabled"
            )

            c = Client("127.0.0.3", "127.0.0.1", discovery, enet, folder)
            self.addCleanup(c.close)
            a.take("peer", uid=c.uid)
            self.assertEqual(a.request("groupCreate", name="三人群", invitees=[b.uid, c.uid]), "ok")
            for client in (b, c):
                gid = client.take("group", state="invited", name="三人群")["id"]
                self.assertEqual(client.request("groupAnswer", gid=gid, accept=True), "ok")
            self.assertEqual(len(a.take("group", id=gid, pendingInvitations=0)["members"]), 3)
            picture = folder / "原生图片 Native.png"
            for target, recipients, expected_gid in (
                ("nwt:" + b.uid, [b], None),
                ("group:" + gid, [b, c], gid),
            ):
                image = fixture_png(1920, 1500) if expected_gid is None else fixture_png()
                picture.write_bytes(image)
                digest = hashlib.md5(image).hexdigest()
                self.assertEqual(
                    a.request("sendImage", target=target, path=str(picture), key=digest, num="130"), "ok"
                )
                for receiver in recipients:
                    m = receiver.take("message", gid=expected_gid, num="130", uid=a.uid)
                    self.assertEqual(m["parts"], [{"kind": "image", "key": digest}])
                    self.assertEqual(receiver.request("loadImage", uid=a.uid, key=digest), "ok")
                    self.assertEqual(receiver.image_bytes(a.uid, digest), image)
            self.assertEqual(
                a.request(
                    "sendImage", target="nwt:" + b.uid, path=str(picture), key="f" * 32, num="140"
                ),
                "file-unavailable",
            )
            c.close()
            a.take("offline", uid=c.uid)
            result = a.request("text", target="group:" + gid, num="538", text="发给在线成员")
            self.assertEqual(result, "partial-group")
            self.assertEqual(b.take("message", gid=gid, uid=a.uid)["text"], "发给在线成员")
            b.close()
            a.take("offline", uid=b.uid)
            self.assertEqual(
                a.request("text", target="group:" + gid, num="539", text="离线"), "members-offline"
            )

    def test_native_direct_file_round_trip_uses_one_offer_and_tracks_permission(self):
        with socket.socket(type=socket.SOCK_DGRAM) as first, socket.socket(type=socket.SOCK_DGRAM) as second:
            first.bind(("127.0.0.1", 0))
            second.bind(("127.0.0.1", 0))
            ports = first.getsockname()[1], second.getsockname()[1]
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d).resolve()
            src = folder / "图表.csv"
            src.write_bytes(os.urandom(261119))
            dest = folder / "文档" / "teahouse"
            missing = folder / "失效的自选目录"
            ip_a, ip_b = "127.0.0.1", "127.0.0.2"
            with closing(Client(ip_a, ip_b, *ports, folder, directReceiveDir=str(dest), createDirectDir=True)) as a, \
                    closing(Client(ip_b, ip_a, *ports, folder, directReceiveDir=str(missing))) as b:
                self.assertTrue(b.take("peer", uid=a.uid)["directFile"])
                self.assertFalse(a.take("peer", uid=b.uid)["directFile"])
                self.assertTrue(dest.is_dir())
                self.assertFalse(missing.exists())
                (dest / src.name).write_bytes(b"keep")
                # A normal offer must stay usable when the recipient opts out mid-offer.
                self.assertEqual(b.request("offer", target="nwt:" + a.uid, path=str(src)), "ok")
                out = b.take("file", direction="out")
                inc = a.take("file", direction="in")
                self.assertEqual(a.request("configure", targets=[ip_b], directReceiveDir="", nick="手动"), "ok")
                b.take("peer", uid=a.uid, name="手动", directFile=False)
                self.assertEqual(b.request("direct", key=out["key"]), "direct-unavailable")
                manual = folder / "手动保存.csv"
                self.assertEqual(a.request("save", key=inc["key"], path=str(manual)), "ok")
                a.take("fileState", key=inc["key"], state="saved")
                b.take("fileState", key=out["key"], state="served")
                self.assertEqual(manual.read_bytes(), src.read_bytes())
                # Exercise both directions through two real endpoint processes.
                for i, (sender, receiver, ip) in enumerate(((a, b, ip_a), (b, a, ip_b)), 1):
                    target = "nwt:" + receiver.uid
                    self.assertEqual(sender.request("offer", target=target, path=str(src)), "ok")
                    out = sender.take("file", direction="out")
                    inc = receiver.take("file", direction="in")
                    self.assertEqual(receiver.request("direct", key=inc["key"]), "file-unavailable")
                    self.assertEqual(sender.request("direct", key=out["key"]), "direct-unavailable")
                    self.assertEqual(receiver.request("configure", targets=[ip], directReceiveDir=str(dest), nick="自动"), "ok")
                    sender.take("peer", uid=receiver.uid, name="自动", directFile=True)
                    self.assertEqual(sender.request("direct", key=out["key"]), "ok")
                    self.assertEqual(sender.request("direct", key=out["key"]), "direct-unavailable")
                    check = receiver.take("directFileRequest", uid=sender.uid, key=inc["key"])
                    self.assertEqual(receiver.request("answerDirectFile", key=inc["key"], token=check["token"],
                                                      directory=str(dest)), "ok")
                    saved = receiver.take("fileState", key=inc["key"], state="saved")
                    sender.take("fileState", key=out["key"], state="served")
                    self.assertEqual(saved["savedName"], f"图表 ({i}).csv")
                    self.assertEqual(Path(saved["savedPath"]).read_bytes(), src.read_bytes())
                    self.assertEqual(sender.request("direct", key=out["key"]), "file-unavailable")
                    for end, transfer in ((sender, out), (receiver, inc)):
                        counts = [e["transferred"] for e in end.history
                                  if e["event"] == "fileProgress" and e["key"] == transfer["key"]]
                        self.assertEqual(counts, sorted(set(counts)))
                        self.assertEqual((counts[0], counts[-1]), (0, src.stat().st_size))
                        self.assertFalse(any(e["event"] == "file" for e in end.history))
            self.assertEqual((dest / src.name).read_bytes(), b"keep")

    def test_direct_requires_current_peer_and_permission_on_both_connections(self):
        uid, ip = "a" * 32, "127.0.0.2"
        conf = dict(uid="b" * 32, nick="发送方", bind="127.0.0.1", targets=[ip], discoveryPort=0, enetPort=0)
        with tempfile.TemporaryDirectory() as d, patch("endpoint.emit") as event, closing(Endpoint(conf)) as ep:
            src = Path(d) / "report.csv"
            src.write_bytes(b"v1")
            ep.send_slot = Mock(return_value=True)
            ep.slots = {slot: dict(uid=uid, ip=ip, port=9012) for slot in (1, 2)}
            ep.by_uid[uid] = 2
            hello = encode_payload(1000, profile("同事", "c" * 32, 9001, allow_direct=True))
            for slot in (1, 2):
                ep.on_data(slot, ep.slots[slot], hello)
            self.assertTrue(event.call_args.kwargs["directFile"])
            self.assertEqual(ep.command(dict(op="offer", target="nwt:" + uid, path=str(src))), "ok")
            key = event.call_args.kwargs["key"]
            task_id = ElementTree.fromstring(ep.send_slot.call_args.args[2]).findtext("TASK_ID")
            ep.send_slot.reset_mock()
            request = dict(op="direct", key=key)
            # A change on the other connection applies to this pending offer too.
            for body in (fields(ACTIVE_SEND=0), fields(ACTIVE_SEND="1") + fields(ACTIVE_SEND="0"),
                         fields(ACTIVE_SEND="unknown"), "<INFO><ACTIVE_SEND>0</ACTIVE_SEND></INFO>"):
                ep.on_data(1, ep.slots[1], encode_payload(1003, doc("X_CHANGE_INFO", body)))
                self.assertFalse(event.call_args.kwargs["directFile"])
                self.assertEqual(ep.command(request), "direct-unavailable")
            ep.on_data(2, ep.slots[2], encode_payload(1003, doc("X_CHANGE_INFO", fields(ACTIVE_SEND=1))))
            ep.on_data(1, ep.slots[1], encode_payload(1003, doc("X_CHANGE_INFO", fields(NAME="改名"))))
            self.assertTrue(event.call_args.kwargs["directFile"])
            ep.forget(2)
            with patch.dict(ep.slots[1], ip="127.0.0.3"):
                self.assertEqual(ep.command(request), "direct-unavailable")
            with patch.dict(ep.by_uid, clear=True):
                self.assertEqual(ep.command(request), "direct-unavailable")
            ep.send_slot.assert_not_called()
            ep.send_slot.return_value = False
            self.assertEqual(ep.command(request), "network")
            ep.send_slot.return_value = True
            self.assertEqual(ep.command(request), "ok")
            self.assertEqual(ep.command(request), "direct-unavailable")
            self.assertEqual(ep.send_slot.call_count, 2)
            for call in ep.send_slot.call_args_list:
                self.assertEqual(call.args[:2], (1, 1010))
                self.assertEqual(call.args[2], doc("X_OPERATE_SEND_FILE", fields(TASK_ID=task_id, OP=2)))
            self.assertEqual(ep.command(dict(op="cancel", key=key)), "ok")
            self.assertEqual(ep.command(request), "file-unavailable")

    def test_late_ready_does_not_restore_revoked_direct_permission(self):
        uid, ip = "a" * 32, "127.0.0.2"
        conf = dict(uid="b" * 32, nick="发送方", bind="127.0.0.1", targets=[ip], discoveryPort=0, enetPort=0)
        hello = encode_payload(1000, profile("接收方", "c" * 32, 9001, allow_direct=True))
        ready = encode_payload(1018, doc("X_READY", fields(USER_ID=uid)))
        disable = encode_payload(1003, doc("X_CHANGE_INFO", fields(ACTIVE_SEND=0)))
        with patch("endpoint.emit") as event, closing(Endpoint(conf)) as ep:
            for slot in (1, 2):
                peer = ep.slots[slot] = dict(ip=ip, port=9012, card=uid)
                ep.on_data(slot, peer, hello)
            ep.on_data(1, ep.slots[1], ready)
            self.assertTrue(event.call_args.kwargs["directFile"])
            ep.on_data(1, ep.slots[1], disable)
            ep.on_data(2, ep.slots[2], ready)
            self.assertFalse(event.call_args.kwargs["directFile"])
            self.assertFalse(ep.can_request_direct(uid, ip))
            ep.forget(2)
            self.assertFalse(ep.can_request_direct(uid, ip))

    def test_direct_rejects_stale_changed_and_already_claimed_files(self):
        uid, ip = "a" * 32, "127.0.0.1"
        permitted = Mock(return_value=True)
        with tempfile.TemporaryDirectory() as d, closing(Files(ip, Mock(), Mock(return_value=True))) as files:
            src = Path(d) / "report.txt"
            src.write_bytes(b"v1")
            self.assertEqual(files.offer(uid, ip, src), "ok")
            key = files.emit.call_args.kwargs["key"]
            task = files.tasks[key]
            files.signal.reset_mock()
            for overrides in (dict(size=MAX_DIRECT_BYTES + 1), dict(name=".hidden")):
                with patch.dict(task, **overrides):
                    self.assertEqual(files.request_direct(key, permitted), "direct-unavailable")
            for overrides in (dict(expires=0), dict(sock=object()), dict(state="served")):
                with patch.dict(task, **overrides):
                    self.assertEqual(files.request_direct(key, permitted), "file-unavailable")
            src.write_bytes(b"new content")
            self.assertEqual(files.request_direct(key, permitted), "file-unavailable")
            ack = ElementTree.fromstring(doc("X_OPERATE_RECV_FILE", fields(TASK_ID=task["task"], OP=2)))
            files.operate(uid, 1011, ack, ip)
            permitted.reset_mock()
            self.assertEqual(files.request_direct(key, permitted), "file-unavailable")
            permitted.assert_not_called()
            files.signal.assert_not_called()
            self.assertEqual(files.action(key, "cancel"), "ok")

    def test_file_progress_is_coalesced_and_never_follows_completion(self):
        with closing(Files("127.0.0.1", Mock(), Mock())) as files:
            t = files.create("a" * 32, "127.0.0.1", 1, 1, "report.txt", 1000, "out")
            files.tasks[t["key"]] = t
            with patch("files.time.monotonic", return_value=10) as clock:
                for done in (0, 1, 100, 225):
                    t["transferred"] = done
                    files.tick()
                clock.return_value += 0.25
                files.tick()
                t["transferred"] = 1000
                files.events.put((t, "served"))
                files.tick()
                clock.return_value += 1
                files.tick()
            self.assertEqual([(e.args[0], e.kwargs.get("transferred")) for e in files.emit.call_args_list],
                             [("fileProgress", 0), ("fileProgress", 225), ("fileProgress", 1000), ("fileState", None)])

    def test_saved_file_reports_completion_to_the_classic_sender(self):
        signal = Mock()
        files = Files("127.0.0.1", Mock(), signal)
        self.addCleanup(files.close)
        for size in (0, 92800):
            with self.subTest(size=size):
                task = files.create("a" * 32, "127.0.0.1", 1, 11341, "原厂.txt", size, "in")
                files.tasks[task["key"]] = task
                task["savedPath"] = str(Path.cwd() / task["name"])
                files.events.put((task, "saved"))
                files.tick()
                signal.assert_called_once()
                uid, command, body = signal.call_args.args
                self.assertEqual((uid, command), (task["uid"], 1012))
                root = ElementTree.fromstring(body)
                self.assertEqual(root.tag, "X_PROGRESS_RECV_FILE")
                self.assertEqual({item.tag: item.text for item in root}, {
                    "TASK_ID": "1", "TOTAL_SIZE": str(size), "RECVD_SIZE": str(size), "SPEED": "已完成",
                })
                signal.reset_mock()

    def test_file_publication_and_cancellation_order(self):
        for case in ("normal", "before", "pending", "after", "close", "write-error", "local-cancel"):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as d:
                self.check_file_publication(Path(d).resolve(), case)

    def check_file_publication(self, folder, case):
        ip, uid = "127.0.0.1", "a" * 32
        sent, recv = Mock(return_value=True), Mock(return_value=True)
        src = folder / "原稿.txt"
        src.write_bytes(b"content" * 12000)
        dest = folder / "接收"
        dest.mkdir()
        path = dest / src.name
        save_new = case in ("before", "pending")
        if save_new:
            path.write_bytes(b"existing")
        with closing(Files(ip, Mock(), sent)) as source, closing(Files(ip, Mock(), recv)) as target:
            # One slot lets us wait for each real worker's cleanup without processing queued results.
            source.limit = threading.BoundedSemaphore(1)
            target.limit = threading.BoundedSemaphore(1)
            self.assertEqual(source.offer(uid, ip, src), "ok")
            offer = ElementTree.fromstring(sent.call_args.args[2])
            target.incoming(uid, ip, source.port, offer)
            key = target.emit.call_args.kwargs["key"]
            cancel = ElementTree.fromstring(doc("X_OPERATE_SEND_FILE", fields(TASK_ID=offer.findtext("TASK_ID"), OP=1)))

            def chunks(*args):
                yield from receive_chunks(*args)
                if case == "before":
                    # All bytes received, but the temporary file has not been published yet.
                    target.operate(uid, 1010, cancel, ip)

            with patch("files.receive_chunks", chunks):
                choice = dest if case == "write-error" else path
                self.assertEqual(target.action(key, "saveNew" if save_new else "save", str(choice)), "ok")
                self.assertTrue(select.select([source.server], [], [], 5)[0])
                source.tick()
                for worker in (source, target):
                    self.assertTrue(worker.limit.acquire(timeout=5))
                    worker.limit.release()

            if case == "pending":
                target.operate(uid, 1010, cancel, ip)
            if case == "close":
                ep = Endpoint.__new__(Endpoint)
                ep.files, ep.images, ep.net, ep.discovery = target, Mock(), Mock(), Mock()
                ep.broadcast_listener = None
                ep.by_uid = {uid: 0}
                ep.send_slot = lambda slot, cmd, body: recv(uid, cmd, body)
                target.signal = ep.send_to
                ep.close()
            else:
                target.tick()
                if case == "after":
                    target.operate(uid, 1010, cancel, ip)
                target.tick()
            events = [c.kwargs for c in target.emit.call_args_list if c.args == ("fileState",)]
            outcome = {"before": "cancelled", "write-error": "failed"}.get(case, "saved")
            self.assertEqual([e["state"] for e in events], ["saving", outcome])
            self.assertEqual(events[-1]["key"], key)
            if save_new:
                self.assertEqual(path.read_bytes(), b"existing")
            self.assertFalse(list(dest.glob(".teahouse-nwt-*")))
            if outcome == "saved":
                saved = dest / "原稿 (1).txt" if save_new else path
                self.assertEqual(events[-1]["savedName"], saved.name)
                self.assertEqual(events[-1]["savedPath"], str(saved))
                self.assertEqual(saved.read_bytes(), src.read_bytes())
                commands = [1011, 1012, 1017] if case == "close" else [1011, 1012]
                self.assertEqual([c.args[1] for c in recv.call_args_list], commands)
                receipt = ElementTree.fromstring(recv.call_args_list[1].args[2])
                self.assertEqual(receipt.findtext("TASK_ID"), offer.findtext("TASK_ID"))
                self.assertEqual(receipt.findtext("RECVD_SIZE"), offer.findtext("SIZE"))
            else:
                self.assertNotIn("savedPath", events[-1])
                self.assertEqual(list(dest.iterdir()), [path] if save_new else [])
                self.assertNotIn(1012, [c.args[1] for c in recv.call_args_list])
                if outcome == "failed":
                    failure = ElementTree.fromstring(recv.call_args.args[2])
                    self.assertEqual(failure.findtext("OP"), "1")
                    source.operate(uid, 1011, failure, ip)
                    self.assertEqual(target.action(key, "decline"), "ok")
            self.assertFalse(target.tasks)
            if case == "local-cancel":
                self.assertEqual(source.action(source.emit.call_args.kwargs["key"], "cancel"), "disabled")
                sent.assert_called_once()
            source.tick()
            self.assertEqual(source.emit.call_args.kwargs["state"], "cancelled" if outcome == "failed" else "served")
            self.assertFalse(source.tasks)

    def test_classic_direct_files_require_matching_sender_action_and_never_replace(self):
        ip, uid = "127.0.0.1", "a" * 32
        sent, recv = Mock(return_value=True), Mock(return_value=True)
        source, target = Files(ip, Mock(), sent), Files(ip, Mock(), recv)
        self.addCleanup(source.close)
        self.addCleanup(target.close)
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            dest = root / "接收"
            dest.mkdir()
            target.direct_dir = direct_directory(str(dest))
            name = "设计.txt"
            (dest / name).write_bytes(b"existing")
            (root / name).write_bytes("联调 classic".encode())
            requests = []
            for _ in range(2):
                self.assertEqual(source.offer(uid, ip, root / name), "ok")
                offer = ElementTree.fromstring(sent.call_args.args[2])
                offer.find("NAME").text = "C:\\lab\\" + name
                target.incoming(uid, ip, source.port, offer)
                requests.append(ElementTree.fromstring(doc("X_OPERATE_SEND_FILE", fields(TASK_ID=offer.findtext("TASK_ID"), OP=2))))
            recv.assert_not_called()
            # Wrong direction, account, address and task number all leave the normal offer pending.
            for who, cmd, addr in ((uid, 1011, ip), ("b" * 32, 1010, ip), (uid, 1010, "127.0.0.2")):
                target.operate(who, cmd, requests[0], addr)
            target.operate(uid, 1010, ElementTree.fromstring("<X_OPERATE_SEND_FILE><TASK_ID>0</TASK_ID><OP>2</OP></X_OPERATE_SEND_FILE>"), ip)
            self.assertTrue(all(t["state"] == "offered" for t in target.tasks.values()))
            recv.assert_not_called()
            self.assertEqual(list(dest.iterdir()), [dest / name])

            for req in requests:
                target.operate(uid, 1010, req, ip)
                event = target.emit.call_args
                self.assertEqual(event.args, ("directFileRequest",))
                key, token = event.kwargs["key"], event.kwargs["token"]
                self.assertEqual(target.authorize_direct(key, "stale", str(dest)), "disabled")
                # A cached allowed profile cannot authorize a transfer after the local app opts out.
                self.assertEqual(target.authorize_direct(key, token, ""), "disabled")
                self.assertEqual(target.authorize_direct(key, token, str(dest)), "disabled")
                target.operate(uid, 1010, req, ip)
                token = target.emit.call_args.kwargs["token"]
                self.assertEqual(target.authorize_direct(key, token, str(dest)), "ok")
                target.operate(uid, 1010, req, ip)  # Duplicate delivery while saving
            until = time.monotonic() + 5
            while target.tasks and time.monotonic() < until:
                source.tick()
                target.tick()
                time.sleep(.005)
            self.assertFalse(target.tasks)
            self.assertEqual((dest / name).read_bytes(), b"existing")
            self.assertEqual(sorted(p.name for p in dest.iterdir()), sorted([name, "设计 (1).txt", "设计 (2).txt"]))
            saved = [call.kwargs for call in target.emit.call_args_list if call.kwargs.get("state") == "saved"]
            self.assertEqual({(item["savedName"], Path(item["savedPath"])) for item in saved},
                             {(f"设计 ({i}).txt", dest / f"设计 ({i}).txt") for i in (1, 2)})
            for i in (1, 2):
                self.assertEqual((dest / f"设计 ({i}).txt").read_bytes(), (root / name).read_bytes())
            self.assertEqual(sorted(call.args[1] for call in recv.call_args_list), [1011, 1011, 1012, 1012])
            target.operate(uid, 1010, requests[0], ip)  # A late action cannot recreate a completed task.
            self.assertEqual(recv.call_count, 4)

    @unittest.skipUnless(sys.platform in ("linux", "darwin"), "POSIX exclusive rename")
    def test_direct_publish_when_hard_links_are_unavailable(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "existing.txt").write_bytes(b"keep")
            (root / "sample.txt").symlink_to(root / "existing.txt")
            (root / ".partial").write_bytes(b"new")
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                with patch("files.os.link", side_effect=OSError(errno.EOPNOTSUPP, "no hard links")):
                    self.assertEqual(publish_direct(".partial", root / "sample.txt", fd), "sample (1).txt")
            finally:
                os.close(fd)
            self.assertTrue((root / "sample.txt").is_symlink())
            self.assertEqual((root / "existing.txt").read_bytes(), b"keep")
            self.assertEqual((root / "sample (1).txt").read_bytes(), b"new")
            self.assertFalse((root / ".partial").exists())

    def test_direct_file_consent_size_and_ambiguous_offers_fall_back_to_manual(self):
        uid, ip = "a" * 32, "127.0.0.1"
        ep = Endpoint(dict(uid="b"*32, nick="receiver", bind=ip, discoveryPort=0, enetPort=0))
        self.addCleanup(ep.close)
        ep.files.signal = Mock()
        ep.files.emit = Mock()
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d).resolve()
            def configure(directory):
                ep.command(dict(op="configure", directReceiveDir=directory))
                return ElementTree.fromstring(ep.profile()).findtext("INFO/ACTIVE_SEND")
            self.assertEqual(configure(str(folder)), "1")
            self.assertEqual(configure(""), "0")
            for task, (name, size, permit) in enumerate([
                ("ordinary.txt", 7, False), ("huge.txt", MAX_DIRECT_BYTES + 1, True),
                ("..\\outside.txt", 7, True), ("NUL.txt", 7, True), (".profile", 7, True),
                ("same-id.txt", 7, True), ("ambiguous.txt", 7, True),
            ], 1):
                self.assertEqual(configure(str(folder) if permit else ""), "1" if permit else "0")
                offer = ElementTree.fromstring(doc("X_SEND_FILE", fields(TASK_ID=task, FILE_ID=task, NAME=name, SIZE=size, OFFLINE=0)))
                ep.files.incoming(uid, ip, 9013, offer)
                if name == "same-id.txt":
                    offer.find("FILE_ID").text = "99"
                    ep.files.incoming(uid, ip, 9013, offer)
                req = ElementTree.fromstring(doc("X_OPERATE_SEND_FILE", fields(TASK_ID=task, OP=2)))
                if name == "ambiguous.txt":
                    ElementTree.SubElement(req, "OP").text = "1"
                ep.files.emit.reset_mock()
                ep.files.operate(uid, 1010, req, ip)
                if ep.files.emit.called:
                    action = ep.files.emit.call_args.kwargs
                    ep.files.authorize_direct(action["key"], action["token"], str(folder) if permit else "")
                self.assertEqual(ep.files.tasks[f"native-file/in/{uid}/{task}"]["state"], "offered")
            ep.files.signal.assert_not_called()
            self.assertEqual(list(folder.iterdir()), [])
            self.assertEqual(configure(str(folder / "missing")), "0")
            self.assertEqual(configure("relative"), "0")
            if os.name == "posix":
                (folder / "alias").symlink_to(folder, target_is_directory=True)
                self.assertEqual(configure(str(folder / "alias")), "0")

    def test_web_links_in_private_and_group_messages(self):
        url = "https://example.org/项目?a=1&b=two%20words#进度"
        sender = dict(uid="a" * 32, ip="127.0.0.2", name="Sender")
        for cmd, tag in ((1004, "X_SEND_MSG"), (3011, "X_QGROUP_SEND_MSG")):
            for item in (
                {"txt": {"t": "url", "v": url}},
                {"txt": {"t": "link", "v": url}},
                {"url": {"t": "normal", "v": url}},
                {"link": {"href": url, "v": "项目地址"}},
                {"url": url},
                {"lnk": url},
                {"lnk": {"t": "normal", "v": url}},
                {"lnk": {"v": {"href": url, "text": "项目地址"}}},
                {"lnk": {"target": url, "v": "https://unrelated.invalid"}},
                {"txt": {"t": "normal", "v": "显示名称", "href": url}},
                {"txt": {"t": "lnk", "v": {"url": url}}},
            ):
                with self.subTest(cmd=cmd, item=item):
                    rich = json.dumps(dict(app="shiyeline", type="1", dt=[item]), ensure_ascii=False)
                    wire = encode_payload(cmd, doc(tag, fields(MSG_ID=19, QGROUP_ID="b" * 32, MSG=rich)))
                    ep = Endpoint.__new__(Endpoint)
                    ep.seen, ep.receipts = OrderedDict(), OrderedDict()
                    ep.groups, ep.images = Mock(), Mock()
                    ep.send_slot, ep.feedback = Mock(), Mock()
                    with patch("endpoint.emit") as emit:
                        ep.on_data(0, sender, wire)
                        emit.assert_called_once()
                        self.assertEqual(emit.call_args.kwargs["text"], url)
                        self.assertIsNone(emit.call_args.kwargs["parts"])
                    ep.feedback.assert_not_called()
                    ep.images.offer.assert_not_called()
                    self.assertEqual(list(ep.receipts.values()), [(url, True)] if cmd == 1004 else [])

    def test_classic_format_runs_and_link_order(self):
        sender = dict(uid="a" * 32, ip="127.0.0.2", name="Sender")
        url = "https://intranet.example.org:8443/文档?key=a%20b&name=test"
        address = "10.0.0.8:8080/path#二"
        entries = [
            {"txt": {"v": "今日文档"}}, {"fmt": {"t": "nl"}}, {"lnk": {"v": url}},
            {"fmt": {"t": "font"}}, {"txt": {"t": "normal", "v": ""}}, {"txt": "，查收"},
            {"img": {"t": "feihu", "v": "1251"}}, {"fmt": "nl"}, {"lnk": address},
            {"lnk": {"v": "www.example.org/team"}}, {"br": {}},
            {"txt": {"t": "normal", "v": url[:14]}}, {"txt": {"t": "normal", "v": url[14:]}},
        ]
        expected = f"今日文档\n{url}，查收😀\n{address}www.example.org/team\n{url}"
        for cmd, tag in ((1004, "X_SEND_MSG"), (3011, "X_QGROUP_SEND_MSG")):
            rich = json.dumps(dict(app="shiyeline", type=0, dt=entries), ensure_ascii=False)
            wire = encode_payload(cmd, doc(tag, fields(MSG_ID=19, QGROUP_ID="b" * 32, MSG=rich)))
            ep = Endpoint.__new__(Endpoint)
            ep.seen, ep.receipts = OrderedDict(), OrderedDict()
            ep.groups, ep.images = Mock(), Mock()
            ep.send_slot, ep.feedback = Mock(), Mock()
            with patch("endpoint.emit") as emit:
                ep.on_data(0, sender, wire)
                emit.assert_called_once()
                self.assertEqual(emit.call_args.kwargs["text"], expected)
                self.assertEqual(emit.call_args.kwargs["parts"], [
                    {"kind": "text", "text": expected, "linkRanges": [[5, 5 + len(url)]]}
                ])
            ep.feedback.assert_not_called()
            ep.images.offer.assert_not_called()

    def test_sql_fragments_preserve_exact_spacing_and_full_length(self):
        url = "https://example.org/path?a=1&b=2"
        entries = [
            {"txt": "SELECT "}, {"lnk": "t.id"}, {"fmt": "font"}, {"txt": ",\t"},
            {"txt": {"t": "url", "v": "t.name"}}, {"txt": "  FROM "}, {"lnk": "app.users"},
            {"txt": " t\r\n\tWHERE "}, {"lnk": "t.id"}, {"txt": "=1 AND host='"},
            {"lnk": "10.0.0.8"}, {"txt": "' AND price>="}, {"lnk": "1.25"},
            {"txt": " AND note='  保留  空格  ' AND url='"}, {"lnk": url}, {"txt": "';\n"},
        ]
        sql = ("SELECT t.id,\tt.name  FROM app.users t\r\n\tWHERE t.id=1 AND host='10.0.0.8' "
               "AND price>=1.25 AND note='  保留  空格  ' AND url='" + url + "';\n")
        prefix = "-- 😀" + "字" * (4096 - len(sql) - 5) + "\n"
        expected = prefix + sql
        rich = json.dumps(dict(app="shiyeline", type=0, dt=[{"txt": prefix}] + entries), ensure_ascii=False)
        for cmd, tag in ((1004, "X_SEND_MSG"), (3011, "X_QGROUP_SEND_MSG")):
            message = doc(tag, fields(MSG_ID=20, QGROUP_ID="b" * 32, MSG=rich))
            root = parse_doc(*decode_payload(encode_payload(cmd, message)))
            self.assertEqual(read_content(root), ("text", [
                {"kind": "text", "text": expected,
                 "linkRanges": [[expected.index(url), expected.index(url) + len(url)]]}
            ]))

    def test_outgoing_json_in_sql_keeps_colons_and_whitespace(self):
        text = """SELECT '{"id": 1, "title": "a  b"}' AS body;\n\t-- 中文 &nbsp;"""
        for gid in (None, "b" * 32):
            cmd = 3011 if gid else 1004
            root = parse_doc(*decode_payload(encode_payload(cmd, text_doc(text, "21", gid))))
            self.assertEqual(read_content(root), ("text", [{"kind": "text", "text": text}]))

    def test_recall_and_receipt_do_not_replay_the_original(self):
        sender = dict(uid="a" * 32, ip="127.0.0.2", name="Sender")
        entries = [
            {"txt": {"t": "compatible", "v": "请升级"}},
            {"retrieve": {"m": "https://private.example.org/a", "v": "c" * 32}},
        ]
        for cmd, tag in ((1004, "X_SEND_MSG"), (3011, "X_QGROUP_SEND_MSG")):
            ep = Endpoint.__new__(Endpoint)
            ep.seen, ep.receipts = OrderedDict(), OrderedDict()
            ep.groups, ep.images = Mock(), Mock()
            ep.send_slot, ep.feedback = Mock(), Mock()
            with patch("endpoint.emit") as emit:
                for kind in ("8", "4", "4"):
                    rich = json.dumps(dict(app="shiyeline", type=kind, dt=entries))
                    wire = encode_payload(cmd, doc(tag, fields(MSG_ID=19, QGROUP_ID="b" * 32, RECEIPT=1, MSG=rich)))
                    ep.on_data(0, sender, wire)
                emit.assert_called_once()
                notice = emit.call_args.kwargs
                self.assertEqual(notice["notice"], "native-recall-request")
                self.assertEqual(notice["text"], "")
                self.assertNotIn("parts", notice)
                self.assertEqual(notice["gid"], "b" * 32 if cmd == 3011 else None)
            ep.feedback.assert_not_called()
            self.assertFalse(ep.receipts)
            self.assertEqual(ep.send_slot.call_count, 3 if cmd == 1004 else 0)

        for entry in ({"retrieve": {"v": "invalid"}}, {"lnk": "https://example.org"}):
            msg = json.dumps(dict(app="shiyeline", type="4", dt=[entry]))
            root = parse_doc(1004, doc("X_SEND_MSG", fields(MSG=msg)).encode())
            self.assertEqual(read_content(root), ("unsupported", [{"kind": "unavailable"}]))

    def test_link_boundaries_and_unavailable_content(self):
        def parts(entries):
            msg = json.dumps(dict(app="shiyeline", type="0", dt=entries))
            return read_content(parse_doc(1004, doc("X_SEND_MSG", fields(MSG=msg)).encode()))[1]

        url = "http://10.0.0.8:8080/doc?id=1&mode=2"
        other = "https://example.org/plan"
        link = {"txt": {"t": "url", "v": url}}
        digest = "b" * 32
        for address in ("office:8080/wiki", "oa-01:8443", "localhost:8000", "wiki.corp/page", "[::1]:8080/a"):
            with self.subTest(address=address):
                for entry in ({"lnk": {"v": address}}, {"txt": {"t": "link", "v": address}}):
                    self.assertEqual(parts([entry]), [{"kind": "text", "text": address}])
        for invalid in ("office:0/wiki", "office:65536", "office:not-port", "example.org:/", "a..b:8080",
                        "javascript:1234", "file:55", "mailto:a@b.test", "foo@bar.local:8080", "-bad:4000"):
            with self.subTest(invalid=invalid):
                self.assertEqual(parts([{"lnk": invalid}]), [{"kind": "unavailable", "image": False}])
        self.assertEqual(parts([{"txt": {"t": "other", "v": "office:8080/wiki"}}]),
                         [{"kind": "unavailable", "image": False}])
        offset = len(other) + 1
        self.assertEqual(parts([{"txt": {"t": "normal", "v": other + "/"}}, link]),
                         [{"kind": "text", "text": other + "/" + url, "linkRanges": [[offset, offset + len(url)]]}])
        self.assertEqual(parts([link, {"txt": {"t": "normal", "v": "，请查收"}}]),
                         [{"kind": "text", "text": url + "，请查收", "linkRanges": [[0, len(url)]]}])
        self.assertEqual(parts([
            {"txt": {"t": "normal", "v": "Docs"}}, link, {"link": {"v": other}},
            {"txt": {"t": "normal", "v": "请查收"}},
            {"img": {"t": "feihu", "v": "8|" + digest}},
            {"txt": {"t": "normal", "v": "地址："}}, link,
        ]), [
            {"kind": "text", "text": "Docs" + url + other + "请查收",
             "linkRanges": [[4, 4 + len(url)], [4 + len(url), 4 + len(url + other)]]},
            {"kind": "image", "fileId": 8, "key": digest},
            {"kind": "text", "text": "地址：" + url, "linkRanges": [[3, 3 + len(url)]]},
        ])
        for invalid in ("file:///tmp/a", "javascript:alert(1)", "http://", "https://[", "http://a:bad/",
                        "https://example.org/\nnext", '<a href="https://example.org/">doc</a>', None, 5):
            with self.subTest(invalid=invalid):
                self.assertEqual(parts([{"txt": {"t": "link", "v": invalid}}]),
                                 [{"kind": "unavailable", "image": False}])
                self.assertEqual(parts([{"lnk": {"href": invalid, "v": url}}]),
                                 [{"kind": "unavailable", "image": False}])
        for key in ("file", "file2", "retrieve"):
            self.assertEqual(parts([{key: {"v": url}, "lnk": url}, link]),
                             [{"kind": "unavailable", "image": False}, {"kind": "text", "text": url}])
        self.assertEqual(parts([{"img": {"t": "feihu", "v": url}}, {"unknown": {"url": url}}, link]), [
            {"kind": "unavailable", "image": True},
            {"kind": "unavailable", "image": False},
            {"kind": "text", "text": url},
        ])
        # A partial URL could point to a different address.
        prefix = "x" * 4080
        self.assertEqual(parts([{"txt": {"t": "normal", "v": prefix}}, link]),
                         [{"kind": "text", "text": prefix}, {"kind": "unavailable"}])
        self.assertEqual(parts([{"txt": {"v": prefix + " " + url[:9]}}, {"txt": {"v": url[9:]}}]),
                         [{"kind": "text", "text": prefix + " "}, {"kind": "unavailable"}])
        image = {"img": {"t": "feihu", "v": "8|" + digest}}
        full = parts([{"txt": {"v": prefix * 2}}] + [image] * 255)
        self.assertEqual(len(full), 256)
        self.assertEqual([part["kind"] for part in full], ["text"] + ["image"] * 255)

    def test_receipt_and_mixed_content(self):
        message = "中文 and English <&> 🍵😀😍👍🍎\n"
        for gid in (None, uuid.uuid4().hex):
            cmd = 3011 if gid else 1004
            encoded = encode_payload(cmd, text_doc(message, "123", gid))
            root = parse_doc(*decode_payload(encoded))
            self.assertEqual(read_content(root), ("text", [{"kind": "text", "text": message}]))
        seen = parse_doc(1004, text_doc(message, "123", receipt=True).encode())
        self.assertEqual(read_content(seen), ("receipt", []))
        digest = "7b" * 16
        items = [
            {"txt": {"v": message, "t": "normal"}},
            {"img": {"t": "feihu", "v": "1251"}},
            {"img": {"t": "feihu", "v": "25387|" + digest}},
            {"txt": {"v": "middle", "t": "normal"}},
            {"img": {"t": "feihu", "v": "file:///tmp/photo.png"}},
            {"unknown": {}},
            {"img": {"t": "feihu", "v": "25388|" + digest}},
            {"txt": {"v": " 尾\n", "t": "normal"}},
        ]
        parts = [
            {"kind": "text", "text": message + "😀"},
            {"kind": "image", "fileId": 25387, "key": digest},
            {"kind": "text", "text": "middle"},
            {"kind": "unavailable", "image": True},
            {"kind": "unavailable", "image": False},
            {"kind": "image", "fileId": 25388, "key": digest},
            {"kind": "text", "text": " 尾\n"},
        ]
        for cmd, tag in ((1004, "X_SEND_MSG"), (3011, "X_QGROUP_SEND_MSG")):
            rich = json.dumps({"app": "shiyeline", "type": "1", "dt": items})
            body = fields(MSG_ID="19", QGROUP_ID="b" * 32, MSG=rich)
            root = parse_doc(cmd, doc(tag, body).encode())
            self.assertEqual(read_content(root), ("requested", parts))
            endpoint = Endpoint.__new__(Endpoint)
            endpoint.seen, endpoint.receipts, endpoint.feedback_at = OrderedDict(), OrderedDict(), {}
            endpoint.groups, endpoint.images = Mock(), Mock()
            endpoint.send_slot, endpoint.send_to = Mock(return_value=True), Mock(return_value=True)
            sender = dict(uid="a" * 32, ip="127.0.0.2", filePort=9900, name="Sender")
            wire = encode_payload(cmd, doc(tag, body))
            with patch("endpoint.emit") as emit:
                if cmd == 3011:
                    endpoint.groups.permits.return_value = False
                    endpoint.on_data(0, sender, wire)
                    emit.assert_not_called()
                    endpoint.images.offer.assert_not_called()
                    endpoint.groups.permits.return_value = True
                for _ in range(2):
                    endpoint.on_data(0, sender, wire)
                self.assertEqual(emit.call_count, 1)
                self.assertEqual(len(emit.call_args[1]["parts"]), len(parts))
                self.assertEqual(endpoint.images.offer.call_count, 2)
                self.assertEqual(endpoint.send_slot.call_count, 2 if cmd == 1004 else 0)
                self.assertEqual(len(endpoint.receipts), 1 if cmd == 1004 else 0)
                endpoint.send_to.reset_mock()
                for _ in range(2):
                    endpoint.command(dict(op="read", uid=sender["uid"], nums=["19"]))
                self.assertEqual(endpoint.send_to.call_count, 1 if cmd == 1004 else 0)
        long = json.dumps(
            {
                "app": "shiyeline",
                "type": "0",
                "dt": [
                    {"txt": {"t": "normal", "v": "a" * 4200}},
                    {"img": {"t": "feihu", "v": "8|" + digest}},
                ],
            }
        )
        root = parse_doc(1004, doc("X_SEND_MSG", fields(MSG=long)).encode())
        self.assertEqual(
            read_content(root)[1],
            [
                {"kind": "text", "text": "a" * 4096},
                {"kind": "unavailable"},
                {"kind": "image", "fileId": 8, "key": digest},
            ],
        )
        self.assertIsNone(parse_doc(1004, b"<!DOCTYPE x><X_SEND_MSG/>"))

    def test_original_picker_in_private_and_group_chat(self):
        self.assertEqual({key for key in STOCK_FACES if key.isdigit()}, {str(i) for i in range(1251, 1335)})
        self.assertEqual(len(STOCK_FACES), 84 * 2 + 15)
        self.assertEqual((STOCK_FACES["101.gif"], STOCK_FACES["2001.gif"], STOCK_FACES["2017.gif"]),
                         ("😀", "😤[小作]", "🎉[儿童节]"))
        self.assertEqual([STOCK_FACES[k] for k in ("1252", "1289", "1294", "1334")],
                         ["🤭", "[抠鼻子]", "🤝", "💩"])
        entries = [{"img": {"t": "feihu", "v": key}} for key in STOCK_FACES]
        rich = json.dumps(dict(app="shiyeline", type="0", dt=entries))
        expected = "".join(STOCK_FACES.values())
        sender = dict(uid="a" * 32, ip="127.0.0.2", name="Sender")
        for cmd, tag in ((1004, "X_SEND_MSG"), (3011, "X_QGROUP_SEND_MSG")):
            endpoint = Endpoint.__new__(Endpoint)
            endpoint.seen, endpoint.receipts = OrderedDict(), OrderedDict()
            endpoint.groups, endpoint.images = Mock(), Mock()
            endpoint.send_slot, endpoint.feedback = Mock(), Mock()
            body = doc(tag, fields(MSG_ID="99", QGROUP_ID="b" * 32, MSG=rich))
            with patch("endpoint.emit") as emit:
                endpoint.on_data(0, sender, encode_payload(cmd, body))
                self.assertEqual(emit.call_args.kwargs["text"], expected)
                self.assertIsNone(emit.call_args.kwargs["parts"])
            endpoint.images.offer.assert_not_called()
            endpoint.feedback.assert_not_called()

    def test_every_picker_choice_sends_classic_art_in_private_and_group_chat(self):
        self.assertEqual(len(FACE_IDS), 99)
        self.assertEqual(set(FACE_IDS.values()), {str(i) for i in range(1251, 1335)} |
                         {key for key in STOCK_FACES if key.startswith("20") and len(key) == 8})
        for gid, cmd in ((None, 1004), ("a" * 32, 3011)):
            for token, wire_id in FACE_IDS.items():
                text = "甲 <&> " + token + " Hello"
                root = parse_doc(cmd, text_doc(text, "1", gid).encode())
                self.assertEqual(json.loads(root.findtext("MSG"))["dt"][1], {"img": {"t": "feihu", "v": wire_id}})
                self.assertEqual(read_content(root), ("text", [{"kind": "text", "text": text}]))
            mixed = "☀️🤭[偷笑]🤭😄[大笑2]🍎"
            root = parse_doc(cmd, text_doc(mixed, "1", gid).encode())
            self.assertEqual([p["img"]["v"] for p in json.loads(root.findtext("MSG"))["dt"]],
                             ["1311", "2002.gif", "1252", "1267", "1319"])

    def test_images_use_only_the_sender_offer_and_validate_the_transfer(self):
        uid, digest = "a" * 32, "9" * 32
        finished = Mock()
        images = Images("127.0.0.1", finished)
        self.addCleanup(images.close)
        with patch("images.download") as pull:
            images.load(uid, digest, "127.0.0.2")
            images.offer(uid, "127.0.0.2", 9013, {"key": digest, "fileId": 81})
            images.load(uid, digest, "127.0.0.3")
            pull.assert_not_called()
            self.assertEqual(finished.call_count, 2)

        # Limit, file ID and digest mismatch all leave the individual image unavailable.
        for fid, size, reason in ((82, 4, "protocol"), (81, MAX_IMAGE + 1, "size"), (81, 4, "checksum")):
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                listener.listen(1)

                def respond():
                    peer, _ = listener.accept()
                    with peer:
                        frame(peer, 1, 500)
                        peer.sendall(packet(2, 108, fid, size, 0))
                        if size == 4 and fid == 81:
                            frame(peer, 3, 108)
                            part = packet(4, 104, 81, 4, 0)
                            struct.pack_into("!I", part, 76, 4)
                            part[100:] = b"oops"
                            peer.sendall(part)

                worker = threading.Thread(target=respond, daemon=True)
                worker.start()
                with self.assertRaisesRegex(ImageFailure, reason):
                    download("127.0.0.1", "127.0.0.1", listener.getsockname()[1], 81, digest)
                worker.join(2)
                self.assertFalse(worker.is_alive())

    def test_classic_contact_photo_handshake_change_and_reset(self):
        endpoint = Endpoint.__new__(Endpoint)
        uid, ip = "a" * 32, "127.0.0.2"
        contact = {"uid": uid, "ip": ip, "name": "Contact"}
        endpoint.slots = {0: contact}
        endpoint.by_uid = {uid: 0}
        endpoint.register, endpoint.images, endpoint.allowed = Mock(), Mock(), Mock(return_value=True)
        digest = "54f752a8d4ac69dcd2cefff1b3117c44"
        face = '<USER_FACE id="1694">' + digest + '</USER_FACE>'
        hello = profile("Contact", "b" * 32, 9013).replace('<USER_FACE id="0"></USER_FACE>', face)
        with patch("endpoint.emit") as emit:
            endpoint.on_data(0, contact, encode_payload(1000, hello))
            self.assertEqual(emit.call_args.kwargs["avatar"], digest)
            endpoint.images.load_avatar.assert_not_called()
            endpoint.command({"op": "loadAvatar", "uid": uid, "key": digest})
            endpoint.images.load_avatar.assert_called_once_with(uid, digest, ip, 9013, 1694)
            endpoint.on_data(0, contact, encode_payload(1003, doc("X_CHANGE_INFO", fields(NAME="Renamed"))))
            self.assertEqual(emit.call_args.kwargs["avatar"], digest)
            endpoint.on_data(0, contact, encode_payload(1003, doc("X_CHANGE_INFO", '<USER_FACE id="0"/>')))
            self.assertIsNone(emit.call_args.kwargs["avatar"])
            endpoint.command({"op": "loadAvatar", "uid": uid, "key": digest})
            self.assertEqual(endpoint.images.load_avatar.call_count, 1)
            emit.assert_called_with("avatar", uid=uid, key=digest, data=None)

    def test_avatar_transfer_has_its_own_output_and_size_limit(self):
        address, uid = "127.0.0.1", "b" * 32
        digest = hashlib.md5(CLIPBOARD_PNG).hexdigest()
        for size in (len(CLIPBOARD_PNG), 128 * 1024 + 1):
            with self.subTest(size=size), socket.socket() as server:
                server.bind((address, 0))
                server.listen(1)
                def respond():
                    peer, _ = server.accept()
                    with peer:
                        frame(peer, 1, 500)
                        if size == len(CLIPBOARD_PNG):
                            serve_stream(peer, io.BytesIO(CLIPBOARD_PNG), 1694, size, 0)
                        else:
                            peer.sendall(packet(2, 108, 1694, size, 0))
                worker = threading.Thread(target=respond, daemon=True)
                worker.start()
                chat, photo = Mock(), Mock()
                images = Images(address, chat, avatar_complete=photo)
                try:
                    images.load_avatar(uid, digest, address, server.getsockname()[1], 1694)
                    until = time.monotonic() + 5
                    while not photo.called and time.monotonic() < until:
                        images.tick()
                        time.sleep(0.005)
                    args = photo.call_args.args
                    self.assertEqual(args[:3], (uid, digest, CLIPBOARD_PNG if size == len(CLIPBOARD_PNG) else None))
                    if size > len(CLIPBOARD_PNG):
                        self.assertEqual(args[3], "size")
                    chat.assert_not_called()
                finally:
                    images.close()
                    worker.join(2)

    def test_reverse_images_match_the_offer_and_serialize_one_senders_callbacks(self):
        callbacks, results = [], []
        address, uid = "127.0.0.1", "b" * 32
        data = {81: CLIPBOARD_PNG, 82: fixture_png(31, 17)}
        digests = {fid: hashlib.md5(blob).hexdigest() for fid, blob in data.items()}
        def signal(user, ip, token):
            self.assertEqual((user, ip), (uid, address))
            callbacks.append(token)
            return True
        images = Images(address, lambda *result: results.append(result), signal)
        self.addCleanup(images.close)
        def wait_for(condition):
            until = time.monotonic() + 5
            while not condition() and time.monotonic() < until:
                images.tick()
                time.sleep(0.005)
            self.assertTrue(condition(), (callbacks, results))
        def connect():
            sock = socket.create_connection((address, images.port), timeout=2)
            images.tick()
            return sock
        # Exercise callback sequencing independently of the OS's timeout for a dropped SYN.
        # The packaged UI test makes its own real direct connection to an unavailable port.
        with patch("images.download", side_effect=ConnectFailure("refused")):
            port = 9013
            for fid, digest in digests.items():
                images.offer(uid, address, port, {"fileId": fid, "key": digest})
                images.load(uid, digest, address)
                images.load(uid, digest, address)
            wait_for(lambda: len(callbacks) == 1)
            with connect() as interrupted:
                frame(interrupted, 1, 500)
            wait_for(lambda: len(callbacks) == 2)
            with connect() as stale:
                frame(stale, 1, 500)
                stale.sendall(packet(100, 560, callbacks[0]))
                self.assertEqual(stale.recv(1), b"")
            self.assertEqual(results, [])
            for index in range(2):
                wait_for(lambda: len(callbacks) == index + 2)
                with connect() as peer:
                    fid = struct.unpack_from("!Q", frame(peer, 1, 500), 40)[0]
                    peer.sendall(packet(100, 560, callbacks[index + 1]))
                    serve_stream(peer, io.BytesIO(data[fid]), fid, len(data[fid]), 0)
                wait_for(lambda: len(results) == index + 1)
                self.assertEqual(results[index], (uid, digests[fid], data[fid]))
        self.assertEqual(len(set(callbacks)), 3)

    def test_image_connection_failure_reasons(self):
        for code, expected in ((errno.ECONNREFUSED, "refused"), (errno.EHOSTUNREACH, "unreachable"),
                               (errno.ENETUNREACH, "unreachable"), (errno.EACCES, "permission"),
                               (errno.ETIMEDOUT, "timeout")):
            with self.subTest(code=code), patch("images.socket.create_connection", side_effect=OSError(code, "connect")), patch("images.time.sleep"):
                with self.assertRaisesRegex(ImageFailure, "^" + expected + "$"):
                    download("127.0.0.1", "127.0.0.1", 9013, 81, "a" * 32)

    def test_clipboard_picture_retries_an_interrupted_first_connection(self):
        data = CLIPBOARD_PNG
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen(2)
            listener.settimeout(5)

            def respond():
                for attempt in range(2):
                    conn, _ = listener.accept()
                    with conn:
                        frame(conn, 1, 500)
                        if attempt:
                            serve_stream(conn, io.BytesIO(data), 27, len(data), 0)

            worker = threading.Thread(target=respond, daemon=True)
            worker.start()
            self.assertEqual(download("127.0.0.1", "127.0.0.1", listener.getsockname()[1],
                                      27, "fba9f6bbf91bda6bba9b839ea3e1ee29"), data)
            worker.join(2)
            self.assertFalse(worker.is_alive())

    def test_owner_restores_only_accepted_members(self):
        own, yes, no, other = (uuid.uuid4().hex for _ in range(4))
        calls = []

        def send(user, cmd, body):
            calls.append((user, cmd, body))
            return True

        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "groups.json"
            groups = Groups(own, path, lambda *args, **kwargs: None, send)
            self.assertEqual(groups.create("项目小组", [yes, no], "群主"), "ok")
            gid = next(iter(groups.items))
            accept = parse_doc(
                3001, doc("X_QGROUP_INVITE_RSP", fields(QGROUP_ID=gid, ACTION=1)).encode()
            )
            refuse = parse_doc(
                3001, doc("X_QGROUP_INVITE_RSP", fields(QGROUP_ID=gid, ACTION=2)).encode()
            )
            groups.receive(3001, accept, other, "未知联系人")
            groups.receive(3001, refuse, no, "拒绝者")
            self.assertFalse(groups.permits(gid, other))
            self.assertFalse(groups.permits(gid, no))
            groups.receive(3001, accept, yes, "同事")
            self.assertTrue(groups.permits(gid, yes))
            self.assertIn((yes, 3003), [c[:2] for c in calls])
            self.assertNotIn((no, 3003), [c[:2] for c in calls])
            version = groups.items[gid]["version"]
            groups.receive(3001, accept, yes, "同事")
            self.assertEqual(groups.items[gid]["version"], version)
            groups = Groups(own, path, lambda *args, **kwargs: None, send)
            self.assertTrue(groups.permits(gid, yes))
            self.assertEqual(groups.items[gid]["pending"], [])
            groups.receive(
                3009, parse_doc(3009, doc("X_QGROUP_EXIT", fields(QGROUP_ID=gid)).encode()), yes
            )
            self.assertFalse(groups.permits(gid, yes))
            self.assertGreater(groups.items[gid]["version"], version)

    def test_group_invitation_owner_roster_and_restart(self):
        own, owner, other, gid = (uuid.uuid4().hex for _ in range(4))
        calls = []

        def signal(who, cmd, body):
            calls.append((who, cmd, body))
            return True

        info = (
            "<INFO>"
            + fields(
                QGROUP_ID=gid,
                QGROUP_MASTER=owner,
                QGROUP_NAME="讨论组",
                QGROUP_USER_VER=2,
                QGROUP_INFO_VER=1,
            )
            + "</INFO>"
        )
        roster = '<USER><ID name="Owner">' + owner + '</ID><ID name="Teahouse">' + own + "</ID></USER>"
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp) / "group.json"

            def load():
                return Groups(own, state, lambda *a, **kw: None, signal)

            g = load()
            invite = parse_doc(3000, doc("X_QGROUP_INVITE", info).encode())
            members = parse_doc(3003, doc("X_QGROUP_PUSH_USER", info + roster).encode())
            g.receive(3003, members, other)
            self.assertNotIn(gid, g.items)
            g.receive(3000, invite, owner)
            self.assertEqual(g.items[gid]["state"], "invited")
            self.assertFalse(g.permits(gid, owner))
            self.assertEqual(g.respond(gid, True, "Tea"), "ok")
            self.assertIn((owner, 3001), [c[:2] for c in calls])
            self.assertEqual(g.items[gid]["state"], "waiting")
            g.receive(3003, members, owner)
            self.assertTrue(g.permits(gid, owner))
            self.assertFalse(g.permits(gid, other))
            query = parse_doc(3006, doc("X_QGROUP_REQ_USER", fields(QGROUP_ID=gid)).encode())
            g.receive(3006, query, other)
            self.assertIn("<RET>10</RET>", calls[-1][2])
            self.assertNotIn("<USER>", calls[-1][2])
            g.receive(3006, query, owner)
            self.assertIn("<RET>20</RET>", calls[-1][2])
            g = load()
            self.assertFalse(g.permits(gid, owner))
            previous = len(calls)
            g.receive(
                3004, parse_doc(3004, doc("X_QGROUP_REQ_INFO", fields(QGROUP_ID=gid)).encode()), owner
            )
            self.assertEqual(len(calls), previous)
            g.synchronize(owner)
            self.assertEqual(calls[-1][:2], (owner, 3006))
            g.receive(
                3007,
                parse_doc(
                    3007,
                    doc("X_QGROUP_REQ_USER_RSP", fields(RET=20, QGROUP_ID=gid) + info + roster).encode(),
                ),
                owner,
            )
            self.assertTrue(g.permits(gid, owner))
            g.receive(
                3008, parse_doc(3008, doc("X_QGROUP_DISMISS", fields(QGROUP_ID=gid)).encode()), other
            )
            self.assertTrue(g.permits(gid, owner))
            g.receive(
                3008, parse_doc(3008, doc("X_QGROUP_DISMISS", fields(QGROUP_ID=gid)).encode()), owner
            )
            self.assertFalse(g.permits(gid, owner))
            g = Groups(own, None, lambda *a, **kw: None, signal)
            g.receive(3003, members, owner)
            self.assertEqual(g.respond(gid, True, "Tea"), "ok")
            newer = info.replace("QGROUP_USER_VER>2<", "QGROUP_USER_VER>3<")
            gone = doc(
                "X_QGROUP_REQ_USER_RSP",
                fields(RET=12, QGROUP_ID=gid) + newer + "<USER><ID>" + owner + "</ID></USER>",
            )
            g.receive(3007, parse_doc(3007, gone.encode()), owner)
            self.assertEqual(g.items[gid]["state"], "left")
            g.receive(3003, members, owner)
            self.assertEqual(g.items[gid]["state"], "left")
            reinvite = doc(
                "X_QGROUP_PUSH_USER", newer.replace("QGROUP_USER_VER>3<", "QGROUP_USER_VER>4<") + roster
            )
            new_members = parse_doc(3003, reinvite.encode())
            g.receive(3003, new_members, other)
            self.assertEqual(g.items[gid]["state"], "left")
            g.receive(3003, new_members, owner)
            self.assertEqual(g.items[gid]["state"], "invited")
            self.assertFalse(g.permits(gid, owner))
            self.assertEqual(g.respond(gid, True, "Tea"), "ok")
            self.assertTrue(g.permits(gid, owner))
            g = Groups(own, None, lambda *a, **kw: None, signal)
            g.receive(3003, members, owner)
            self.assertFalse(g.permits(gid, owner))
            self.assertEqual(g.respond(gid, False, "Tea"), "ok")
            self.assertEqual(calls[-1][:2], (owner, 3009))
            self.assertFalse(g.permits(gid, owner))


def send_desktop_fixtures(folder):
    class ClipboardPeer(Endpoint):
        def on_data(self, slot, peer, payload):
            if len(payload) >= 8 and struct.unpack_from("!I", payload, 4)[0] in (1000, 1019):
                decoded = decode_payload(payload)
                if decoded:
                    cmd, xml = decoded
                    root = ElementTree.fromstring(xml)
                    if cmd == 1000:
                        peer["reversePort"] = socket.ntohs(int(root.findtext("NET/FILE_TRAN_TCP_REVERSE_PORT", "0")))
                    elif peer.get("uid") and peer["ip"] == "127.0.0.1" and (folder / "enable-image-callback").is_file():
                        with socket.create_connection((peer["ip"], peer["reversePort"]), timeout=8) as stream:
                            fid = struct.unpack_from("!Q", frame(stream, 1, 500), 40)[0]
                            picture = self.files.pictures[fid]
                            assert picture["peers"].get(peer["uid"]) == peer["ip"]
                            stream.sendall(packet(100, 560, int(root.findtext("TASK_ID"))))
                            data = picture["data"]
                            serve_stream(stream, io.BytesIO(data), fid, len(data), 0)
                            print("Sent clipboard image on a verified callback", file=sys.stderr, flush=True)
            super().on_data(slot, peer, payload)

    # Distinct ports on the same loopback address keep the wildcard desktop socket's reply
    # address consistent on both macOS and Linux.
    sender = ClipboardPeer(dict(uid="bc" * 16, nick="Clipboard QA", bind="127.0.0.1",
                           discoveryPort=39011, enetPort=39012, interfaces=[], targets=["127.0.0.1"]))
    # Do the slow PNG compression and file I/O before serving ENet or TCP.
    fixtures = []
    for num, data in enumerate((CLIPBOARD_PNG, fixture_png(1920, 1500)), 1):
        path = folder / ("clipboard-%d.png" % num)
        path.write_bytes(data)
        digest = hashlib.md5(data).hexdigest()
        fixtures.append((sender.files.picture(str(path), digest, MAX_IMAGE), digest))
    until = time.monotonic() + 125
    sent = 0
    try:
        sender.beacon("127.0.0.1", port=9011)
        while time.monotonic() < until:
            sender.tick()
            peer = next((s for s in sender.slots.values() if s.get("uid")), None)
            if peer and (sent == 0 or (sent == 1 and (folder / "first-image-ready").is_file())):
                uid = peer["uid"]
                num = sent + 1
                fid, digest = fixtures[sent]
                if num == 1:
                    print("Desktop peer completed the native handshake", file=sys.stderr, flush=True)
                else:
                    # Change the advertised TCP port only after the real first transfer has completed.
                    # Release the port without listening. A bound BSD socket may silently drop SYNs.
                    with socket.socket() as reservation:
                        reservation.bind(("127.0.0.1", 0))
                        unavailable_port = reservation.getsockname()[1]
                    if not sender.send_to(uid, 1000, profile(sender.nick, sender.corp, unavailable_port)):
                        raise RuntimeError("Could not advertise the refused image port")
                sender.files.pictures[fid]["peers"] = {uid: peer["ip"]}
                parts = [{"img": {"t": "feihu", "v": "%d|%s" % (fid, digest)}}]
                if num == 1:
                    parts = [{"txt": {"t": "normal", "v": "截图前 before"}},
                             {"img": {"t": "feihu", "v": "1252"}},
                             {"img": {"t": "feihu", "v": "2001.gif"}}] + parts + [
                        {"txt": {"t": "normal", "v": "截图后 after"}}]
                rich = dict(app="shiyeline", type="0", ver="6.0", dt=parts)
                message = doc("X_SEND_MSG", fields(MSG_ID=num, MSG=json.dumps(rich, ensure_ascii=False)))
                if not sender.send_to(uid, 1004, message):
                    raise RuntimeError("Could not send clipboard fixture")
                sent = num
                if sent == 2:
                    if not sender.send_to(uid, 3011, text_doc("群记录 group history 🙂", "118", gid="de" * 16)):
                        raise RuntimeError("Could not send group history fixture")
                    print("Desktop peer sent both clipboard fixtures", file=sys.stderr, flush=True)
            if sent and peer and (folder / "while-reading-history").is_file():
                (folder / "while-reading-history").unlink()
                if not sender.send_to(peer["uid"], 1004, text_doc("阅读历史时的新消息", "7715")):
                    raise RuntimeError("Could not send the scroll-position fixture")
            if sent and peer and (folder / "new-private-message").is_file():
                (folder / "new-private-message").unlink()
                if not sender.send_to(peer["uid"], 1004, text_doc("回到最近会话", "7723")):
                    raise RuntimeError("Could not send the new conversation message")
            if sent and peer and (folder / "check-file-actions").is_file():
                (folder / "check-file-actions").unlink()
                path = folder / "项目说明.txt"
                path.write_text("已接收的文件内容", encoding="utf-8")
                sender.send_to(peer["uid"], 1000, profile(sender.nick, sender.corp, sender.files.port))
                if sender.files.offer(peer["uid"], peer["ip"], path) != "ok":
                    raise RuntimeError("Could not offer the private chat document")
                sender.send_to(peer["uid"], 1007, doc("X_SEND_FLASH_SCREEN", fields(TYPE=1)))
                rich = dict(app="shiyeline", type="0", ver="6.0", dt=[
                    {"txt": {"t": "normal", "v": "项目地址"}},
                    {"fmt": {"t": "nl"}},
                    {"lnk": {"t": "normal", "v": "https://example.org/team"}},
                ])
                sender.send_to(peer["uid"], 1004, doc("X_SEND_MSG", fields(MSG_ID="7790", MSG=json.dumps(rich))))
            # Accept only the local fixtures written by the packaged desktop check.
            for key, item in list(sender.files.tasks.items()):
                if (item["direction"] == "in" and item["state"] == "offered"
                        and item["name"] in ("剪贴板 Agenda.pdf", "Clipboard notes.txt", "拖入的文档.txt")):
                    sender.files.action(key, "save", str(folder / ("received-" + item["name"])))
            if sent and (not peer or (folder / "disconnect-peer").is_file()):
                return
            time.sleep(0.01)
    finally:
        sender.close()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--desktop-peer":
        send_desktop_fixtures(Path(sys.argv[2]))
    else:
        unittest.main(verbosity=2)
