"""Paced liveness checks for previously identified Classic contacts."""

from collections import OrderedDict


class PresenceChecks:
    def __init__(self):
        self.addresses = {}  # UID -> last verified address, never proof of presence
        self.pending = OrderedDict()
        self.last_probe = {}
        self.retry = {}  # Unanswered addresses back off until a real reply arrives.
        self.next_batch = 0
        self.next_round = 0

    def schedule(self, now, targets, connected, force=False):
        if now < self.next_round and not force:
            return
        self.next_round = now + 60
        for ip in targets:
            if force or now >= self.retry.get(ip, (0, 0))[0]:
                self.pending.setdefault(ip, None)
        for uid, ip in self.addresses.items():
            if uid not in connected and (force or now >= self.retry.get(ip, (0, 0))[0]):
                self.pending.setdefault(ip, None)
        self.last_probe = {ip: ts for ip, ts in self.last_probe.items() if now - ts < 60}

    def send_due(self, now, should_probe, beacon):
        if not self.pending or now < self.next_batch:
            return
        self.next_batch = now + 0.25
        for _ in range(min(8, len(self.pending))):
            ip, _ = self.pending.popitem(last=False)
            if now - self.last_probe.get(ip, -60) >= 60 and should_probe(ip, now):
                self.last_probe[ip] = now
                delay = min(900, max(60, 2 * self.retry.get(ip, (0, 0))[1]))
                self.retry[ip] = (now + delay, delay)
                beacon(ip)
