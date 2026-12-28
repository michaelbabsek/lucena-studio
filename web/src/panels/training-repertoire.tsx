import { ArrowRight, Check, ExternalLink, Eye, X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { fail, openLine } from "@/lib/actions";
import { type Drill, drillsOf, lineTo, pickDrill } from "@/lib/book";
import { type Book, fetchBook, loadBooks, selectBook, useBooks } from "@/lib/books";
import { useRemote } from "@/lib/data";
import { type MoveNode, play } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { type BoardShape, Chessboard } from "@/ui/chessboard";
import { Checkbox } from "@/ui/field";
import { San } from "@/ui/san";
import { openPanel } from "@/workspace/dock";
import { openBook } from "./book-open";
import { Line } from "./line";
import { PlayOn } from "./play-on";
import { onlyLine } from "./play-session";
import { Message } from "./shared";
import { chosenBooks, moveName, plainUci, toggleBook } from "./training-logic";

interface TrainingProps {
  /** See `chosenBooks`. */
  choice: unknown;
  onChoose: (choice: string) => void;
}

/** Asks for the next move in random positions of the chosen repertoires. */
export function RepertoireTraining({ choice, onChoose }: TrainingProps) {
  const { t } = useI18n();
  const { list, selected, error } = useBooks();
  const chosen = chosenBooks(list ?? [], choice, selected);
  const loaded = useRemote(chosen.length ? chosen.map((b) => `${b.id}:${b.revision}`).join() : null, () => Promise.all(chosen.map((b) => fetchBook(b.id))));
  if (error && !list) return <Message action={{ label: t("common.retry"), run: () => void loadBooks() }}>{t("common.failed", { reason: error.message })}</Message>;
  if (!list) return <Message>{t("common.loading")}</Message>;
  if (!list.length) return <Message action={{ label: t("training.book.create"), run: () => openPanel("book") }}>{t("training.book.none")}</Message>;
  const all = chosen.length === list.length;
  return (
    <>
      {list.length > 1 && (
        <div role="group" aria-label={t("training.book.select")} className="flex max-h-24 shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 overflow-y-auto border-b border-border px-2.5 py-1.5">
          <Tick checked={all} onChange={() => onChoose(all ? "" : "all")}>
            <span className="font-semibold">{t("training.book.all")}</span>
          </Tick>
          {list.map((b) => (
            <Tick key={b.id} checked={chosen.includes(b)} onChange={() => onChoose(toggleBook(list, chosen, b.id))}>
              <span className="truncate">{b.name}</span>
              <span className="text-muted-foreground">{t(b.side === "white" ? "common.white" : "common.black")}</span>
            </Tick>
          ))}
        </div>
      )}
      {!chosen.length ? (
        <Message>{t("training.book.choose")}</Message>
      ) : loaded.error ? (
        <Message action={{ label: t("common.retry"), run: () => void loadBooks().then(loaded.reload) }}>{t("common.failed", { reason: loaded.error.message })}</Message>
      ) : loaded.data ? (
        <Session books={loaded.data} />
      ) : (
        <Message>{t("common.loading")}</Message>
      )}
    </>
  );
}

function Tick({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label className="flex h-6 min-w-0 cursor-pointer items-center gap-1.5">
      <Checkbox className="shrink-0" checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

function Session({ books }: { books: Book[] }) {
  const { t } = useI18n();
  const drills = useMemo(() => books.flatMap((book) => drillsOf(book.tree, book.side).map((d) => ({ ...d, key: `${book.id} ${d.key}`, book }))), [books]);
  const [asked, setAsked] = useState<{ key: string; round: number }>();
  const [score, setScore] = useState({ asked: 0, right: 0 });
  const next = () => {
    const drill = pickDrill(drills, asked?.key);
    if (drill) setAsked((a) => ({ key: drill.key, round: (a?.round ?? 0) + 1 }));
  };
  const drill = drills.find((d) => d.key === asked?.key);
  // At the start, and when the position was removed from the repertoire or its repertoire is no longer chosen.
  if (!drill && drills.length) next();

  const [first] = books;
  if (!drills.length && first) {
    const why = books.length > 1 ? "training.book.nothing" : !first.tree.children.length ? "training.book.empty" : first.side === "white" ? "training.book.noMovesWhite" : "training.book.noMovesBlack";
    return <Message action={{ label: t("training.book.edit"), run: () => openBook(first.id) }}>{t(why)}</Message>;
  }
  if (!drill) return null;
  const { book } = drill;
  const count = (right: boolean) => setScore((s) => ({ asked: s.asked + 1, right: s.right + (right ? 1 : 0) }));
  return <Exercise key={`${asked?.round} ${book.side}`} drill={drill} book={book} named={books.length > 1} score={score} onDone={count} onNext={next} />;
}

interface Props {
  drill: Drill;
  book: Book;
  /** Says which repertoire asks. */
  named: boolean;
  score: { asked: number; right: number };
  /** `right` only for the first try without help. */
  onDone: (right: boolean) => void;
  onNext: () => void;
}

function Exercise({ drill, book, named, score, onDone, onNext }: Props) {
  const { tree, side } = book;
  const { t } = useI18n();
  const { selected } = useBooks();
  /** The last move that is not in the repertoire. */
  const [wrong, setWrong] = useState<string>();
  /** The answer that was played, or null if the move was shown. */
  const [answer, setAnswer] = useState<MoveNode | null>();
  const done = answer !== undefined;
  const main = answer ?? drill.answers[0];
  const line = lineTo(tree, drill.path);
  const others = drill.answers.filter((n) => n.uci !== main?.uci);

  const answerWith = (uci: string) => {
    const plain = plainUci(drill.fen, uci);
    const found = drill.answers.find((n) => n.uci === plain);
    if (!found) return setWrong(plain);
    setAnswer(found);
    onDone(wrong === undefined);
  };
  const show = () => {
    setAnswer(null);
    onDone(false);
  };

  // Boards follow the selected repertoire, so it has to be this one.
  const open = () => void (selected === book.id ? Promise.resolve() : selectBook(book.id)).then(() => openLine(main ? [...line, main] : line, book)).catch(fail);
  const shown = answer?.fen ?? drill.fen;
  /** The moves that led to the position on the board. */
  const lineHere = () => {
    const way = onlyLine(tree, drill.path);
    return answer ? (play(way.tree, way.path, answer.uci) ?? way) : way;
  };

  const shapes: BoardShape[] = answer === null ? drill.answers.map((n, i) => ({ from: n.uci.slice(0, 2), to: n.uci.slice(2, 4), brush: i ? "var(--muted-foreground)" : "var(--good)" })) : [];
  const mover = t(side === "white" ? "common.white" : "common.black");
  return (
    <div className="min-h-0 flex-1 overflow-auto [container-type:size]">
      <div className="grid min-h-full content-start justify-items-center gap-3 p-3 @2xl:grid-cols-[auto_minmax(0,1fr)] @2xl:justify-items-stretch @2xl:gap-5 @2xl:p-4">
        <div className="w-[max(180px,min(100cqw-24px,100cqh-210px))] @2xl:w-[min(100cqh-32px,62cqw)]">
          <Chessboard fen={shown} lastMove={answer?.uci ?? drill.last} flipped={side === "black"} color={side} interactive={!done} onMove={answerWith} shapes={shapes} />
        </div>
        <div className="flex w-full min-w-0 max-w-[520px] flex-col gap-3 @2xl:min-h-full">
          <p className="flex min-h-6 flex-wrap gap-x-3 text-muted-foreground">
            {named && <span className="font-semibold text-foreground">{book.name}</span>}
            {score.asked > 0 && <span>{t("training.book.score", score)}</span>}
          </p>
          <div aria-live="polite" className="grid gap-1.5">
            <h2 className="flex items-center gap-2 font-display text-xl leading-tight font-extrabold tracking-tight text-balance @2xl:text-2xl">
              {answer && <Check className="size-5 shrink-0 text-good" aria-hidden="true" />}
              {!done && wrong && <X className="size-5 shrink-0 text-destructive" aria-hidden="true" />}
              <span>
                {done && main ? (
                  <>
                    {t(answer ? "training.book.right" : "training.book.solution")} <MoveText fen={drill.fen} uci={main.uci} />
                  </>
                ) : wrong ? (
                  <>
                    <MoveText fen={drill.fen} uci={wrong} /> {t("training.book.wrong")}
                  </>
                ) : (
                  t("training.book.question", { side: mover })
                )}
              </span>
            </h2>
            {!done && <p className="text-balance text-muted-foreground">{t(wrong ? "training.book.again" : "training.book.play")}</p>}
            {done && others.length > 0 && (
              <p>
                {t("training.book.others")}{" "}
                {others.map((n, i) => (
                  <span key={n.uci}>
                    {i > 0 && ", "}
                    <MoveText fen={drill.fen} uci={n.uci} />
                  </span>
                ))}
              </p>
            )}
            {done && main?.comment && <p className="text-pretty">{main.comment}</p>}
          </div>
          {done && line.length > 0 && (
            <div>
              <h3 className="heading mb-1">{t("training.book.line")}</h3>
              <p className="leading-6">
                <Line moves={line} />
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {done ? (
              <>
                <Button key="next" variant="default" autoFocus onClick={onNext}>
                  {t("training.next")}
                  <ArrowRight />
                </Button>
                <Button onClick={open}>
                  <ExternalLink />
                  {t("training.book.open")}
                </Button>
              </>
            ) : (
              <Button key="show" onClick={show}>
                <Eye />
                {t("training.book.show")}
              </Button>
            )}
            <PlayOn className="border-border text-card-foreground" fen={shown} line={lineHere} side={side} />
          </div>
        </div>
      </div>
    </div>
  );
}

function MoveText({ fen, uci }: { fen: string; uci: string }) {
  const { label, san } = moveName(fen, uci);
  return (
    <b className="font-semibold whitespace-nowrap">
      {label}
      <San san={san} />
    </b>
  );
}
