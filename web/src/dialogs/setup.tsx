import { ArrowUpDown, Eraser, Hand } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useMemo, useRef, useState } from "react";
import { openPgn, openPosition } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { fenAt, header, mainlineEnd, toPgn } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { boardOf, openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { MiniBoard, PieceIcon } from "@/ui/chessboard";
import { Dialog } from "@/ui/dialog";
import { Checkbox, Select, Textarea } from "@/ui/field";
import { useBoardNumber } from "@/workspace/dock";
import { type Draft, type Pasted, castlingAllowed, cleanFen, draftOf, emptyDraft, enPassantSquares, fenOf, problemOf, readPasted, squareName, startDraft } from "./setup-position";

const close = () => openDialog(null);

export default function SetupDialog({ board }: { board: number }) {
  const { t } = useI18n();
  const number = useBoardNumber(board);
  const [start] = useState(() => boardOf(board));
  const [draft, setDraft] = useState<Draft>(() => draftOf(fenAt(start.tree, start.path)) ?? startDraft);
  const [text, setText] = useState("");
  const [pasted, setPasted] = useState<Pasted | null>(null);
  const [flipped, setFlipped] = useState(start.flipped);
  const game = pasted?.type === "game" ? pasted : null;
  const problem = useMemo(() => problemOf(draft), [draft]);
  const allowed = castlingAllowed(draft);
  const passing = enPassantSquares(draft);

  const edit = (change: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...change }));
    setText("");
    setPasted(null);
  };
  const paste = (value: string) => {
    setText(value);
    const read = value.trim() ? readPasted(value) : null;
    setPasted(read);
    if (read?.type === "position") setDraft(read.draft);
  };
  const open = (newBoard: boolean) => {
    const target = newBoard ? { newBoard } : { board };
    if (game) openPgn(toPgn(game.tree), { ...target, ply: mainlineEnd(game.tree, []).length });
    else openPosition(cleanFen(draft), { ...target, flipped });
    close();
  };

  const ready = game ? true : pasted?.type !== "unknown" && !problem;
  return (
    <Dialog
      wide
      title={t("board.setup.title")}
      description={t("board.setup.intro")}
      onClose={close}
      footer={
        <>
          {start.dirty && <p className="mr-auto max-w-64 self-center text-muted-foreground">{t("board.setup.replaces", { number })}</p>}
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant={start.dirty ? "default" : "outline"} disabled={!ready} onClick={() => open(true)}>
            {t("board.setup.newBoard")}
          </Button>
          <Button variant={start.dirty ? "outline" : "default"} disabled={!ready} onClick={() => open(false)}>
            {t("board.setup.onBoard", { number })}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[18.5rem_1fr]">
        {game ? (
          <MiniBoard fen={game.end} flipped={flipped} className="self-start" />
        ) : (
          <Editor squares={draft.squares} flipped={flipped} onChange={(squares) => edit({ squares })} />
        )}
        <div className="grid content-start gap-4">
          <label className="grid gap-1.5">
            <span className="font-semibold">{t("board.setup.paste")}</span>
            <Textarea
              autoFocus
              rows={4}
              spellCheck={false}
              className="wrap-anywhere"
              placeholder={game ? undefined : fenOf(draft)}
              value={text}
              onChange={(e) => paste(e.target.value)}
              aria-invalid={pasted?.type === "unknown"}
            />
          </label>
          {game ? (
            <div className="grid gap-1">
              <p className="font-semibold">
                {header(game.tree, "White") || t("common.white")} – {header(game.tree, "Black") || t("common.black")}
              </p>
              <p className="text-muted-foreground">{t("board.moves", { count: Math.ceil(mainlineEnd(game.tree, []).length / 2) })}</p>
              {game.lost > 0 && <p className="text-destructive">{t("board.setup.lost", { count: game.lost })}</p>}
              {game.more > 0 && <p className="text-muted-foreground">{t("board.setup.more", { count: game.more })}</p>}
              <Button className="mt-1 justify-self-start" onClick={() => paste("")}>
                {t("board.setup.discard")}
              </Button>
            </div>
          ) : (
            <>
              <div role="radiogroup" aria-label={t("board.setup.turn")} className="grid grid-cols-2 gap-1 rounded-lg border border-border p-0.5">
                {(["w", "b"] as const).map((turn) => (
                  <button
                    key={turn}
                    type="button"
                    role="radio"
                    aria-checked={draft.turn === turn}
                    onClick={() => edit({ turn })}
                    className="h-7 cursor-pointer rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-primary aria-checked:font-semibold aria-checked:text-primary-foreground"
                  >
                    {t(turn === "w" ? "board.setup.whiteMoves" : "board.setup.blackMoves")}
                  </button>
                ))}
              </div>
              <fieldset className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-4 gap-y-1.5">
                <legend className="mb-1.5 font-semibold">{t("board.setup.castling")}</legend>
                {(["KQ", "kq"] as const).map((side) => (
                  <div key={side} className="contents">
                    <span className="text-muted-foreground">{t(side === "KQ" ? "common.white" : "common.black")}</span>
                    {[...side].map((right) => (
                      <label key={right} className={cn("flex items-center gap-1.5", allowed.includes(right) ? "cursor-pointer" : "opacity-45")}>
                        <Checkbox
                          disabled={!allowed.includes(right)}
                          checked={allowed.includes(right) && draft.castling.includes(right)}
                          onChange={(e) => edit({ castling: e.target.checked ? draft.castling + right : draft.castling.replace(right, "") })}
                        />
                        {right.toLowerCase() === "k" ? "O-O" : "O-O-O"}
                      </label>
                    ))}
                  </div>
                ))}
              </fieldset>
              {passing.length > 0 && (
                <label className="flex items-center gap-2">
                  <span className="font-semibold">{t("board.setup.enPassant")}</span>
                  <Select value={passing.includes(draft.enPassant) ? draft.enPassant : "-"} onChange={(e) => edit({ enPassant: e.target.value })}>
                    <option value="-">{t("board.setup.none")}</option>
                    {passing.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </Select>
                </label>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-1.5">
            {!game && (
              <>
                <Button onClick={() => edit(startDraft)}>{t("board.startPosition")}</Button>
                <Button onClick={() => edit(emptyDraft)}>{t("board.setup.clear")}</Button>
              </>
            )}
            <Button size="icon" aria-label={t("board.setup.flip")} title={t("board.setup.flip")} onClick={() => setFlipped(!flipped)}>
              <ArrowUpDown />
            </Button>
          </div>
          <p role="status" className="min-h-9 text-destructive">
            {pasted?.type === "unknown" ? t("board.setup.unknown") : !game && problem ? t(`board.setup.problem.${problem}` as Key) : ""}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

const MOVE = "move";
const ERASE = "";

/** Pieces are dragged, or chosen in the palette and put on squares by clicking or painting. */
function Editor({ squares, flipped, onChange }: { squares: readonly string[]; flipped: boolean; onChange: (squares: string[]) => void }) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState(MOVE);
  const [focus, setFocus] = useState(0);
  const [drag, setDrag] = useState<{ piece: string; from?: number; x: number; y: number; moved: boolean } | null>(null);
  const painting = useRef(false);

  const put = (index: number, piece: string) => {
    if (squares[index] !== piece) onChange(squares.map((p, i) => (i === index ? piece : p)));
  };
  const name = (piece: string) => (piece ? `${t(piece === piece.toUpperCase() ? "common.white" : "common.black")}, ${t(`board.piece.${piece.toLowerCase()}` as Key)}` : t("board.setup.emptySquare"));
  const point = (e: PointerEvent) => {
    const box = root.current?.getBoundingClientRect();
    return { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) };
  };
  const squareAt = (e: PointerEvent) => {
    const index = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-index]")?.getAttribute("data-index");
    return index == null ? null : Number(index);
  };

  const down = (e: PointerEvent) => {
    const target = e.target as Element;
    const index = squareAt(e);
    const piece = target.closest("[data-piece]")?.getAttribute("data-piece");
    if (index === null && !piece) return;
    root.current?.setPointerCapture(e.pointerId);
    if (piece) return setDrag({ piece, ...point(e), moved: false });
    if (index === null) return;
    setFocus(index);
    const here = squares[index] ?? "";
    if (e.button === 2) return put(index, "");
    if (tool === MOVE) return here ? setDrag({ piece: here, from: index, ...point(e), moved: false }) : undefined;
    painting.current = true;
    put(index, here === tool ? "" : tool);
  };
  const move = (e: PointerEvent) => {
    if (drag) {
      const now = point(e);
      setDrag({ ...drag, ...now, moved: drag.moved || Math.hypot(now.x - drag.x, now.y - drag.y) > 3 });
    } else if (painting.current) {
      const index = squareAt(e);
      if (index !== null) put(index, tool);
    }
  };
  const up = (e: PointerEvent) => {
    painting.current = false;
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) {
      if (drag.from === undefined) setTool(tool === drag.piece ? MOVE : drag.piece);
      return;
    }
    const target = squareAt(e);
    onChange(squares.map((p, i) => (i === target ? drag.piece : i === drag.from ? "" : p)));
  };
  const key = (e: KeyboardEvent, index: number) => {
    const turn = flipped ? -1 : 1;
    const step = { ArrowLeft: -turn, ArrowRight: turn, ArrowUp: -8 * turn, ArrowDown: 8 * turn }[e.key];
    if (step) {
      e.preventDefault();
      const next = index + step;
      if (next < 0 || next > 63 || (Math.abs(step) === 1 && next >> 3 !== index >> 3)) return;
      setFocus(next);
      root.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus();
    } else if (/^[prnbqk]$/i.test(e.key) && !e.metaKey && !e.ctrlKey) put(index, e.key);
    else if (e.key === "Delete" || e.key === "Backspace") put(index, "");
    else if ((e.key === "Enter" || e.key === " ") && tool !== MOVE) {
      e.preventDefault();
      put(index, tool);
    }
  };

  const palette = (pieces: string) => (
    <div className="flex justify-between">
      {[...pieces].map((piece) => (
        <button
          key={piece}
          type="button"
          data-piece={piece}
          aria-pressed={tool === piece}
          aria-label={name(piece)}
          title={name(piece)}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setTool(tool === piece ? MOVE : piece)}
          className="size-9 cursor-grab touch-none rounded-md bg-(--square-light) p-0.5 outline-none hover:brightness-105 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-active"
        >
          <PieceIcon piece={piece} />
        </button>
      ))}
      {(pieces === "KQRBNP" ? ([[MOVE, Hand, "board.setup.move"]] as const) : ([[ERASE, Eraser, "board.setup.erase"]] as const)).map(([id, Icon, label]) => (
        <Button key={id} variant="ghost" size="icon" className="size-9 [&_svg]:size-4" aria-pressed={tool === id} aria-label={t(label)} title={t(label)} onClick={() => setTool(id)}>
          <Icon />
        </Button>
      ))}
    </div>
  );

  return (
    <div ref={root} className="relative grid content-start gap-2 self-start select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} onContextMenu={(e) => e.preventDefault()}>
      {palette("kqrbnp")}
      <div role="grid" aria-label={t("board.setup.board")} className="grid aspect-square touch-none grid-cols-8 overflow-hidden rounded-[2px]">
        {squares.map((_, position) => {
          const index = flipped ? 63 - position : position;
          const piece = squares[index] ?? "";
          return (
            <button
              key={index}
              type="button"
              data-index={index}
              tabIndex={index === focus ? 0 : -1}
              aria-label={`${squareName(index)}, ${name(piece)}`}
              onKeyDown={(e) => key(e, index)}
              className={cn(
                "aspect-square min-w-0 outline-none focus-visible:shadow-[inset_0_0_0_3px_var(--square-selected)]",
                (index + (index >> 3)) % 2 ? "bg-(--square-dark)" : "bg-(--square-light)",
                tool === MOVE ? piece && "cursor-grab" : "cursor-pointer",
              )}
            >
              {piece && <PieceIcon piece={piece} className={cn(drag?.moved && drag.from === index && "opacity-30")} />}
            </button>
          );
        })}
      </div>
      {palette("KQRBNP")}
      {drag?.moved && (
        <div className="pointer-events-none absolute z-10 w-[12.5%] -translate-1/2" style={{ left: drag.x, top: drag.y }}>
          <PieceIcon piece={drag.piece} />
        </div>
      )}
    </div>
  );
}
