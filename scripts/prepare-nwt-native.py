"""Assemble the Linux test client's offline runtime from two pinned protocol dependencies."""

import hashlib
import shutil
import subprocess
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "build" / "nwt-runtime"
CACHE = ROOT / "node_modules" / ".cache" / "nwt"
ENET = "2662c0de09e36f2a2030ccc2c528a3e4c9e8138a"
REFERENCE = "a9fb033aeb49a262ab1d33eb895ece7fe581d466"
SOURCES = "callbacks compress host list packet peer protocol unix".split()


def dependency(name, url, digest):
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / name
    if dest.is_file() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
        return dest
    with urlopen(url, timeout=45) as stream:
        data = stream.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Dependency checksum mismatch: " + name)
    dest.write_bytes(data)
    return dest


def main():
    enet = dependency(
        "enet-" + ENET + ".tgz",
        "https://codeload.github.com/lsalzman/enet/tar.gz/" + ENET,
        "37381831c5ccbb41c3c71e867203fee847670f67717f297f930290d18985ad5f",
    )
    codec = dependency(
        "nwt-codec-" + REFERENCE + ".py",
        "https://raw.githubusercontent.com/skyjt/nwt-reverse/" + REFERENCE + "/impl/nwt_compat/xtea.py",
        "aba4b5045d36862a6f5447e2fce0d4a3bf2230fa2f40fc0c9201762d6d9de3b5",
    )
    OUT.mkdir(parents=True, exist_ok=True)
    for stale in OUT.glob("*.py"):
        stale.unlink()
    with TemporaryDirectory() as temp, tarfile.open(enet) as tar:
        src = Path(temp)
        prefix = "enet-" + ENET + "/"
        for member in tar:
            if not member.isfile() or not member.name.startswith(prefix):
                continue
            path = Path(member.name[len(prefix) :])
            if path.is_absolute() or ".." in path.parts:
                raise ValueError("Invalid ENet archive path")
            if path.suffix in (".h", ".c") or path.name == "LICENSE":
                (src / path).parent.mkdir(parents=True, exist_ok=True)
                (src / path).write_bytes(tar.extractfile(member).read())
        subprocess.run(
            [
                "cc",
                "-std=gnu11",
                "-O2",
                "-fPIC",
                "-shared",
                "-DHAS_SOCKLEN_T",
                "-DHAS_FCNTL",
                "-DHAS_POLL",
                "-I" + str(src / "include"),
                str(ROOT / "native/nwt/transport.c"),
                *[str(src / (s + ".c")) for s in SOURCES],
                "-o",
                str(OUT / "enet.so"),
            ],
            check=True,
        )
        shutil.copyfile(src / "LICENSE", OUT / "ENet-LICENSE")
    shutil.copyfile(codec, OUT / "wire_codec.py")
    for f in (ROOT / "native/nwt").glob("*.py"):
        shutil.copyfile(f, OUT / f.name)


if __name__ == "__main__":
    main()
