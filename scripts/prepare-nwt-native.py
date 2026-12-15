"""Build the native ENet adapter and assemble the test client's offline runtime."""

import argparse
import hashlib
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
# CI restores downloads before npm ci, which removes the local node_modules cache.
CACHE = Path(os.environ.get("NWT_DOWNLOAD_CACHE") or ROOT / "node_modules" / ".cache" / "nwt")
ENET = "2662c0de09e36f2a2030ccc2c528a3e4c9e8138a"
SOURCES = "callbacks compress host list packet peer protocol".split()
STANDALONE = "20261201"
UNIX_PYTHON = {
    ("darwin", "arm64"): (
        "aarch64-apple-darwin",
        "8397e5fe7591681a0634ecaf77667dd0ed318929ffbe7c913551f4983d16c9e2",
    ),
    ("darwin", "x64"): (
        "x86_64-apple-darwin",
        "bfd91068a368367026203f9a78b7992328bc573cc71f9177c551bcc7c7803939",
    ),
    ("linux", "arm64"): (
        "aarch64-unknown-linux-gnu",
        "ae6cd69e97d52f5332a4ee3fe163e5c212a1630183d553a219f9c55db298e713",
    ),
    ("linux", "x64"): (
        "x86_64-unknown-linux-gnu",
        "7fd4150a294393de06f419a5b4f4b76ade73ca6f8e976efc3363e7fe5a2044b2",
    ),
}
# The official 3.8.10 embeddable build supports the project's Windows 7 SP1 baseline.
WINDOWS_PYTHON = {
    "x64": ("amd64", "abbe314e9b41603dde0a823b76f5bbbe17b3de3e5ac4ef06b759da5466711271"),
    "ia32": ("win32", "760dc79bcb434ee80b1001a30bb6f798287881851bac6d8137867894d40ef1fc"),
}


def dependency(name, url, digest):
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / name
    if dest.is_file() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
        return dest
    with urlopen(url, timeout=90) as stream:
        data = stream.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Dependency checksum mismatch: " + name)
    dest.write_bytes(data)
    return dest


