"""Incoming invitations and owner-issued rosters for groups this endpoint was invited to."""

import json
import os
import time
from pathlib import Path
from xml.sax.saxutils import quoteattr

from wire import doc, fields, valid_id

LIMIT = 128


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
            except (OSError, ValueError, TypeError, AttributeError):
                pass

    def valid_saved(self, g):
        if not isinstance(g, dict) or not valid_id(g.get("id")) or not valid_id(g.get("owner")):
            return False
        members = g.get("members")
        return (
            g.get("state") in ("invited", "joined", "waiting", "left")
            and isinstance(g.get("name"), str)
            and isinstance(g.get("version"), int)
            and isinstance(g.get("infoVersion"), int)
            and isinstance(members, dict)
            and len(members) <= 256
            and all(valid_id(uid) and isinstance(name, str) for uid, name in members.items())
            and (g["state"] != "joined" or self.uid in members and g["owner"] in members)
        )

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
            known_requester
            and g["state"] != "left"
            and (gid not in self.current or g["state"] != "joined")
        ):
            if len(self.deferred) < 256:
                self.deferred.add((cmd, gid, sender))
            return
        active = self.permits(gid, sender)
        body = fields(RET=20 if active else 10, QGROUP_ID=gid)
        if active:
            info = fields(
                QGROUP_ID=gid,
                QGROUP_NAME=g["name"],
                QGROUP_MASTER=g["owner"],
                QGROUP_INTR=g.get("intro", ""),
                QGROUP_ANN=g.get("announcement", ""),
                QGROUP_INFO_VER=g["infoVersion"],
                QGROUP_USER_VER=g["version"],
                QGROUP_ALLOW_OTHER_ADD=g.get("allowAdd", "0"),
                QGROUP_PHOTO_MD5=g.get("photo", ""),
            )
            body += "<INFO>" + info.replace("</QGROUP_INFO_VER>", "</GROUP_INFO_VER>") + "</INFO>"
            if cmd == 3006:
                body += (
                    "<USER>"
                    + "".join(
                        "<ID name=" + quoteattr(n) + ">" + u + "</ID>" for u, n in g["members"].items()
                    )
                    + "</USER>"
                )
        tag = "X_QGROUP_REQ_INFO_RSP" if cmd == 3004 else "X_QGROUP_REQ_USER_RSP"
        self.send(sender, cmd + 1, doc(tag, body))

    def receive(self, cmd, root, sender):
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
