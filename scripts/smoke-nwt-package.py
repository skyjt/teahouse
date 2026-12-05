"""Start the packaged interpreter and ENet library exactly as Electron does."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


def main():
    python, endpoint = sys.argv[1:]
    with TemporaryDirectory() as directory:
        init = dict(
            uid="12" * 16,
            nick="验收 QA",
            bind="127.0.0.1",
            discoveryPort=0,
            enetPort=0,
            stateFile=str(Path(directory) / "groups.json"),
            interfaces=[],
            targets=[],
        )
        commands = (init, dict(op="configure", nick="第二个昵称", req=1), dict(op="stop"))
        result = subprocess.run(
            [python, "-I", "-B", "-u", endpoint],
            cwd=directory,
            timeout=25,
            input=b"".join((json.dumps(m) + "\n").encode() for m in commands),
            stdout=subprocess.PIPE,
            check=True,
        )
        events = [json.loads(line) for line in result.stdout.splitlines()]
        if (
            not any(e.get("event") == "ready" for e in events)
            or {"event": "reply", "req": 1, "result": "ok"} not in events
        ):
            raise RuntimeError("Bundled endpoint failed its startup or command check: " + str(events))
        print("Packaged native endpoint passed the ENet, pipe and shutdown checks.")


if __name__ == "__main__":
    main()
