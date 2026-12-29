// Writes a ZIP archive with the browser's own compressor. `dialogs/import-source.ts` reads them.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = (bytes: Uint8Array) => ~bytes.reduce((sum, byte) => (sum >>> 8) ^ CRC[(sum ^ byte) & 0xff]!, -1) >>> 0;

/** Numbers of 2 or 4 bytes, one after the other. */
function record(...fields: [value: number, width: 2 | 4][]): Uint8Array<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [, width]) => sum + width, 0)));
  let at = 0;
  for (const [value, width] of fields) {
    if (width === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += width;
  }
  return new Uint8Array(view.buffer);
}

/** The names have to be different. */
export async function zip(files: { name: string; text: string }[], now = new Date()): Promise<Blob> {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const file of files) {
    const [name, raw] = [new TextEncoder().encode(file.name), new TextEncoder().encode(file.text)];
    const packed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    // Version 2.0, names in UTF-8, deflated.
    const about: [number, 2 | 4][] = [[20, 2], [0x0800, 2], [8, 2], [time, 2], [day, 2], [crc32(raw), 4], [packed.length, 4], [raw.length, 4], [name.length, 2], [0, 2]];
    parts.push(record([0x04034b50, 4], ...about), name, packed);
    directory.push(record([0x02014b50, 4], [20, 2], ...about, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name);
    offset += 30 + name.length + packed.length;
  }
  const length = directory.reduce((sum, d) => sum + d.length, 0);
  const end = record([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [length, 4], [offset, 4], [0, 2]);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}
