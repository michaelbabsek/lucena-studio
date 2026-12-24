import { ArrowUpDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ChevronUp, X } from "lucide-react";
import { type ReactNode, type WheelEvent, useMemo, useRef, useState } from "react";
import { copyFen, copyPgn, download, fail } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { formatScore, whiteShare } from "@/lib/engine";
import { START_FEN, type Tree, boardInfo, header, nodeAt } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { type Hint, boards, openDialog, state, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { type BoardShape, Chessboard } from "@/ui/chessboard";
import { Checkbox, Input } from "@/ui/field";
import { San } from "@/ui/san";
import { diagramSvg, resolveColor, toPng } from "./board-diagram";
import { BAR, FOOTER, GAP, type Material, PAD, bestHint, boardLayout, material, moveNumber, typedMove, useOpening, useSize, useStep } from "./board-info";
import { moveSound } from "./board-sound";
import { Panel } from "./shared";
import type { PanelProps } from "./types";

const NO_HINTS: Record<string, Hint> = {};
const GLYPHS: Record<string, string> = { q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const WHEEL_STEP = 50;

const score = (result: string, color: "white" | "black") => {
  if (result === "1/2-1/2") return "½";
  const [white, black] = result.split("-");
  return (color === "white" ? white : black) ?? "";
};

export default function BoardPanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const id = params.board ?? 1;
  const board = useBoard(id);
  const active = state.use((s) => s.active === id);
  const hints = state.use((s) => s.hints[id] ?? NO_HINTS);
  const options = { arrows: true, coordinates: true, sound: false, ...params.options };
  const [open, setOpen] = useState(false);
  const [drawn, setDrawn] = useState<BoardShape[]>([]);

  const root = useRef<HTMLDivElement>(null);
  const area = useSize(root);
  const { side, size } = boardLayout(area.width, area.height);

  const { tree, path, flipped } = board;
  const node = nodeAt(tree, path);
  const fen = node?.fen ?? tree.start;
  const info = useMemo(() => boardInfo(fen), [fen]);
  const opening = useOpening(tree, path);
  const pieces = useMemo(() => material(tree.start, fen), [tree.start, fen]);
  const hint = bestHint(Object.values(hints), fen);
  const arrows = options.arrows ? Object.values(hints).filter((h) => h.fen === fen).map((h) => ({ from: h.uci.slice(0, 2), to: h.uci.slice(2, 4), brush: `var(--data-${h.family})` })) : [];
  useStep(path, () => options.sound && node && moveSound(node.san));

  const wheel = useRef(0);
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) return;
    wheel.current += e.deltaMode ? e.deltaY * WHEEL_STEP : e.deltaY;
    if (Math.abs(wheel.current) < WHEEL_STEP) return;
    boards.step(id, wheel.current > 0 ? "next" : "previous");
    wheel.current = 0;
  };

  const over = info.over ? t(info.check ? "board.mate" : "board.drawn") : null;
  const atEnd = !!node && !node.children.length && path.every((i) => i === 0);
  const person = (color: "white" | "black") => {
    const result = header(tree, "Result");
    const turn = info.turn === color;
    return {
      color,
      tree,
      pieces: pieces[color],
      status: atEnd && /\d/.test(result) ? score(result, color) : turn ? (over ?? t("board.toMove")) : "",
    };
  };
  const [above, below] = flipped ? (["white", "black"] as const) : (["black", "white"] as const);

  const diagram = () =>
    diagramSvg({ fen, flipped, lastMove: node?.uci, shapes: [...arrows, ...drawn], coordinates: options.coordinates }, resolveColor);
  const name = `${t("board.fileName")}-${path.length ? `${moveNumber(node!).replace(/\D/g, "")}${node!.san.replace(/[^\w-]/g, "")}` : "start"}`;

  const controls = (
    <div className="flex shrink-0 items-center">
      {!side && <Control label={t("board.first")} onClick={() => boards.step(id, "first")} disabled={!path.length} icon={<ChevronFirst />} />}
      <Control label={t("board.previous")} onClick={() => boards.step(id, "previous")} disabled={!path.length} icon={<ChevronLeft />} />
      <Control label={t("board.next")} onClick={() => boards.step(id, "next")} disabled={!(node ?? tree).children.length} icon={<ChevronRight />} />
      {!side && <Control label={t("board.last")} onClick={() => boards.step(id, "last")} disabled={!(node ?? tree).children.length} icon={<ChevronLast />} />}
      <Control label={t("board.flip")} onClick={() => boards.flip(id)} icon={<ArrowUpDown />} />
    </div>
  );
  const more = (
    <Button variant="ghost" size="icon" className="size-6.5" aria-expanded={open} aria-label={t("board.more")} title={t("board.more")} onClick={() => setOpen(!open)}>
      <ChevronUp className={cn("transition-transform", open && "rotate-180")} />
    </Button>
  );

  const square = (
    <div className="flex shrink-0" style={{ gap: GAP, height: size }}>
      <EvaluationBar hint={hint} flipped={flipped} />
      <div style={{ width: size }} onWheel={onWheel}>
        <Chessboard
          fen={fen}
          flipped={flipped}
          lastMove={node?.uci}
          onMove={(uci) => boards.play(id, uci)}
          shapes={arrows}
          onDraw={setDrawn}
          coordinates={options.coordinates}
        />
      </div>
    </div>
  );

  return (
    <Panel>
      <div ref={root} data-board-active={active} className="relative min-h-0 flex-1 overflow-hidden">
        {area.width > 0 &&
          (side ? (
            <div className="flex h-full justify-center" style={{ padding: PAD, gap: PAD }}>
              {square}
              <div className="flex w-32 max-w-64 min-w-0 grow flex-col justify-between" style={{ height: size }}>
                <Person {...person(above)} stacked />
                <div className="grid gap-0.5">
                  <p className="font-semibold text-balance">{opening?.name ?? t(tree.start === START_FEN ? "board.startPosition" : "board.ownPosition")}</p>
                  {node && (
                    <p className="text-muted-foreground">
                      {t("board.after")} {moveNumber(node)}
                      <San san={node.san} />
                    </p>
                  )}
                </div>
                <div className="grid gap-1.5">
                  <Person {...person(below)} stacked />
                  <div className="-ml-1.5 flex items-center">
                    {controls}
                    {more}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col">
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
                <div style={{ width: size + BAR + GAP }}>
                  <Person {...person(above)} />
                  {square}
                  <Person {...person(below)} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1 border-t border-border px-1.5" style={{ height: FOOTER }}>
                {controls}
                <p className="min-w-0 flex-1 truncate px-1 text-muted-foreground" title={opening ? `${opening.eco} ${opening.name}` : undefined}>
                  {opening && (
                    <>
                      <span className="mr-1.5 font-mono text-[11px]">{opening.eco}</span>
                      {opening.name}
                    </>
                  )}
                </p>
                {hint && <span className="px-1 font-semibold">{formatScore(hint)}</span>}
                {more}
              </div>
            </div>
          ))}
        {open && (
          <Drawer onClose={() => setOpen(false)} offset={side ? 0 : FOOTER}>
            <MoveInput fen={fen} play={(uci) => boards.play(id, uci)} />
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {(["arrows", "coordinates", "sound"] as const).map((option) => (
                <label key={option} className="flex cursor-pointer items-center gap-1.5">
                  <Checkbox checked={!!options[option]} onChange={(e) => update({ options: { ...params.options, [option]: e.target.checked } })} />
                  {t(`board.option.${option}` as Key)}
                </label>
              ))}
            </div>
            <div className="grid gap-1.5">
              <h3 className="heading">{t("board.share")}</h3>
              <div className="flex flex-wrap gap-1.5">
                <Button onClick={() => download(`${name}.svg`, new Blob([diagram()], { type: "image/svg+xml" }))}>{t("board.saveSvg")}</Button>
                <Button onClick={() => void toPng(diagram()).then((png) => download(`${name}.png`, png), fail)}>{t("board.savePng")}</Button>
                <Button onClick={() => void copyFen(id)}>{t("board.copyFen")}</Button>
                <Button onClick={() => void copyPgn(id)}>{t("board.copyPgn")}</Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 border-t border-border pt-2.5">
              <Button onClick={() => openDialog({ type: "setup", board: id })}>{t("board.setUp")}</Button>
              <Button onClick={() => openDialog({ type: "save", board: id })}>{t("board.save")}</Button>
            </div>
          </Drawer>
        )}
      </div>
    </Panel>
  );
}

