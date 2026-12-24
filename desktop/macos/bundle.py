#!/usr/bin/env python3
"""Puts the macOS app together from its built parts and signs it.

Used by nix/macos.nix and by scripts/make-dmg.sh. Needs only the standard library, `otool`, `install_name_tool`
and either `codesign` or `rcodesign`. Libraries that do not belong to macOS are copied into the bundle, so the app
runs on a Mac without Nix or Homebrew.
"""

from __future__ import annotations

import argparse
import json
import os
import plistlib
import re
import shutil
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NAME = "Lucena Trainer"

# No terms are stated for this network (THIRD_PARTY.md), so a copy for other people has to do without it.
UNLICENSED = "t1-256x10-distilled-swa-2432500.pb.gz"

# Package managers bring their own copies of these; macOS has compatible ones.
SYSTEM = {
    r"libiconv\.2(\.\d+)*\.dylib": "/usr/lib/libiconv.2.dylib",
    r"libz(\.1(\.\d+)*)?\.dylib": "/usr/lib/libz.1.dylib",
    r"libc\+\+(\.1(\.\d+)*)?\.dylib": "/usr/lib/libc++.1.dylib",
}

# icns type -> pixel size, plain and @2x.
ICON_SLOTS = [
    ("icp4", 16), ("icp5", 32), ("icp6", 64), ("ic07", 128), ("ic08", 256), ("ic09", 512),
    ("ic10", 1024), ("ic11", 32), ("ic12", 64), ("ic13", 256), ("ic14", 512),
]  # fmt: skip


def run(*command: object) -> str:
    done = subprocess.run([str(c) for c in command], capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"bundle: {' '.join(str(c) for c in command)}\n{done.stdout}{done.stderr}")
    return done.stdout


def libraries(binary: Path) -> list[str]:
    lines = [line.strip().split(" (compat")[0] for line in run("otool", "-L", binary).splitlines()[1:]]
    # A library lists itself first.
    own = run("otool", "-D", binary).splitlines()[1:]
    return [line for line in lines if line not in own]


def rpaths(binary: Path) -> list[str]:
    return re.findall(r"cmd LC_RPATH\n.*\n\s+path (.*) \(offset", run("otool", "-l", binary))


def minimum_system(binary: Path) -> tuple[int, ...]:
    text = run("otool", "-l", binary)
    found = re.search(r"minos ([\d.]+)", text) or re.search(r"LC_VERSION_MIN_MACOSX\n.*\n\s+version ([\d.]+)", text)
    if not found:
        sys.exit(f"bundle: {binary} does not state a macOS version")
    return tuple(int(part) for part in found[1].split("."))


def system_library(name: str) -> str | None:
    if name.startswith(("/usr/lib/", "/System/")):
        return name
    base = name.rsplit("/", 1)[-1]
    return next((path for pattern, path in SYSTEM.items() if re.fullmatch(pattern, base)), None)


def find_library(name: str, origin: Path) -> Path:
    folder = origin.resolve().parent
    if not name.startswith("@"):
        candidates = [Path(name)]
    else:
        anchor, _, rest = name.partition("/")
        roots = [p.replace("@loader_path", str(folder)).replace("@executable_path", str(folder)) for p in rpaths(origin)]
        candidates = [Path(root) / rest for root in roots] if anchor == "@rpath" else [folder / rest]
        candidates.append(folder / rest)
    for path in candidates:
        if path.exists():
            return path
    sys.exit(f"bundle: {origin} needs {name}, which was not found")


def install_binary(source: Path, target: Path, frameworks: Path) -> None:
    """Copies a program and every library it needs, and points it to the copies."""
    pending = [(source, target)]
    while pending:
        origin, copy = pending.pop()
        copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(origin, copy)
        copy.chmod(0o755)
        library = copy.parent == frameworks
        changes: list[str] = ["-id", f"@rpath/{copy.name}"] if library else []
        bundled = False
        for name in libraries(origin):
            wanted = system_library(name)
            if wanted is None:
                bundled = True
                found = find_library(name, origin)
                wanted = f"@rpath/{Path(name).name}"
                if not (frameworks / Path(name).name).exists():
                    # Reserves the name, so that a library needed twice is copied once.
                    frameworks.mkdir(exist_ok=True)
                    (frameworks / Path(name).name).touch()
                    pending.append((found, frameworks / Path(name).name))
            if wanted != name:
                changes += ["-change", name, wanted]
        old = set(rpaths(origin))
        new = {"@loader_path" if library else "@loader_path/../Frameworks"} if bundled else set()
        for path in sorted(old - new):
            changes += ["-delete_rpath", path]
        for path in sorted(new - old):
            changes += ["-add_rpath", path]
        if changes:
            run("install_name_tool", *changes, copy)


def render_icon(svg: Path, target: Path, work: Path) -> None:
    """The app symbol on Apple's icon grid: 824 of 1024 points, with a margin around it."""
    drawing = svg.read_text()
    drawing = drawing[drawing.index("<svg") :].replace("<svg ", '<svg x="100" y="100" width="824" height="824" ', 1)
    body = b""
    for kind, size in ICON_SLOTS:
        png = work / f"icon-{size}.png"
        if not png.exists():
            source = work / f"icon-{size}.svg"
            source.write_text(
                f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 1024 1024">{drawing}</svg>'
            )
            if shutil.which("resvg"):
                run("resvg", source, png)
            else:
                run("/usr/bin/sips", "-s", "format", "png", source, "--out", png)
        data = png.read_bytes()
        if struct.unpack(">II", data[16:24]) != (size, size):
            sys.exit(f"bundle: the icon for {size} px has the wrong size")
        body += kind.encode() + struct.pack(">I", 8 + len(data)) + data
    target.write_bytes(b"icns" + struct.pack(">I", 8 + len(body)) + body)


