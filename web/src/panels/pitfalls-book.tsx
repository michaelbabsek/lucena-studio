import { BookPlus, Check, Play, Square } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fail, openLine } from "@/lib/actions";
import { addLine } from "@/lib/book";
import { type Book, books, changeBook, loadBooks, selectBook, useBooks } from "@/lib/books";
import { useI18n } from "@/lib/i18n";
import { boards, notify, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { type Decision, type Idea, decisionsOf, missing, nodesOf, positionsIn, useBookSearch } from "./pitfalls-book-logic";
import { PitfallsControls, useSettings } from "./pitfalls-controls";
import { Detail, type Find, FindList, Progress, findsOf } from "./pitfalls-finds";
import { sameSettings } from "./pitfalls-logic";
import { Message, Panel } from "./shared";
import type { PanelProps } from "./types";

/** Looks through a whole repertoire for moves that cost next to nothing and lead opponents astray more often. */
export default function PitfallsBook(props: PanelProps) {
  const { params, update } = props;
  const { t, num } = useI18n();
  const number = params.board ?? 1;
  const { list, book, selected, error: unread } = useBooks();
  const { settings, model, loading, error: broken, reload } = useSettings(params);
  const { search, running, error, run, stop } = useBookSearch();
  const [open, setOpen] = useState<Find | null>(null);

  const decisions = useMemo(() => (book ? decisionsOf(book.tree, book.side) : []), [book]);
  // The finds of another repertoire mean nothing here.
  const mine = search && book && search.book.id === book.id && search.book.side === book.side ? search : null;
  useEffect(() => {
    if (running && !mine && book) stop();
  }, [running, mine, book, stop]);
  useEffect(() => setOpen(null), [selected]);

  const finds = findsOf(mine);
  // What is being read stays, even if the search has dropped it.
  const shown = open && (finds.find((f) => f.key === open.key) ?? open);

  const start = () => {
    if (!book) return;
    setOpen(null);
    run({ book: { id: book.id, side: book.side }, settings, decisions });
  };
  const go = (decision: Decision, ucis: string[]) => {
    if (!book) return;
    openLine(decision.line, book, number);
    // Unsaved moves may have kept their board. Then this is another one, and the window goes along: otherwise the next
    // move would open yet another.
    const { active } = state.get();
    if (active !== number) update({ board: active });
    if (ucis.length) boards.play(active, ...ucis);
  };

  let content;
  if (unread) content = <Message action={{ label: t("common.retry"), run: () => void loadBooks() }}>{t("common.failed", { reason: unread.message })}</Message>;
  else if (broken) content = <Message action={{ label: t("common.retry"), run: reload }}>{t("common.failed", { reason: broken })}</Message>;
  else if (list?.length === 0) content = <Message>{t("pitfallsBook.none")}</Message>;
  else if (loading || !book) content = <Message>{t("common.loading")}</Message>;
  else if (!model) content = <Message>{t("pitfalls.missing")}</Message>;
  else if (shown) content = <Detail key={shown.key} find={shown} action={<Add book={book} decision={shown.decision} idea={shown.idea} />} board={number} onGo={go} onBack={() => setOpen(null)} />;
  else if (error && mine && !finds.length) content = <Message action={{ label: t("common.retry"), run: start }}>{t("common.failed", { reason: error })}</Message>;
  else if (!decisions.length) content = <Message>{t("pitfallsBook.empty", { side: t(`common.${book.side}`) })}</Message>;
  else if (!mine) content = <Message action={{ label: t("pitfallsBook.search", { count: num(positionsIn(decisions)) }), run: start }}>{t("pitfallsBook.intro")}</Message>;
  else if (!finds.length) content = <Message>{t(mine.done ? "pitfallsBook.nothing" : "pitfallsBook.starting")}</Message>;
  else
    content = (
      <FindList
        className="min-h-36 flex-1 overflow-y-auto"
        finds={finds}
        action={(find) => <Add book={book} decision={find.decision} idea={find.idea} small />}
        onOpen={(find) => {
          setOpen(find);
          go(find.decision, []);
        }}
      />
    );

  return (
    // In a low window all of it scrolls, so that the finds keep a useful height.
    <Panel className="overflow-y-auto">
      <PitfallsControls {...props}>
        <Button variant={running ? "outline" : "default"} disabled={!running && (!model || !decisions.length)} onClick={running ? stop : start}>
          {running ? <Square className="size-2.5! fill-current" /> : <Play className="fill-current" />}
          {t(running ? "pitfalls.stop" : "pitfalls.search")}
        </Button>
        {!!list?.length && (
          <Select className="min-w-0 max-w-48 truncate" aria-label={t("pitfallsBook.book")} title={t("pitfallsBook.book")} value={selected ?? ""} onChange={(e) => void selectBook(Number(e.target.value)).catch(fail)}>
            {list.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({t(`common.${b.side}`)})
              </option>
            ))}
          </Select>
        )}
      </PitfallsControls>
      {mine && <Progress search={mine} running={running} error={finds.length ? error : null} changed={!sameSettings(mine.settings, settings)} />}
      {content}
    </Panel>
  );
}

/** Puts the alternative and how it goes on into the repertoire. What is there stays. */
function Add({ book, decision, idea, small }: { book: Book; decision: Decision; idea: Idea; small?: boolean }) {
  const { t, num } = useI18n();
  const [busy, setBusy] = useState(false);
  const known = useMemo(() => missing(book.tree, decision, idea) === 0, [book.tree, decision, idea]);
  const add = async () => {
    // Another line may have been added since this was drawn.
    const now = books.get().book;
    if (now?.id !== book.id) return;
    setBusy(true);
    try {
      const { tree, added } = addLine(now.tree, nodesOf(decision, idea.moves.map((m) => m.uci)));
      if (added) await changeBook(now, { tree });
      notify(t("pitfallsBook.addedNote", { count: num(added) }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const label = t(known ? "pitfallsBook.added" : "pitfallsBook.add");
  return (
    <Button size={small ? "icon" : undefined} variant={small ? "ghost" : "default"} disabled={known || busy} aria-label={label} title={label} onClick={() => void add()}>
      {known ? <Check aria-hidden="true" /> : <BookPlus aria-hidden="true" />}
      {!small && label}
    </Button>
  );
}