function Control({ label, icon, ...props }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" size="icon" className="size-6.5 [&_svg]:size-4" aria-label={label} title={label} {...props}>
      {icon}
    </Button>
  );
}

function Person({ color, tree, pieces, status, stacked }: { color: "white" | "black"; tree: Tree; pieces: Material; status: string; stacked?: boolean }) {
  const { t } = useI18n();
  const prefix = color === "white" ? "White" : "Black";
  const [title, elo] = [header(tree, `${prefix}Title`), header(tree, `${prefix}Elo`)];
  const captured = (pieces.taken || pieces.lead > 0) && (
    <span className="flex min-w-0 shrink items-center overflow-hidden text-muted-foreground" title={t("board.captured")}>
      <span aria-hidden="true" className="flex text-[13px]">
        {[...pieces.taken].map((p, i, all) => (
          <span key={i} className={cn("figurine -mr-[7px] text-[14px]!", all[i + 1] !== p && "mr-0")}>
            {GLYPHS[p]}
          </span>
        ))}
      </span>
      {pieces.lead > 0 && <span className="ml-1 text-[11px]">+{pieces.lead}</span>}
    </span>
  );
  const who = (
    <>
      <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full border border-muted-foreground", color === "white" ? "bg-(--win)" : "bg-(--loss)")} />
      {title && <span className="text-muted-foreground">{title}</span>}
      <span className="truncate font-semibold">{header(tree, prefix) || t(`common.${color}`)}</span>
    </>
  );
  if (stacked)
    return (
      <div className="grid gap-0.5">
        <p className="flex min-w-0 items-center gap-1.5">{who}</p>
        <p className="flex min-h-4.5 items-center gap-2 text-muted-foreground">
          {elo}
          {status && <span className="font-medium text-card-foreground">{status}</span>}
        </p>
        {captured}
      </div>
    );
  return (
    <div className="flex h-6.5 items-center gap-1.5">
      {who}
      {elo && <span className="text-muted-foreground">{elo}</span>}
      <span className="ml-auto" />
      {captured}
      {status && <span className="shrink-0 pl-1.5 font-medium">{status}</span>}
    </div>
  );
}