def sign(app: Path, identity: str) -> None:
    """Signs from the inside out with the hardened runtime. `-` is an ad hoc signature."""
    contents = app / "Contents"
    entitled = {contents / "Helpers/lc0"}
    nested = [*sorted((contents / "Frameworks").glob("*")), *sorted((contents / "Helpers").glob("*")), contents / "MacOS/lucena-server"]
    identifier = plistlib.loads((contents / "Info.plist").read_bytes())["CFBundleIdentifier"]
    entitlements = HERE / "engine.entitlements"
    for path in [*nested, app]:
        name = identifier if path == app else f"{identifier}.{path.stem}"
        if identity == "-" and shutil.which("rcodesign"):
            extra = ["--entitlements-xml-file", entitlements] if path in entitled else []
            shallow = ["--shallow"] if path == app else []
            run("rcodesign", "sign", "--code-signature-flags", "runtime", "--binary-identifier", name, *extra, *shallow, path)
        else:
            extra = ["--entitlements", entitlements] if path in entitled else []
            stamp = "--timestamp=none" if identity == "-" else "--timestamp"
            run("/usr/bin/codesign", "--force", "--sign", identity, "--options", "runtime", stamp, "--identifier", name, *extra, path)


def build(args: argparse.Namespace) -> None:
    app: Path = args.out
    if app.name != f"{NAME}.app":
        sys.exit(f"bundle: the app has to be called {NAME}.app")
    if app.exists():
        sys.exit(f"bundle: {app} exists already")
    contents = app / "Contents"
    resources, frameworks = contents / "Resources", contents / "Frameworks"
    resources.mkdir(parents=True)

    install_binary(args.shell, contents / "MacOS" / NAME, frameworks)
    install_binary(args.server, contents / "MacOS/lucena-server", frameworks)
    install_binary(args.stockfish, contents / "Helpers/stockfish", frameworks)
    install_binary(args.lc0, contents / "Helpers/lc0", frameworks)
    install_binary(args.maia3, contents / "Helpers/maia3-uci", frameworks)

    # copyfile leaves out read-only modes, times and extended attributes of the source.
    for name in ("web", "openings", "networks", "references"):
        shutil.copytree(getattr(args, name), resources / name, copy_function=shutil.copyfile)
    for path in HERE.glob("*.lproj"):
        shutil.copytree(path, resources / path.name, copy_function=shutil.copyfile)
    for path in resources.rglob("*"):
        path.chmod(0o755 if path.is_dir() else 0o644)
    for path in args.notice:
        shutil.copyfile(path, resources / path.name)
    shutil.copyfile(args.maia3_licence, resources / "LICENSE-maia3-uci")
    engines = args.engines.read_text()
    for name, value in {
        "{stockfish}": "{dir}/../Helpers/stockfish",
        "{lc0}": "{dir}/../Helpers/lc0",
        "{maia3}": "{dir}/../Helpers/maia3-uci",
        "{networks}": "{dir}/networks",
        "{stockfishName}": args.stockfish_name,
        "{lc0Name}": args.lc0_name,
    }.items():
        engines = engines.replace(name, value)
    if args.public:
        (resources / "networks" / UNLICENSED).unlink()
        kept = [json.dumps(e) for e in json.loads(engines) if UNLICENSED not in json.dumps(e)]
        engines = "[\n  " + ",\n  ".join(kept) + "\n]\n"
    (resources / "engines.json").write_text(engines)

    work = app.parent / "icon.tmp"
    work.mkdir()
    render_icon(args.icon, resources / "AppIcon.icns", work)
    shutil.rmtree(work)

    major, minor, patch = (int(part) for part in args.version.split("."))
    info = plistlib.loads((HERE / "Info.plist").read_bytes())
    info["CFBundleShortVersionString"] = args.version
    # An integer that grows with every release.
    info["CFBundleVersion"] = str(major * 10000 + minor * 100 + patch)
    binaries = [p for folder in ("MacOS", "Helpers", "Frameworks") for p in (contents / folder).glob("*")]
    info["LSMinimumSystemVersion"] = ".".join(str(part) for part in max(map(minimum_system, binaries)))
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    (contents / "PkgInfo").write_text("APPL????")
    sign(app, "-")


def main() -> None:
    os.umask(0o022)
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    new = commands.add_parser("build", help="assemble an app and sign it ad hoc")
    for name in ("shell", "server", "stockfish", "lc0", "maia3", "maia3-licence", "web", "openings", "networks", "references", "engines", "icon", "out"):
        new.add_argument(f"--{name}", type=Path, required=True)
    for name in ("version", "stockfish-name", "lc0-name"):
        new.add_argument(f"--{name}", required=True)
    new.add_argument("--notice", type=Path, action="append", default=[], help="licence file to include")
    new.add_argument("--public", action="store_true", help=f"leave out {UNLICENSED}, for passing the app on")
    again = commands.add_parser("sign", help="sign an existing app again, for example with a Developer ID")
    again.add_argument("app", type=Path)
    again.add_argument("identity")
    args = parser.parse_args()
    if args.command == "build":
        build(args)
    else:
        sign(args.app, args.identity)


if __name__ == "__main__":
    main()