def copy_member(archive, member, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    with archive.extractfile(member) as source, target.open("wb") as dest:
        shutil.copyfileobj(source, dest)
    target.chmod(0o755 if member.mode & 0o111 else 0o644)


def bundle_python(out, arch):
    if sys.platform == "win32":
        suffix, digest = WINDOWS_PYTHON[arch]
        name = "python-3.8.10-embed-" + suffix + ".zip"
        with zipfile.ZipFile(
            dependency(name, "https://www.python.org/ftp/python/3.8.10/" + name, digest)
        ) as archive:
            archive.extractall(out / "python")
        return out / "python/python.exe"
    target, digest = UNIX_PYTHON[sys.platform, arch]
    name = "cpython-3.11.18+" + STANDALONE + "-" + target + "-install_only_stripped.tar.gz"
    url = (
        "https://github.com/astral-sh/python-build-standalone/releases/download/"
        + STANDALONE
        + "/"
        + name
    )
    with tarfile.open(dependency(name, url, digest)) as archive:
        for member in archive:
            path = Path(member.name)
            if not member.isfile() or path.is_absolute() or ".." in path.parts:
                continue
            # Keep the interpreter, its shared library, standard library and Python license.
            if path == Path("python/bin/python3.11") or member.name.startswith("python/lib/libpython"):
                copy_member(archive, member, out / path)
            elif member.name.startswith("python/lib/python3.11/") and not any(
                part
                in (
                    "site-packages",
                    "test",
                    "tests",
                    "ensurepip",
                    "idlelib",
                    "tkinter",
                    "turtledemo",
                    "__pycache__",
                )
                or part.startswith(("config-3.", "_tkinter."))
                for part in path.parts
            ):
                copy_member(archive, member, out / path)
    return out / "python/bin/python3.11"


def compile_enet(src, out, arch):
    include = str(src / "include")
    bridge = str(ROOT / "native/nwt/transport.c")
    core = [str(src / (name + ".c")) for name in SOURCES]
    if sys.platform == "win32":
        vswhere = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio/Installer/vswhere.exe"
        install = subprocess.check_output(
            [
                str(vswhere),
                "-latest",
                "-products",
                "*",
                "-requires",
                "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                "-property",
                "installationPath",
            ],
            text=True,
        ).strip()
        env_bat = Path(install) / "VC/Auxiliary/Build/vcvarsall.bat"
        # An explicit export list keeps the cdecl entry names identical on x86 and x64.
        exports = src / "transport.def"
        exports.write_text(
            "EXPORTS\n"
            + "\n".join("nwt_" + n for n in ("open", "connect", "next", "send", "drop", "close"))
        )
        args = [
            "cl",
            "/nologo",
            "/O2",
            "/MT",
            "/LD",
            "/TC",
            "/I" + include,
            bridge,
            *core,
            str(src / "win32.c"),
            "/link",
            "/DEF:" + str(exports),
            "/IMPLIB:" + str(src / "transport.lib"),
            "/OUT:" + str(out / "enet.dll"),
            "ws2_32.lib",
            "winmm.lib",
        ]
        bat = src / "compile.cmd"
        bat.write_text(
            '@echo off\ncall "{}" {} >nul\nif errorlevel 1 exit /b 1\n'.format(
                env_bat, {"x64": "amd64", "ia32": "x86"}[arch]
            )
            + subprocess.list2cmdline(args)
            + "\n",
            encoding="utf-8",
        )
        subprocess.run(["cmd.exe", "/d", "/c", str(bat)], cwd=src, check=True)
    else:
        mac = sys.platform == "darwin"
        flags = (
            ["-dynamiclib", "-arch", {"arm64": "arm64", "x64": "x86_64"}[arch]] if mac else ["-shared"]
        )
        subprocess.run(
            [
                "cc",
                "-std=gnu11",
                "-O2",
                "-fPIC",
                *flags,
                "-DHAS_SOCKLEN_T",
                "-DHAS_FCNTL",
                "-DHAS_POLL",
                "-I" + include,
                bridge,
                *core,
                str(src / "unix.c"),
                "-o",
                str(out / ("enet.dylib" if mac else "enet.so")),
            ],
            check=True,
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--package-dir", type=Path)
    parser.add_argument(
        "--arch",
        choices=("x64", "ia32", "arm64"),
        default={"arm64": "arm64", "aarch64": "arm64", "i386": "ia32", "i686": "ia32"}.get(
            platform.machine().lower(), "x64"
        ),
    )
    args = parser.parse_args()
    out = (args.package_dir or ROOT / "build/nwt-runtime").resolve()
    enet = dependency(
        "enet-" + ENET + ".tgz",
        "https://codeload.github.com/lsalzman/enet/tar.gz/" + ENET,
        "37381831c5ccbb41c3c71e867203fee847670f67717f297f930290d18985ad5f",
    )
    out.mkdir(parents=True, exist_ok=True)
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
                copy_member(tar, member, src / path)
        compile_enet(src, out, args.arch)
        shutil.copyfile(src / "LICENSE", out / "ENet-LICENSE")
    for f in (ROOT / "native/nwt").glob("*.py"):
        shutil.copyfile(f, out / f.name)
    shutil.copyfile(ROOT / "native/nwt/stock-faces.json", out / "stock-faces.json")
    if args.package_dir:
        python = bundle_python(out, args.arch)
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts/smoke-nwt-package.py"),
                str(python),
                str(out / "endpoint.py"),
            ],
            check=True,
        )
        if os.environ.get("NWT_PACKAGE_TESTS") == "1":
            subprocess.run(
                [str(python), "-I", "-B", str(ROOT / "scripts/test-nwt-native.py")],
                env={**os.environ, "NWT_TEST_RUNTIME": str(out)},
                timeout=180,
                check=True,
            )


if __name__ == "__main__":
    main()
