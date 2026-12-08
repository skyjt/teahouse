"""Native group invitations, membership and owner-issued rosters."""

import json
import os
import time
import uuid
from pathlib import Path
from xml.sax.saxutils import quoteattr

from wire import doc, fields, valid_id

LIMIT = 128


def group_info(g):
    info = fields(
        QGROUP_ID=g["id"],
        QGROUP_NAME=g["name"],
        QGROUP_MASTER=g["owner"],
        QGROUP_INTR=g.get("intro", ""),
        QGROUP_ANN=g.get("announcement", ""),
        QGROUP_INFO_VER=g["infoVersion"],
        QGROUP_USER_VER=g["version"],
        QGROUP_ALLOW_OTHER_ADD=g.get("allowAdd", "0"),
        QGROUP_PHOTO_MD5=g.get("photo", ""),
    )
    return "<INFO>" + info.replace("</QGROUP_INFO_VER>", "</GROUP_INFO_VER>") + "</INFO>"


def group_users(g):
    return (
        "<USER>"
        + "".join("<ID name=" + quoteattr(n) + ">" + u + "</ID>" for u, n in g["members"].items())
        + "</USER>"
    )


class Groups:
    def __init__(self, uid, state_file, emit, send):
        self.uid, self.path = uid, Path(state_file) if state_file else None
        self.emit, self.send = emit, send
        self.items = {}
        self.current = set()
        self.requested = set()
        self.next_sync = {}
        self.deferred = set()
        if self.path and self.path.is_file() and self.path.stat().st_size <= 2 * 1024 * 1024:
            try:
                saved = json.loads(self.path.read_text(encoding="utf-8"))
                if saved.get("self") == uid and isinstance(saved.get("groups"), list):
                    for g in saved["groups"][:LIMIT]:
                        if self.valid_saved(g):
                            self.items[g["id"]] = g
                            if g["owner"] == self.uid and g["state"] == "joined":
                                self.current.add(g["id"])
            except (OSError, ValueError, TypeError, AttributeError):
                pass

    def valid_saved(self, g):
        if not isinstance(g, dict) or not valid_id(g.get("id")) or not valid_id(g.get("owner")):
            return False
        members = g.get("members")
        pending = g.get("pending", [])
        return (
            g.get("state") in ("invited", "joined", "waiting", "left")
            and isinstance(g.get("name"), str)
            and isinstance(g.get("version"), int)
            and isinstance(g.get("infoVersion"), int)
            and isinstance(members, dict)
            and len(members) <= 256
            and all(valid_id(uid) and isinstance(name, str) for uid, name in members.items())
            and isinstance(pending, list)
            and len(pending) <= 32
            and all(valid_id(uid) and uid not in members for uid in pending)
            and (g["state"] != "joined" or self.uid in members and g["owner"] in members)
        )

    def create(self, name, invitees, nick, gid=None):
        if len(self.items) >= LIMIT:
            return "group-limit"
        if (
            not isinstance(name, str)
            or not name.strip()
            or len(name) > 64
            or any(ord(c) < 32 for c in name)
        ):
            return "group-unavailable"
        if (
            not isinstance(invitees, list)
            or not 1 <= len(invitees) <= 32
            or not all(valid_id(u) for u in invitees)
        ):
            return "group-unavailable"
        if self.uid in invitees or len(set(invitees)) != len(invitees):
            return "group-unavailable"
        if gid is None:
            gid = uuid.uuid4().hex
        if not valid_id(gid) or gid in self.items:
            return "group-unavailable"
        g = dict(
            id=gid,
            owner=self.uid,
            name=name.strip(),
            members={self.uid: nick},
            pending=list(invitees),
            state="joined",
            version=1,
            infoVersion=1,
        )
        self.items[gid] = g
        self.current.add(gid)
        self.changed(g)
        for uid in invitees:
            self.send(uid, 3000, doc("X_QGROUP_INVITE", group_info(g)))
        return "ok"

    def push_members(self, g, recipients):
        payload = doc("X_QGROUP_PUSH_USER", group_info(g) + group_users(g))
        for uid in recipients:
            if uid != self.uid:
                self.send(uid, 3003, payload)

    def needs_connection(self, uid):
        # Owners supply the authoritative roster. A pending invitation is delivered on reconnect.
        return any((g["owner"] == uid and g["state"] in ("joined", "waiting"))
                   or (g["owner"] == self.uid and uid in g.get("pending", ())) for g in self.items.values())

    def connected(self, uid):
        self.synchronize(uid)
        for g in self.items.values():
            if g["owner"] == self.uid and g["state"] == "joined":
                if uid in g.get("pending", []):
                    self.send(uid, 3000, doc("X_QGROUP_INVITE", group_info(g)))
                elif uid in g["members"]:
                    self.push_members(g, [uid])

    def synchronize(self, owner):
        now = time.monotonic()
        for gid, g in self.items.items():
            if (
                g["owner"] == owner
                and (
                    g["state"] in ("joined", "waiting")
                    or g["state"] == "invited"
                    and self.uid in g["members"]
                )
                and now >= self.next_sync.get(gid, 0)
                and gid not in self.current
            ):
                if self.send(owner, 3006, doc("X_QGROUP_REQ_USER", fields(QGROUP_ID=gid))):
                    self.requested.add(gid)
                    self.next_sync[gid] = now + 12

    def disconnected(self, owner):
        for gid in list(self.current):
            if self.items[gid]["owner"] == owner:
                self.current.discard(gid)
                self.publish(self.items[gid])

    def publish(self, g):
        event = {k: g[k] for k in ("id", "name", "owner", "state")}
        if event["state"] == "joined" and g["id"] not in self.current:
            event["state"] = "waiting"
        event["members"] = [{"id": u, "name": n} for u, n in g["members"].items()]
        if g["owner"] == self.uid:
            event["pendingInvitations"] = len(g.get("pending", []))
        self.emit("group", **event)

    def changed(self, g):
        if g["state"] == "left":
            self.current.discard(g["id"])
            self.requested.discard(g["id"])
            self.next_sync.pop(g["id"], None)
        if self.path:
            dest = self.path.with_suffix(".tmp")
            try:
                with dest.open("w", encoding="utf-8") as f:
                    os.chmod(dest, 0o600)
                    json.dump(
                        {"self": self.uid, "groups": list(self.items.values())}, f, ensure_ascii=False
                    )
                os.replace(str(dest), str(self.path))
            except OSError:
                self.emit("groupStorageError")
        self.publish(g)
        if g["state"] == "left" or g["state"] == "joined" and g["id"] in self.current:
            for query in list(self.deferred):
                if query[1] == g["id"]:
                    self.deferred.discard(query)
                    self.reply(*query)

    def reply(self, cmd, gid, sender):
        # Only a joined group member requesting this exact group may receive its roster.
        g = self.items.get(gid)
        # The official owner treats an unknown-group reply from a former member as an exit.
        # While loading a known roster or waiting for the user's decision, postpone its query.
        known_requester = g and (sender == g["owner"] or sender in g["members"])
        if (
            g
            and g["state"] != "left"
            and (
                known_requester
                and (gid not in self.current or g["state"] != "joined")
                or sender in g.get("pending", [])
            )
        ):
            if len(self.deferred) < 256:
                self.deferred.add((cmd, gid, sender))
            return
        active = self.permits(gid, sender)
        body = fields(RET=20 if active else 10, QGROUP_ID=gid)
        if active:
            body += group_info(g)
            if cmd == 3006:
                body += group_users(g)
        tag = "X_QGROUP_REQ_INFO_RSP" if cmd == 3004 else "X_QGROUP_REQ_USER_RSP"
        self.send(sender, cmd + 1, doc(tag, body))

    def receive(self, cmd, root, sender, sender_name=""):
        info = root.find("INFO")
        gid = (
            info.findtext("QGROUP_ID", "") if info is not None else root.findtext("QGROUP_ID", "")
        ).lower()
        if not valid_id(gid):
            return
        g = self.items.get(gid)
        if cmd in (3004, 3006):
            self.reply(cmd, gid, sender)
            return
        if cmd == 3001:
            action = root.findtext("ACTION")
            if (
                not g
                or g["owner"] != self.uid
                or sender not in g.get("pending", [])
                or action not in ("1", "2")
            ):
                return
            g["pending"].remove(sender)
            if action == "1":
                g["members"][sender] = (sender_name or root.findtext("USER_NAME") or sender)[:128]
                g["version"] += 1
                g["infoVersion"] += 1
            self.changed(g)
            if action == "1":
                self.push_members(g, g["members"])
            return
        if (
            cmd == 3007
            and gid in self.requested
            and g
            and sender == g["owner"]
            and g["state"] == "joined"
            and root.findtext("RET") == "10"
        ):
            self.requested.discard(gid)
            self.current.discard(gid)
            g.update(state="left", members={})
            self.changed(g)
            return
        if cmd in (3008, 3010):
            if g and sender == g["owner"] and g["state"] != "left":
                g.update(state="left", members={})
                self.changed(g)
            return
        if cmd == 3009:
            if g and g["state"] == "joined" and sender != g["owner"] and sender in g["members"]:
                del g["members"][sender]
                if g["owner"] == self.uid:
                    g["version"] += 1
                    g["infoVersion"] += 1
                    self.push_members(g, g["members"])
                self.changed(g)
            return
        if info is None or cmd not in (3000, 3002, 3003, 3005, 3007):
            return
        removed = cmd == 3007 and root.findtext("RET") == "12" and g and g["state"] == "joined"
        if cmd in (3005, 3007) and (not g or root.findtext("RET") != "20" and not removed):
            return
        owner = info.findtext("QGROUP_MASTER", "").lower()
        name = info.findtext("QGROUP_NAME", "")[:128]
        if not name.strip() or owner != sender or owner == self.uid or (g and g["owner"] != owner):
            return
        if not g and (len(self.items) >= LIMIT or cmd not in (3000, 3003)):
            return
        if g and cmd == 3000 and g["state"] in ("joined", "waiting"):
            if g.get("acceptedName"):
                self.send(
                    owner,
                    3001,
                    doc(
                        "X_QGROUP_INVITE_RSP",
                        fields(QGROUP_ID=gid, USER_NAME=g["acceptedName"], ACTION=1),
                    ),
                )
            return
        try:
            version = int(info.findtext("QGROUP_USER_VER", "0"))
            info_version = int(info.findtext("QGROUP_INFO_VER", "0"))
        except ValueError:
            return
        if min(version, info_version) < 0 or max(version, info_version) > 0xFFFFFFFF:
            return
        # The owner can re-invite a former member by pushing a newer full roster.
        # In either invitation format, the local user must accept again.
        if g and g["state"] == "left" and cmd != 3000 and (cmd != 3003 or version <= g["version"]):
            return
        if g is None or g["state"] == "left":
            g = dict(
                id=gid,
                owner=owner,
                name=name,
                members={},
                state="invited",
                version=-1,
                explicit=False,
                infoVersion=-1,
            )
        old = g.copy()
        was_current = gid in self.current
        if cmd in (3003, 3007):
            users = root.findall("USER/ID")
            if not users or len(users) > 256 or version < g["version"]:
                return
            members = {}
            for item in users:
                uid = (item.text or "").lower()
                if not valid_id(uid) or uid in members:
                    return
                members[uid] = item.get("name", "")[:128]
            if removed and self.uid in members:
                return
            if owner not in members or (self.uid not in members and g["state"] != "joined"):
                return
            if version == g["version"] and members != g["members"]:
                return
            self.requested.discard(gid)
            self.current.add(gid)
            g.update(members=members, version=version)
            if self.uid not in members:
                self.current.discard(gid)
                g.update(state="left", members={})
            elif g["state"] == "waiting":
                g["state"] = "joined"
        if info_version >= g.get("infoVersion", -1):
            g.update(
                name=name,
                infoVersion=info_version,
                intro=info.findtext("QGROUP_INTR", "")[:1024],
                announcement=info.findtext("QGROUP_ANN", "")[:4096],
                allowAdd=info.findtext("QGROUP_ALLOW_OTHER_ADD", "0")[:8],
                photo=info.findtext("QGROUP_PHOTO_MD5", "")[:64],
            )
        if cmd == 3000:
            g["explicit"] = True
        if gid not in self.items or old != g or was_current != (gid in self.current):
            self.items[gid] = g
            self.changed(g)

    def respond(self, gid, accept, nick):
        g = self.items.get(gid)
        if not g or g["state"] != "invited":
            return "disabled"
        if g.get("explicit"):
            payload = doc(
                "X_QGROUP_INVITE_RSP", fields(QGROUP_ID=gid, USER_NAME=nick, ACTION=1 if accept else 2)
            )
            if not self.send(g["owner"], 3001, payload):
                return "network"
        elif not accept and not self.send(g["owner"], 3009, doc("X_QGROUP_EXIT", fields(QGROUP_ID=gid))):
            return "network"
        if accept and gid not in self.current:
            self.send(g["owner"], 3006, doc("X_QGROUP_REQ_USER", fields(QGROUP_ID=gid)))
        if accept:
            g["state"] = "joined" if self.uid in g["members"] else "waiting"
            if g.get("explicit"):
                g["acceptedName"] = nick
        else:
            g.update(state="left", members={})
        self.changed(g)
        return "ok"

    def permits(self, gid, sender):
        g = self.items.get(gid)
        return bool(
            g
            and gid in self.current
            and g["state"] == "joined"
            and self.uid in g["members"]
            and sender in g["members"]
        )
