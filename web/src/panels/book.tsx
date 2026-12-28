import { ArrowRight, Check, Ellipsis, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fail, fitBoard, openLine } from "@/lib/actions";
import { addLine, countMoves, hasNews, lineTo, movesFrom, placesOf, positionKey, takeNotes } from "@/lib/book";
import { type Book, books, changeBook, loadBooks, selectBook, useBooks } from "@/lib/books";
import { type MoveNode, START_FEN, type Tree, fenAt, remove } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boards, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { CreateBook } from "./book-create";
import { ManageBook } from "./book-manage";
import { Lines } from "./notation";
import { paragraphs, pathOf } from "./notation-text";
import { Line } from "./line";
import { moveLabel } from "./line-data";
import { BoardSelect, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

/** The selected repertoire: its moves, how the position on the board relates to it, and ways to change it. */
export default function BookPanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const { list, book, selected, error } = useBooks();
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const board = params.board ?? 1;
  const first = list?.length === 0;
  const fit = () => {
    const now = books.get().book;
    if (now) fitBoard(board, now);
  };
  return (
    <Panel>
      <Toolbar>
        {!!list?.length && (
          <Select className="min-w-0 max-w-56 flex-1" aria-label={t("repertoire.book.selected")} value={selected ?? ""} onChange={(e) => (setCreating(false), setManaging(false), void selectBook(Number(e.target.value)).then(fit, fail))}>
            {list.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({t(`common.${b.side}`)})
              </option>
            ))}
          </Select>
        )}
        {!first && list && (
          <>
            <Button variant="ghost" size="icon" aria-label={t("repertoire.book.new")} title={t("repertoire.book.new")} aria-pressed={creating} onClick={() => setCreating(!creating)}>
              <Plus />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t("repertoire.book.manage")} title={t("repertoire.book.manage")} aria-expanded={managing} disabled={!book} onClick={() => setManaging(!managing)}>
              <Ellipsis />
            </Button>
          </>
        )}
        <BoardSelect value={board} onChange={(n) => update({ board: n })} />
      </Toolbar>
      {managing && book && <ManageBook key={`${book.id} ${book.revision}`} book={book} onDone={() => setManaging(false)} />}
      {error ? (
        <Message action={{ label: t("common.retry"), run: () => void loadBooks() }}>{t("common.failed", { reason: error.message })}</Message>
      ) : first || creating ? (
        <CreateBook first={first} onDone={() => (setCreating(false), fit())} />
      ) : !book ? (
        <Message>{t("common.loading")}</Message>
      ) : (
        <Content key={book.id} book={book} board={board} />
      )}
    </Panel>
  );
}

