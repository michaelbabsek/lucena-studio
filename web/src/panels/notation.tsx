import { ArrowUpToLine, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, MessageSquare, Save, Trash2 } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { type MoveNode, NAGS, type Path, type Tree, countPlies, header, nodeAt, updateNode } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { QUALITIES, SYMBOLS } from "@/lib/quality";
import { type Board, boardOf, boards, openDialog, state, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select, Textarea } from "@/ui/field";
import { QualityMark } from "@/ui/quality";
import { San } from "@/ui/san";
import { moveNumber } from "./board-info";
import { POSITION_NAGS, type Paragraph, paragraphs, pathOf, symbols } from "./notation-text";
import { BoardSelect, Footer, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const set = (id: number, change: Partial<Board>) => state.set((s) => ({ boards: { ...s.boards, [id]: { ...boardOf(id), ...change } } }));

export default function NotationPanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const id = params.board ?? 1;
  const board = useBoard(id);
  const { tree, path } = board;
  const node = nodeAt(tree, path);
  const [writing, setWriting] = useState(false);
  const [removed, setRemoved] = useState<{ tree: Tree; path: Path; after: Tree } | null>(null);
  const text = useMemo(() => paragraphs(tree), [tree]);
  const total = useMemo(() => Math.ceil(countPlies(tree) / 2), [tree]);
  const current = path.join(".");

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const move = box?.querySelector('[aria-current="true"]');
    if (!box) return;
    if (!move) return void (box.scrollTop = 0);
    const [outer, inner] = [box.getBoundingClientRect(), move.getBoundingClientRect()];
    const margin = Math.min(48, outer.height / 4);
    if (inner.top < outer.top + margin) box.scrollTop += inner.top - outer.top - margin;
    else if (inner.bottom > outer.bottom - margin) box.scrollTop += inner.bottom - outer.bottom + margin;
  }, [current, id, text]);

  const nags = node?.nags ?? [];
  const toggle = (group: Record<number, string>, nag: number) => {
    const rest = nags.filter((n) => !(n in group));
    boards.annotate(id, { nags: !nag || nags.includes(nag) ? rest : [...rest, nag].sort((a, b) => a - b) });
  };
  const remove = () => {
    boards.remove(id);
    setRemoved({ tree, path, after: boardOf(id).tree });
  };

  return (
    <Panel>
      <Toolbar className="flex-nowrap">
        <div className="-ml-1 flex items-center">
          {(
            [
              ["first", ChevronFirst, !path.length],
              ["previous", ChevronLeft, !path.length],
              ["next", ChevronRight, !(node ?? tree).children.length],
              ["last", ChevronLast, !(node ?? tree).children.length],
            ] as const
          ).map(([to, Icon, disabled]) => (
            <Button key={to} variant="ghost" size="icon" className={cn("size-6.5 [&_svg]:size-4", (to === "first" || to === "last") && "@max-sm:hidden")} aria-label={t(`board.${to}`)} title={t(`board.${to}`)} disabled={disabled} onClick={() => boards.step(id, to)}>
              <Icon />
            </Button>
          ))}
        </div>
        <span className="truncate font-semibold @max-[15rem]:hidden">
          {node ? t("board.moveOf", { move: moveNumber(node).replace(/\D/g, ""), total: Math.max(total, Number(moveNumber(node).replace(/\D/g, ""))) }) : t("board.moves", { count: total })}
        </span>
        {board.dirty && <span className="text-muted-foreground @max-md:sr-only">{t("board.unsaved")}</span>}
        <Button className="ml-auto" variant={board.dirty ? "default" : "outline"} aria-label={t("board.save")} title={t("board.save")} disabled={!board.dirty && !!board.stored} onClick={() => openDialog({ type: "save", board: id })}>
          <Save />
          <span className="@max-lg:hidden">{t("board.saveShort")}</span>
        </Button>
        <div className="flex">
          <BoardSelect value={id} onChange={(n) => update({ board: n })} />
        </div>
      </Toolbar>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2.5"
        onClick={(e) => {
          const key = (e.target as Element).closest("[data-move]")?.getAttribute("data-move");
          if (key != null) boards.go(id, pathOf(key));
        }}
      >
        <GameHeader tree={tree} />
        {tree.comment && <p className="mb-1 text-muted-foreground">{tree.comment}</p>}
        {text.length ? (
          <div className="leading-[1.75]">
            {text.map((p) => (
              <Lines key={p.key} paragraph={p} current={p.moves.some((m) => m.key === current) ? current : null} />
            ))}
            {header(tree, "Result") && header(tree, "Result") !== "*" && <p className="font-semibold">{resultText(header(tree, "Result"))}</p>}
          </div>
        ) : (
          <Message action={{ label: t("board.paste"), run: () => openDialog({ type: "setup", board: id }) }}>{t("board.noMoves")}</Message>
        )}
      </div>
      {removed?.after === tree && (
        <div role="status" className="flex items-center gap-2 border-t border-border bg-muted px-3 py-1.5">
          <span className="min-w-0 flex-1">{t("board.removed")}</span>
          <Button
            size="small"
            onClick={() => {
              set(id, { tree: removed.tree, path: removed.path });
              setRemoved(null);
            }}
          >
            {t("board.undo")}
          </Button>
        </div>
      )}
      {writing && <CommentEditor key={`${id} ${current}`} id={id} tree={tree} path={path} node={node} onClose={() => setWriting(false)} />}
      <Footer className="gap-1.5 overflow-x-auto [scrollbar-width:none]">
        <div role="group" aria-label={t("board.symbols")} className="flex">
          {[3, 1, 5, 6, 2, 4].map((nag) => (
            <button
              key={nag}
              type="button"
              disabled={!node}
              aria-pressed={nags.includes(nag)}
              title={t(`board.nag.${nag}` as "board.nag.1")}
              aria-label={t(`board.nag.${nag}` as "board.nag.1")}
              onClick={() => toggle(NAGS, nag)}
              className="h-6.5 min-w-6.5 cursor-pointer rounded-md px-1 font-semibold text-card-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {NAGS[nag]}
            </button>
          ))}
        </div>
        <Select className="w-28 @max-sm:hidden" aria-label={t("board.position")} title={t("board.position")} disabled={!node} value={nags.find((n) => n in POSITION_NAGS) ?? 0} onChange={(e) => toggle(POSITION_NAGS, Number(e.target.value))}>
          <option value={0}>{t("board.position")}</option>
          {Object.entries(POSITION_NAGS).map(([nag, symbol]) => (
            <option key={nag} value={nag}>
              {symbol} {t(`board.nag.${nag}` as "board.nag.10")}
            </option>
          ))}
        </Select>
        <Button variant="ghost" className="ml-auto px-1.5" aria-pressed={writing} title={t("board.comment")} aria-label={t("board.comment")} onClick={() => setWriting(!writing)}>
          <MessageSquare />
          <span className="@max-md:hidden">{t("board.comment")}</span>
        </Button>
        <Button variant="ghost" size="icon" disabled={path.every((i) => i === 0)} aria-label={t("board.promoteLine")} title={t("board.promoteLine")} onClick={() => boards.promote(id)}>
          <ArrowUpToLine />
        </Button>
        <Button variant="ghost" size="icon" disabled={!node} aria-label={t("board.removeLine")} title={t("board.removeLine")} onClick={remove}>
          <Trash2 />
        </Button>
      </Footer>
    </Panel>
  );
}