/** White's share. Without an evaluation of exactly this position the bar stays empty. */
function EvaluationBar({ hint, flipped }: { hint?: Hint; flipped: boolean }) {
  const { t } = useI18n();
  const share = hint ? whiteShare(hint.cp, hint.mate) : 50;
  const label = hint ? t("board.evaluation", { score: formatScore(hint) }) : t("board.noEvaluation");
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share)}
      title={label}
      className={cn("relative h-full shrink-0 overflow-hidden rounded-[3px] border border-border", hint ? "bg-[#2a0a0e]" : "bg-muted")}
      style={{ width: BAR }}
    >
      {hint && <div className={cn("absolute inset-x-0 bg-white transition-[height] duration-250", flipped ? "top-0" : "bottom-0")} style={{ height: `${share}%` }} />}
      <div className="absolute inset-x-0 top-1/2 h-px bg-active" />
    </div>
  );
}

function Drawer({ offset, onClose, children }: { offset: number; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div
      className="absolute inset-x-0 z-30 grid max-h-[calc(100%-36px)] animate-in gap-3 overflow-auto border-t border-border bg-card p-3 shadow-[0_-10px_30px_#1a020533] duration-150 fade-in slide-in-from-bottom-2"
      style={{ bottom: offset }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <Button variant="ghost" size="icon" className="absolute top-2.5 right-2" aria-label={t("common.close")} title={t("common.close")} onClick={onClose}>
        <X />
      </Button>
      {children}
    </div>
  );
}

function MoveInput({ fen, play }: { fen: string; play: (uci: string) => boolean }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        const uci = typedMove(fen, text);
        const done = !!uci && play(uci);
        setWrong(!done);
        if (done) setText("");
      }}
    >
      <Input
        autoFocus
        autoComplete="off"
        spellCheck={false}
        className="max-w-48"
        aria-label={t("board.typeMove")}
        placeholder={t("board.typeMove")}
        aria-invalid={wrong}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setWrong(false);
        }}
      />
      {wrong && (
        <span role="alert" className="text-destructive">
          {t("board.illegalMove")}
        </span>
      )}
    </form>
  );
}
