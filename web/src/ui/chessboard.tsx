import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { DrawBrush, DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { boardInfo, moveSquares, needsPromotion } from "@/lib/game";
import { type Key as Text, useI18n } from "@/lib/i18n";
import type { Quality } from "@/lib/quality";
import { QualityMark } from "./quality";
import "./chessboard.css";

export interface BoardShape {
  from: string;
  /** Without a target the square is circled. */
  to?: string;
  /** Any CSS colour, also `var(--…)`. */
  brush?: string;
  label?: string;
}

export interface ChessboardProps {
  fen: string;
  flipped?: boolean;
  /** Last move in UCI notation, highlighted on the board. */
  lastMove?: string;
  interactive?: boolean;
  /** Return false to snap back. */
  onMove?: (uci: string) => boolean | void;
  color?: "white" | "black" | "both";
  shapes?: BoardShape[];
  /** How good the last move was, shown at the corner of its square. */
  mark?: { quality: Quality; label: string };
  /** Arrows and circles drawn with the right mouse button. They disappear with the position. */
  onDraw?: (shapes: BoardShape[]) => void;
  coordinates?: boolean;
  className?: string;
}

const DRAWN: Record<string, string> = { green: "#15781b", red: "#a3231b", blue: "#1162b9", yellow: "#c98a00" };

const FILES = "abcdefgh";
const ROLES: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const PROMOTIONS = ["q", "n", "r", "b"];

/** Turn, check and legal moves. A position under construction may be illegal; then nothing can be moved. */
function infoOf(fen: string) {
  try {
    return boardInfo(fen);
  } catch {
    return { turn: fen.split(" ")[1] === "b" ? ("black" as const) : ("white" as const), check: false, dests: new Map<Key, Key[]>() };
  }
}

/** A board to play on. It is square and fills the width of its parent. */
export function Chessboard({ fen, flipped = false, lastMove, interactive = true, onMove, color = "both", shapes, mark, onDraw, coordinates = true, className }: ChessboardProps) {
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const ground = useRef<Api | null>(null);
  const shown = useRef({ fen: "", round: 0 });
  const [round, setRound] = useState(0);
  const [promotion, setPromotion] = useState<{ fen: string; from: string; to: string } | null>(null);
  const owner = useOwnerWindow(frame);

  const finish = (uci: string) => {
    onMove?.(uci);
    // Shows the position from the props again: the new one, or the old one after a refused move.
    setRound((n) => n + 1);
  };
  const moved = useRef<(from: string, to: string) => void>(undefined);
  moved.current = (from, to) => (needsPromotion(fen, from, to) ? setPromotion({ fen, from, to }) : finish(from + to));

  const draw = useRef<(shapes: DrawShape[]) => void>(undefined);
  draw.current = (list) => onDraw?.(list.map((s) => ({ from: s.orig, to: s.dest, brush: DRAWN[s.brush ?? "green"] })));

  useEffect(() => {
    if (!frame.current) return;
    // Keys are ids in the page, so every board needs its own.
    const brush = (name: string): DrawBrush => ({ key: `${id}${name}`, color: DRAWN[name] ?? "", opacity: 1, lineWidth: 10 });
    const api = Chessground(frame.current, {
      coordinates: false,
      animation: { enabled: !matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 180 },
      premovable: { enabled: false },
      movable: { free: false, rookCastle: false, events: { after: (from, to) => moved.current?.(from, to) } },
      drawable: { brushes: { green: brush("green"), red: brush("red"), blue: brush("blue"), yellow: brush("yellow") }, onChange: (list) => draw.current?.(list) },
    });
    ground.current = api;
    shown.current = { fen: "", round: 0 };
    return () => {
      ground.current = null;
      api.destroy();
    };
  }, [id]);

  const drawn = JSON.stringify(shapes ?? []);
  useEffect(() => {
    const api = ground.current;
    if (!api) return;
    const info = infoOf(fen);
    const brushes: Record<string, DrawBrush> = {};
    const autoShapes = (JSON.parse(drawn) as BoardShape[]).map((s, i, all): DrawShape => {
      const value = s.brush ?? "var(--primary)";
      const name = `${id}${value.replace(/\W/g, "")}`;
      brushes[name] = { key: name, color: value, opacity: 1, lineWidth: 10 };
      // Several engines with the same move: each later arrow is thinner, so that every colour stays visible.
      const below = all.slice(0, i).filter((o) => o.from === s.from && o.to === s.to).length;
      return {
        orig: s.from as Key,
        dest: s.to as Key | undefined,
        brush: name,
        modifiers: below ? { lineWidth: Math.max(3, 10 - 4 * below) } : undefined,
        label: s.label ? { text: s.label, fill: value } : undefined,
      };
    });
    // Setting a position removes the arrows drawn by hand, so only do it when it has changed.
    const fresh = shown.current.fen !== fen || shown.current.round !== round;
    shown.current = { fen, round };
    if (fresh) {
      setPromotion(null);
      if (api.state.drawable.shapes.length) draw.current?.([]);
    }
    api.set({
      ...(fresh ? { fen } : {}),
      orientation: flipped ? "black" : "white",
      turnColor: info.turn,
      check: info.check,
      lastMove: lastMove ? (moveSquares(lastMove) as Key[]) : undefined,
      movable: { color: interactive ? color : undefined, dests: interactive ? (info.dests as Map<Key, Key[]>) : new Map() },
      draggable: { enabled: interactive },
      selectable: { enabled: interactive },
      drawable: { brushes: { ...api.state.drawable.brushes, ...brushes }, autoShapes },
    });
  }, [id, fen, flipped, lastMove, interactive, color, drawn, round]);

  // After a move to another browser window chessground must learn about that window.
  useEffect(() => {
    const api = ground.current;
    const element = frame.current;
    if (!api || !element || owner === window) return;
    return serveForeignWindow(api, element, owner);
  }, [owner]);

  return (
    <div className={cn("board", className)} data-interactive={interactive}>
      <div ref={frame} />
      {coordinates && <Coordinates flipped={flipped} />}
      {mark && lastMove && <Badge square={moveSquares(lastMove).at(-1) ?? ""} flipped={flipped} {...mark} />}
      {promotion?.fen === fen && (
        <Promotion
          square={promotion.to}
          flipped={flipped}
          onChoose={(role) => {
            setPromotion(null);
            if (role) finish(promotion.from + promotion.to + role);
            else setRound((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

/** Sits on the upper right corner of a square, and inside the board at its edge. */
function Badge({ square, flipped, quality, label }: { square: string; flipped: boolean; quality: Quality; label: string }) {
  const file = FILES.indexOf(square.charAt(0));
  const rank = Number(square.charAt(1));
  const [column, row] = flipped ? [7 - file, rank - 1] : [file, 8 - rank];
  return (
    <span className="board-mark" style={{ left: `min(${(column + 1) * 12.5}% - var(--mark) * 0.65, 100% - var(--mark))`, top: `max(${row * 12.5}% - var(--mark) * 0.35, 0px)` }}>
      <QualityMark quality={quality} label={label} />
    </span>
  );
}

function Coordinates({ flipped }: { flipped: boolean }) {
  return (
    <div className="board-coords" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <span key={`r${i}`} style={{ left: "0.7%", top: `${i * 12.5 + 0.8}%` }}>
          {flipped ? i + 1 : 8 - i}
        </span>
      ))}
      {Array.from({ length: 8 }, (_, i) => (
        <span key={`f${i}`} style={{ right: `${87.5 - i * 12.5 + 0.7}%`, bottom: "0.8%" }}>
          {FILES[flipped ? 7 - i : i]}
        </span>
      ))}
    </div>
  );
}

function Promotion({ square, flipped, onChoose }: { square: string; flipped: boolean; onChoose: (role: string | null) => void }) {
  const { t } = useI18n();
  const file = FILES.indexOf(square.charAt(0));
  const white = square.charAt(1) === "8";
  const atTop = white !== flipped;
  return (
    <div
      role="group"
      aria-label={t("board.promotion")}
      className="absolute inset-0 z-20 bg-black/35"
      onClick={() => onChoose(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") onChoose(null);
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (step) {
          const buttons = [...e.currentTarget.querySelectorAll("button")];
          buttons.at((buttons.indexOf(e.target as HTMLButtonElement) + step) % buttons.length)?.focus();
          e.preventDefault();
        }
        e.stopPropagation();
      }}
    >
      <div className={cn("absolute flex w-[12.5%] overflow-hidden rounded-md bg-paper shadow-xl", atTop ? "top-0 flex-col" : "bottom-0 flex-col-reverse")} style={{ left: `${(flipped ? 7 - file : file) * 12.5}%` }}>
        {PROMOTIONS.map((role, i) => (
          <button
            key={role}
            type="button"
            autoFocus={i === 0}
            aria-label={t(`board.piece.${role}` as Text)}
            title={t(`board.piece.${role}` as Text)}
            className="cursor-pointer outline-none hover:bg-(--square-last) focus-visible:bg-(--square-last)"
            onClick={(e) => {
              e.stopPropagation();
              onChoose(role);
            }}
          >
            <PieceIcon piece={white ? role.toUpperCase() : role} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** One piece by its FEN letter. */
export function PieceIcon({ piece, className }: { piece: string; className?: string }) {
  return <span aria-hidden="true" className={cn("cg-wrap piece-icon", className)} dangerouslySetInnerHTML={{ __html: pieceTag(piece) }} />;
}

/** Only fixed names get into the markup, whatever the FEN contains. */
const pieceTag = (letter: string, style = "") => {
  const role = ROLES[letter.toLowerCase()];
  return role ? `<piece class="${letter === letter.toLowerCase() ? "black" : "white"} ${role}"${style && ` style="${style}"`}></piece>` : "";
};

const at = (column: number, row: number, flipped: boolean) => `transform:translate(${(flipped ? 7 - column : column) * 100}%,${(flipped ? 7 - row : row) * 100}%)`;

function boardMarkup(fen: string, flipped: boolean, lastMove?: string): string {
  let html = "";
  for (const square of lastMove ? moveSquares(lastMove) : [])
    html += `<square class="last-move" style="will-change:auto;${at(FILES.indexOf(square.charAt(0)), 8 - Number(square.charAt(1)), flipped)}"></square>`;
  (fen.split(" ")[0] ?? "").split("/").forEach((line, row) => {
    let column = 0;
    for (const c of line) {
      if (/\d/.test(c)) column += Number(c);
      else html += pieceTag(c, at(column++, row, flipped));
    }
  });
  return `<cg-board>${html}</cg-board>`;
}

/** Just a picture of a position: no chessground behind it, so lists can show many of them. */
export const MiniBoard = memo(function MiniBoard({ fen, flipped = false, lastMove, className }: Pick<ChessboardProps, "fen" | "flipped" | "lastMove" | "className">) {
  const markup = useMemo(() => ({ __html: boardMarkup(fen, flipped, lastMove) }), [fen, flipped, lastMove]);
  return (
    <div className={cn("board pointer-events-none", className)}>
      <div className="cg-wrap board-pieces" dangerouslySetInnerHTML={markup} />
    </div>
  );
});

/** The browser window that shows the element. Docked windows can be moved to one of their own and back. */
export function useOwnerWindow(ref: React.RefObject<HTMLElement | null>): Window & typeof globalThis {
  const [owner, setOwner] = useState<Window & typeof globalThis>(window);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () => {
      const now = element.ownerDocument.defaultView;
      if (now) setOwner(() => now);
    };
    const observer = new ResizeObserver(check);
    observer.observe(element);
    element.addEventListener("pointerenter", check);
    element.addEventListener("pointerdown", check, true);
    check();
    return () => {
      observer.disconnect();
      element.removeEventListener("pointerenter", check);
      element.removeEventListener("pointerdown", check, true);
    };
  }, [ref]);
  return owner;
}

/**
 * Chessground listens to the document it was loaded in. For a board in another browser window this passes on
 * the end of every drag, follows its size, and draws with its frames while the main window is covered.
 */
function serveForeignWindow(api: Api, element: HTMLElement, owner: Window & typeof globalThis): () => void {
  const stop = new AbortController();
  const { signal } = stop;
  const forward = (type: "mousemove" | "mouseup") => (e: MouseEvent | TouchEvent) => {
    if (!api.state.draggable.current && !api.state.drawable.current) return;
    const point = "changedTouches" in e ? e.changedTouches[0] : e;
    if (!point) return;
    if ("changedTouches" in e) e.preventDefault();
    document.dispatchEvent(new MouseEvent(type, { clientX: point.clientX, clientY: point.clientY, ctrlKey: e.ctrlKey }));
  };
  const page = owner.document;
  for (const name of ["mousemove", "touchmove"] as const) page.addEventListener(name, forward("mousemove"), { signal, passive: false });
  for (const name of ["mouseup", "touchend"] as const) page.addEventListener(name, forward("mouseup"), { signal, passive: false });
  const redraw = () => api.redrawAll();
  const size = new owner.ResizeObserver(redraw);
  size.observe(element);
  document.addEventListener("visibilitychange", redraw, { signal });
  const giveBack = borrowFrames(owner);
  return () => {
    stop.abort();
    size.disconnect();
    giveBack();
    redraw();
  };
}

const lenders: Window[] = [];
let ownFrames: typeof requestAnimationFrame | null = null;

function borrowFrames(owner: Window): () => void {
  lenders.push(owner);
  if (!ownFrames) {
    const own = window.requestAnimationFrame.bind(window);
    ownFrames = own;
    window.requestAnimationFrame = (draw) => {
      const lender = document.hidden ? lenders.find((w) => !w.closed && !w.document.hidden) : undefined;
      // The clocks of two windows differ, so the callback gets the time of this one.
      return lender ? lender.requestAnimationFrame(() => draw(performance.now())) : own(draw);
    };
  }
  return () => {
    lenders.splice(lenders.indexOf(owner), 1);
    if (lenders.length || !ownFrames) return;
    window.requestAnimationFrame = ownFrames;
    ownFrames = null;
  };
}