const resultText = (result: string) => (result === "1/2-1/2" ? "½–½" : result.replace("-", "–"));

function GameHeader({ tree }: { tree: Tree }) {
  const { date } = useI18n();
  const value = (name: string) => header(tree, name);
  const [white, black, result] = [value("White"), value("Black"), value("Result")];
  if (!white && !black) return null;
  const round = value("Round");
  const details = [value("Event"), value("Site") !== value("Event") && !/^https?:/.test(value("Site")) && value("Site"), round && round !== "-" && `(${round})`, date(value("Date").replaceAll(".", "-").replace(/-\?.*/, "")), value("ECO")].filter(Boolean);
  const player = (name: string, elo: string) => (
    <>
      <span className="font-semibold">{name || "?"}</span>
      {elo && <span className="text-muted-foreground"> {elo}</span>}
    </>
  );
  return (
    <header className="mb-2 border-b border-border pb-2">
      <p className="text-balance">
        {player(white, value("WhiteElo"))} – {player(black, value("BlackElo"))}
        {result && result !== "*" && <span className="ml-2 font-semibold">{resultText(result)}</span>}
      </p>
      {details.length > 0 && <p className="text-muted-foreground">{details.join(", ")}</p>}
    </header>
  );
}

const INDENT = ["", "ml-4", "ml-8", "ml-12", "ml-16"];

/** One paragraph. Only the ones that contain the old and the new current move are drawn again. */
export const Lines = memo(function Lines({ paragraph, current }: { paragraph: Paragraph; current: string | null }) {
  const { depth, moves } = paragraph;
  return (
    <p className={cn("[content-visibility:auto] [contain-intrinsic-size:auto_46px]", INDENT[Math.min(depth, 4)], depth > 0 && "text-muted-foreground")}>
      {moves.map(({ key, number, node }) => {
        const active = key === current;
        const marks = symbols(node.nags);
        const judged = QUALITIES.find((q) => SYMBOLS[q]?.text === marks.move);
        return (
          <span key={key}>
            {node.before && <span className="text-muted-foreground">{node.before} </span>}
            <button
              type="button"
              data-move={key}
              tabIndex={active || (current === null && key === "0") ? 0 : -1}
              aria-current={active || undefined}
              className={cn(
                "cursor-pointer -mx-[2px] rounded-[4px] px-[3px] whitespace-nowrap outline-none hover:bg-selected focus-visible:ring-2 focus-visible:ring-ring",
                depth === 0 && "font-medium",
                active && "mx-0 bg-primary font-semibold text-primary-foreground hover:bg-primary",
              )}
            >
              {number}
              <San san={node.san} />
              {judged ? <QualityMark quality={judged} className="ml-0.5" /> : marks.move}
            </button>
            {marks.position && <span className="px-0.5">{marks.position}</span>}{" "}
            {node.comment && <span className="text-muted-foreground">{node.comment} </span>}
          </span>
        );
      })}
    </p>
  );
});

function CommentEditor({ id, tree, path, node, onClose }: { id: number; tree: Tree; path: Path; node: MoveNode | undefined; onClose: () => void }) {
  const { t } = useI18n();
  const stored = node ? node.comment : tree.comment;
  const [text, setText] = useState(stored);
  const latest = useRef(text);
  latest.current = text;
  // Written to the move it was opened for, even if the board has moved on by then.
  const save = () => {
    const now = boardOf(id).tree;
    const target = path.length ? nodeAt(now, path)?.comment : now.comment;
    const comment = latest.current.trim();
    if (target !== undefined && target !== comment) set(id, { tree: updateNode(now, path, { comment }), dirty: true });
  };
  const saver = useRef(save);
  saver.current = save;
  useEffect(() => {
    const timer = setTimeout(() => saver.current(), 500);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => () => saver.current(), []);
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-border p-2.5">
      <Textarea
        autoFocus
        rows={3}
        value={text}
        aria-label={t("board.comment")}
        placeholder={node ? t("board.commentOn", { move: moveNumber(node) + node.san }) : t("board.commentOnGame")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) onClose();
        }}
      />
    </div>
  );
}
