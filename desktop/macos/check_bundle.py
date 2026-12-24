#!/usr/bin/env python3
"""Checks a finished app: check_bundle.py --version X.Y.Z [--apple] APP [--dmg FILE]

Without --apple it runs in a build sandbox. --apple adds Apple's codesign and hdiutil. The structure follows
check_bundle.py of c.fit (THIRD_PARTY.md).
"""

from __future__ import annotations

import argparse
import json
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROGRAMS = {"MacOS/Lucena Trainer", "MacOS/lucena-server", "Helpers/stockfish", "Helpers/lc0", "Helpers/maia3-uci"}
MACH_O = {b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe"}
ICON_SIZES = [16, 32, 64, 128, 256, 512, 1024, 32, 64, 256, 512]

failures: list[str] = []


def check(ok: bool, message: str) -> None:
    if not ok:
        failures.append(message)
        print(f"FAIL: {message}")


def run(*command: object) -> subprocess.CompletedProcess[str]:
    return subprocess.run([str(c) for c in command], capture_output=True, text=True, timeout=600)


def check_layout(contents: Path) -> list[Path]:
    binaries = [p for p in contents.rglob("*") if p.is_file() and p.open("rb").read(4) in MACH_O]
    names = {str(p.relative_to(contents)) for p in binaries}
    libraries = {n for n in names if n.startswith("Frameworks/") and n.endswith(".dylib")}
    check(names - libraries == PROGRAMS, f"programs: {sorted(names - libraries)}")
    check(not [p for p in contents.rglob("*") if p.is_symlink()], "the bundle contains links")
    for part in ("web/index.html", "web/popout.html", "openings/a.tsv", "LICENSE", "THIRD_PARTY.md"):
        check((contents / "Resources" / part).is_file(), f"missing: {part}")
    check(len(list((contents / "Resources/web/fonts").glob("*.woff2"))) >= 1, "no fonts")
    for path in (contents / "Resources/references").iterdir():
        check(path.open("rb").read(15) == b"SQLite format 3", f"not a database: {path.name}")
    return binaries


def check_info(contents: Path, version: str) -> tuple[int, ...]:
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    major, minor, patch = (int(part) for part in version.split("."))
    expected = {
        "CFBundleIdentifier": "org.lucena-trainer.app",
        "CFBundleExecutable": "Lucena Trainer",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": str(major * 10000 + minor * 100 + patch),
        "LSMultipleInstancesProhibited": True,
        "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        "NSSupportsSuddenTermination": False,
    }
    for key, want in expected.items():
        check(info.get(key) == want, f"Info.plist: {key} is {info.get(key)!r}, not {want!r}")
    check(not info.get("LSUIElement"), "the app would not show in the Dock")
    return tuple(int(part) for part in info["LSMinimumSystemVersion"].split("."))


def check_icon(path: Path) -> None:
    data = path.read_bytes()
    check(data[:4] == b"icns" and struct.unpack(">I", data[4:8])[0] == len(data), "icon header")
    sizes, position = [], 8
    while position < len(data):
        length = struct.unpack(">I", data[position + 4 : position + 8])[0]
        width, height = struct.unpack(">II", data[position + 24 : position + 32])
        check(width == height, "an icon is not square")
        sizes.append(width)
        position += length
    check(sizes == ICON_SIZES, f"icon sizes: {sizes}")


def check_strings(contents: Path) -> None:
    tables = {}
    for language in ("en", "de"):
        text = (contents / f"Resources/{language}.lproj/Localizable.strings").read_text()
        tables[language] = dict(re.findall(r'^"([^"]+)" = "(.+)";$', text, re.M))
        check(len(tables[language]) == len(text.splitlines()), f"{language}: unreadable or repeated line")
    check(tables["en"].keys() == tables["de"].keys(), "en and de have different texts")
    for key in tables["en"].keys() & tables["de"].keys():
        placeholders = [re.findall(r"%\S", tables[language][key]) for language in ("en", "de")]
        check(placeholders[0] == placeholders[1], f"different placeholders: {key}")
    used = set()
    for source in HERE.glob("*.m"):
        used |= set(re.findall(r'@"((?:menu|server|leave|dialog)\.\w+)"', source.read_text()))
    if used:
        check(used == tables["en"].keys(), f"texts of code and tables differ: {sorted(used ^ tables['en'].keys())}")


def check_libraries(contents: Path, binaries: list[Path], minimum: tuple[int, ...]) -> None:
    for path in binaries:
        name = path.relative_to(contents)
        commands = run("otool", "-l", path).stdout.partition("\n")[2]  # without the line that names the file
        check("/nix/store" not in commands and "/opt/homebrew" not in commands, f"{name}: foreign path in load commands")
        for library in re.findall(r"cmd LC_(?:LOAD|LOAD_WEAK|REEXPORT)_DYLIB\n.*\n\s+name (.*) \(offset", commands):
            if library.startswith("@rpath/"):
                check((contents / "Frameworks" / library[7:]).is_file(), f"{name}: {library} is not in the bundle")
            else:
                check(library.startswith(("/usr/lib/", "/System/Library/")), f"{name}: needs {library}")
        for folder in re.findall(r"cmd LC_RPATH\n.*\n\s+path (.*) \(offset", commands):
            check(folder in ("@loader_path", "@loader_path/../Frameworks"), f"{name}: rpath {folder}")
        found = re.search(r"minos ([\d.]+)", commands)
        check(bool(found) and tuple(int(p) for p in found[1].split(".")) <= minimum, f"{name}: needs a newer macOS")


def check_engines(contents: Path) -> None:
    resources = contents / "Resources"
    text = (resources / "engines.json").read_text()
    engines = json.loads(text)
    check({e["family"] for e in engines} >= {"stockfish", "maia"}, "engine families")
    paths = re.findall(r'\{dir\}(/[^"]+)', text)
    check(len(paths) >= len(engines), "engines without a path in the bundle")
    for path in paths:
        check(Path(f"{resources}{path}").is_file(), f"engine list: {path} is missing")
    check(not re.search(r'"(--weights=)?/|/nix/store|\{(?!dir\}|")', text), "engine list: foreign path or open placeholder")


def check_store_paths(contents: Path) -> None:
    for path in (contents / "Resources").rglob("*"):
        if path.is_file() and path.suffix in {".html", ".js", ".css", ".json", ".plist", ".strings", ".svg", ".tsv"}:
            check(b"/nix/store" not in path.read_bytes(), f"store path in {path.name}")


def check_signature(app: Path, binaries: list[Path]) -> None:
    for path in [app, *binaries]:
        shown = run("rcodesign", "print-signature-info", path).stdout
        check("RUNTIME" in shown, f"{path.name}: signature without hardened runtime")


def check_with_codesign(app: Path, binaries: list[Path]) -> None:
    done = run("/usr/bin/codesign", "--verify", "--deep", "--strict", app)
    check(done.returncode == 0, f"codesign: {done.stderr.strip()}")
    for path in binaries:
        shown = run("/usr/bin/codesign", "-dv", "--entitlements", "-", path)
        check("runtime" in shown.stderr, f"{path.name}: signature without hardened runtime")
        check(("disable-library-validation" in shown.stdout) == (path.name == "lc0"), f"{path.name}: entitlements")
    if done.returncode == 0:
        print("ok: codesign --verify --deep --strict")


def check_dmg(dmg: Path, app: Path) -> None:
    done = run("/usr/bin/hdiutil", "verify", dmg)
    check(done.returncode == 0, f"hdiutil verify: {done.stderr.strip()}")
    with tempfile.TemporaryDirectory(suffix=".noindex") as folder:
        done = run("/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", folder, dmg)
        check(done.returncode == 0, f"hdiutil attach: {done.stderr.strip()}")
        if done.returncode != 0:
            return
        try:
            check(str((Path(folder) / "Applications").readlink()) == "/Applications", "no link to /Applications")
            copy = Path(folder) / app.name
            done = run("/usr/bin/codesign", "--verify", "--deep", "--strict", copy)
            check(done.returncode == 0, f"codesign in the image: {done.stderr.strip()}")
            done = run("/usr/bin/diff", "-r", app, copy)
            check(done.returncode == 0, f"the app in the image differs: {done.stdout[:500]}")
            print("ok: disk image")
        finally:
            run("/usr/bin/hdiutil", "detach", folder)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("app", type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--apple", action="store_true")
    parser.add_argument("--dmg", type=Path)
    args = parser.parse_args()
    contents = args.app / "Contents"
    binaries = check_layout(contents)
    minimum = check_info(contents, args.version)
    check_icon(contents / "Resources/AppIcon.icns")
    check_strings(contents)
    check_libraries(contents, binaries, minimum)
    check_engines(contents)
    check_store_paths(contents)
    if shutil.which("rcodesign"):
        check_signature(args.app, binaries)
    if args.apple:
        check_with_codesign(args.app, binaries)
    if args.dmg:
        check_dmg(args.dmg, args.app)
    if failures:
        sys.exit(f"{len(failures)} checks failed")
    print(f"ok: {args.app.name}, {len(binaries)} binaries, macOS {'.'.join(map(str, minimum))} or later")


if __name__ == "__main__":
    main()
