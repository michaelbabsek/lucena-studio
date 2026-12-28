// A position as a picture of its own: one SVG without references to other files.
import css from "@lichess-org/chessground/assets/chessground.cburnett.css?raw";
import { moveSquares } from "@/lib/game";
import type { BoardShape } from "@/ui/chessboard";

const LETTERS: Record<string, string> = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q", king: "k" };

let drawings: Record<string, string> | undefined;
/** The contents of the piece drawings, by FEN letter, 45 units wide like the squares. */
function pieces() {
  if (drawings) return drawings;
  drawings = {};
  for (const [, role = "", color, data = ""] of css.matchAll(/piece\.(\w+)\.(\w+) \{\s*background-image: url\('data:image\/svg\+xml;base64,([^']+)'\)/g)) {
    const letter = LETTERS[role] ?? "";
    drawings[color === "white" ? letter.toUpperCase() : letter] = atob(data).replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, "");
  }
  return drawings;
}

const S = 45;
const n = (value: number) => value.toFixed(1);

export interface Diagram {
  fen: string;
  flipped: boolean;
  lastMove?: string;
  shapes: BoardShape[];
  coordinates: boolean;
}

/** `resolve` turns CSS colours such as `var(--…)` into plain ones. */
export function diagramSvg({ fen, flipped, lastMove, shapes, coordinates }: Diagram, resolve: (color: string) => string): string {
  const place = (column: number, row: number): [number, number] => [(flipped ? 7 - column : column) * S, (flipped ? 7 - row : row) * S];
  const square = (name: string) => place("abcdefgh".indexOf(name.charAt(0)), 8 - Number(name.charAt(1)));
  const out: string[] = [`<rect width="360" height="360" fill="${resolve("var(--square-light)")}"/>`];
  const dark = resolve("var(--square-dark)");
  for (let row = 0; row < 8; row++)
    for (let column = 1 - (row % 2); column < 8; column += 2) out.push(`<rect x="${column * S}" y="${row * S}" width="${S}" height="${S}" fill="${dark}"/>`);
  for (const name of lastMove ? moveSquares(lastMove) : []) {
    const [x, y] = square(name);
    out.push(`<rect x="${x}" y="${y}" width="${S}" height="${S}" fill="${resolve("var(--square-last)")}" fill-opacity="0.5"/>`);
  }
  if (coordinates) {
    const text = (x: number, y: number, value: string | number, anchor: string) => `<text x="${x}" y="${y}" text-anchor="${anchor}">${value}</text>`;
    out.push(`<g font-family="Inter, Helvetica, Arial, sans-serif" font-size="8" font-weight="600" fill="${resolve("var(--ink)")}">`);
    for (let i = 0; i < 8; i++) {
      out.push(text(2.5, i * S + 9, flipped ? i + 1 : 8 - i, "start"));
      out.push(text((i + 1) * S - 2.5, 357, "abcdefgh".charAt(flipped ? 7 - i : i), "end"));
    }
    out.push("</g>");
  }
  (fen.split(" ")[0] ?? "").split("/").forEach((line, row) => {
    let column = 0;
    for (const c of line) {
      if (/\d/.test(c)) column += Number(c);
      else {
        const [x, y] = place(column++, row);
        out.push(`<g transform="translate(${x} ${y})">${pieces()[c] ?? ""}</g>`);
      }
    }
  });
  for (const shape of shapes) {
    const color = resolve(shape.brush ?? "var(--square-selected)");
    const [x1, y1] = square(shape.from).map((v) => v + S / 2) as [number, number];
    if (!shape.to) {
      out.push(`<circle cx="${x1}" cy="${y1}" r="20" fill="none" stroke="${color}" stroke-width="3" opacity="0.82"/>`);
      continue;
    }
    const [x2, y2] = square(shape.to).map((v) => v + S / 2) as [number, number];
    const length = Math.hypot(x2 - x1, y2 - y1);
    const [dx, dy] = [(x2 - x1) / length, (y2 - y1) / length];
    const [bx, by] = [x2 - dx * 21, y2 - dy * 21];
    const tip = [[x2 - dx * 4, y2 - dy * 4], [bx - dy * 12, by + dx * 12], [bx + dy * 12, by - dx * 12]].map(([x = 0, y = 0]) => `${n(x)},${n(y)}`).join(" ");
    out.push(`<g opacity="0.82" fill="${color}" stroke="${color}"><path d="M${n(x1)} ${n(y1)}L${n(bx)} ${n(by)}" stroke-width="7" stroke-linecap="round"/><path d="M${tip.replaceAll(" ", "L")}Z" stroke="none"/></g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 360" width="720" height="720">${out.join("")}</svg>`;
}

/** Colours of the light scheme, as a picture is usually printed or put on a white page. */
export function resolveColor(color: string): string {
  const probe = document.createElement("i");
  probe.style.cssText = "color-scheme: light; display: none";
  probe.style.color = color;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

export async function toPng(svg: string, size = 1440): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = Object.assign(new Image(), { src: url });
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
    canvas.getContext("2d")?.drawImage(image, 0, 0, size, size);
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