function Content({ book, board: id }: { book: Book; board: number }) {
  const { t } = useI18n();
  const { tree } = book;
  const board = useBoard(id);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ before: Tree; after: Tree; text: string } | null>(null);
  const places = useMemo(() => placesOf(tree), [tree]);
  const text = useMemo(() => paragraphs(tree), [tree]);
  const total = useMemo(() => countMoves(tree.children), [tree]);

  const line = useMemo(() => lineTo(board.tree, board.path), [board.tree, board.path]);
  const fromStart = board.tree.start === START_FEN;
  const { path, added } = useMemo(() => addLine(tree, line), [tree, line]);
  const known = places.get(positionKey(fenAt(board.tree, board.path))) ?? [];
  const inBook = fromStart && added === 0;
  const elsewhere = inBook ? undefined : known[0];
  const current = inBook ? path : elsewhere?.path;
  const key = current?.join(".") ?? null;

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const move = key ? box?.querySelector('[aria-current="true"]') : null;
    if (!box || !move) return;
    const [outer, inner] = [box.getBoundingClientRect(), move.getBoundingClientRect()];
    if (inner.top < outer.top + 24 || inner.bottom > outer.bottom - 24) box.scrollTop += inner.top - outer.top - outer.height / 3;
  }, [key, text]);

  const change = async (next: Tree, said: string, keep = false) => {
    setBusy(true);
    try {
      await changeBook(book, { tree: next }, keep);
      setUndo(said ? { before: tree, after: next, text: said } : null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const go = (moves: MoveNode[]) => openLine(moves, book, id);
  const next = movesFrom(tree, known);
  const news = line.slice(line.length - added);

  return (
    <>
      <section aria-label={t("repertoire.book.position")} aria-live="polite" className="grid shrink-0 gap-2 border-b border-border px-3 py-2.5">
        {!total ? (
          <p>
            <strong className="font-semibold">{t("repertoire.book.empty")}</strong> {!line.length && t("repertoire.book.emptyHint")}
          </p>
        ) : inBook || elsewhere ? (
          <p className="flex flex-wrap items-center gap-x-1.5">
            <Check aria-hidden="true" className="size-4 text-good" />
            <strong className="font-semibold">{t(line.length ? (inBook ? "repertoire.book.known" : "repertoire.book.transposed") : "repertoire.start")}</strong>
            {!next.length && <span className="text-muted-foreground">{t("repertoire.book.end")}</span>}
          </p>
        ) : (
          <p>
            <strong className="font-semibold">{t("repertoire.book.unknown")}</strong>
          </p>
        )}
        {elsewhere && (
          <p className="text-muted-foreground">
            <Line moves={lineTo(tree, elsewhere.path)} tail={12} />
          </p>
        )}
        {next.length > 0 && (
          <div role="group" aria-label={t("repertoire.book.next")} className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">{t("repertoire.book.next")}</span>
            {next.map((n) => (
              <Button key={n.uci} size="small" className="font-semibold" onClick={() => boards.play(id, n.uci)}>
                {moveLabel(plyOf(n), true)}
                <San san={n.san} />
              </Button>
            ))}
          </div>
        )}
        {added > 0 && fromStart && (
          <p className="text-muted-foreground">
            {t("repertoire.book.new.moves")} <Line moves={news} start={line.length - added} tail={12} strong />
          </p>
        )}
        {!fromStart && !elsewhere && <p className="text-muted-foreground">{t("repertoire.book.otherStart")}</p>}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {added > 0 && fromStart && (
            <Button variant={elsewhere ? "outline" : "default"} disabled={busy} onClick={() => void change(addLine(tree, line).tree, t("repertoire.book.added", { count: added }))}>
              <Plus aria-hidden="true" />
              {t(elsewhere ? "repertoire.book.addOrder" : "repertoire.book.add")}
            </Button>
          )}
          {elsewhere && (
            <Button onClick={() => go(lineTo(tree, elsewhere.path))}>
              <ArrowRight aria-hidden="true" />
              {t("repertoire.book.goThere")}
            </Button>
          )}
          {inBook && line.length > 0 && hasNews(tree, line) && (
            <Button variant="default" disabled={busy} onClick={() => void change(takeNotes(tree, line), t("repertoire.book.notesTaken"))}>
              {t("repertoire.book.takeNotes")}
            </Button>
          )}
          {inBook && line.length > 0 && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                const gone = countMoves(lineTo(tree, path).at(-1)?.children ?? []) + 1;
                void change(remove(tree, path).tree, t("repertoire.book.removed", { count: gone }));
              }}
            >
              <Trash2 aria-hidden="true" />
              {t("repertoire.book.removeHere")}
            </Button>
          )}
        </div>
      </section>
      {undo?.after === tree && (
        <div role="status" className="flex shrink-0 items-center gap-2 border-b border-border bg-muted px-3 py-1.5">
          <span className="min-w-0 flex-1">{undo.text}</span>
          <Button size="small" disabled={busy} onClick={() => void change(undo.before, "", true)}>
            {t("repertoire.undo")}
          </Button>
        </div>
      )}
      <div
        ref={scroller}
        role="group"
        aria-label={t("repertoire.book.moves")}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2.5 leading-[1.75]"
        onClick={(e) => {
          const move = (e.target as Element).closest("[data-move]")?.getAttribute("data-move");
          if (move) go(lineTo(tree, pathOf(move)));
        }}
      >
        {tree.comment && <p className="mb-1 text-muted-foreground">{tree.comment}</p>}
        {text.map((p) => (
          <Lines key={p.key} paragraph={p} current={key !== null && p.moves.some((m) => m.key === key) ? key : null} />
        ))}
      </div>
    </>
  );
}

/** Half moves before this one, from the counters of the position after it. */
function plyOf(node: MoveNode): number {
  const [, turn, , , , full] = node.fen.split(" ");
  return Number(full) * 2 - (turn === "b" ? 2 : 3);
}
