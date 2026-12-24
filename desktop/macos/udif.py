#!/usr/bin/env python3
"""Packs a raw disk image into a compressed .dmg (UDIF, zlib): udif.py IMAGE OUT.dmg

`hdiutil` needs a system service that a build sandbox does not offer. The format: compressed blocks, a property list
with a table of these blocks, and a trailer that points to both.
"""

import plistlib
import struct
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor
from itertools import islice
from pathlib import Path

SECTOR = 512
BLOCK = 1 << 20
ZERO, ZLIB, END = 0x00000000, 0x80000005, 0xFFFFFFFF
CRC32 = 2


def checksum(value: int) -> bytes:
    return struct.pack(">III", CRC32, 32, value) + bytes(124)


def pack(source: Path, target: Path) -> None:
    size = source.stat().st_size
    if size % SECTOR:
        sys.exit("udif: the image does not end at a sector")
    chunks = []
    whole, stored = 0, 0
    offset = 0
    with source.open("rb") as raw, target.open("wb") as out, ThreadPoolExecutor() as pool:
        blocks = iter(lambda: raw.read(BLOCK), b"")
        position = 0
        # A few blocks at a time keep the memory use small.
        while group := list(islice(blocks, 64)):
            for block, data in zip(group, pool.map(lambda b: zlib.compress(b, 9) if any(b) else b"", group)):
                whole = zlib.crc32(block, whole)
                stored = zlib.crc32(data, stored)
                chunks.append((ZLIB if data else ZERO, position // SECTOR, len(block) // SECTOR, offset, len(data)))
                out.write(data)
                offset += len(data)
                position += len(block)
        chunks.append((END, position // SECTOR, 0, offset, 0))

        table = struct.pack(">4sIQQQII24x", b"mish", 1, 0, size // SECTOR, 0, BLOCK // SECTOR + 8, 0)
        table += checksum(whole) + struct.pack(">I", len(chunks))
        table += b"".join(struct.pack(">IIQQQQ", kind, 0, *rest) for kind, *rest in chunks)
        # macOS only accepts a first table with the number -1.
        entry = {"Attributes": "0x0050", "CFName": "whole disk", "Data": table, "ID": "-1", "Name": "whole disk"}
        listing = plistlib.dumps({"resource-fork": {"blkx": [entry]}})
        out.write(listing)

        trailer = struct.pack(">4sIIIQQQQQII", b"koly", 4, 512, 1, 0, 0, offset, 0, 0, 1, 1)
        trailer += bytes(16) + checksum(stored)
        trailer += struct.pack(">QQ", offset, len(listing)) + bytes(120)
        # The checksum of all tables together, here of the only one.
        trailer += checksum(zlib.crc32(struct.pack(">I", whole)))
        trailer += struct.pack(">IQ", 1, size // SECTOR) + bytes(12)
        assert len(trailer) == 512
        out.write(trailer)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    pack(Path(sys.argv[1]), Path(sys.argv[2]))
