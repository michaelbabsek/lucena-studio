import { Check, ClipboardPaste, Plus, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { cn } from "@/lib/cn";
import { formatScore, useEngine } from "@/lib/engine";
import { fenAt, isLegalFen } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { Input, Select } from "@/ui/field";
import { useBoardNumber } from "@/workspace/dock";
import { ENDGAMES, type Endgame, GROUPS } from "./play-endgames";
import { GoalTag } from "./play-match";
import { type Side, goalFrom, normal, scoreFor, turnOf } from "./play-rules";
import { type OwnEndgame, type Progress, matches, setOwn } from "./play-session";

export type Exercise = Omit<Endgame, "group"> & { name?: string };

export const exerciseName = (e: Exercise, t: (key: Key) => string) => e.name ?? t(`play.eg.${e.id}` as Key);

/** The overview: every position as a small board, with what has been solved. */
export function School({ number, onStart }: { number: number; onStart: (e: Exercise) => void }) {
  const { t } = useI18n();
  const progress = matches.use((s) => s.progress);
  const own = matches.use((s) => s.own);
  const [openOnly, setOpenOnly] = useState(false);
  const [adding, setAdding] = useState(false);
  const solved = ENDGAMES.filter((e) => progress[e.id]?.solved).length;
  const visible = (e: Exercise) => !openOnly || !progress[e.id]?.solved;
  const next = ENDGAMES.find((e) => !progress[e.id]?.solved);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-4">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-40 flex-1">
          <p className="font-semibold">{t("play.solvedOf", { solved, total: ENDGAMES.length })}</p>
          <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border">
            <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${(solved / ENDGAMES.length) * 100}%` }} />
          </div>
        </div>
        <div className="flex gap-2">
          <Button aria-pressed={openOnly} onClick={() => setOpenOnly(!openOnly)}>
            {t("play.openOnly")}
          </Button>
          {next && (
            <Button variant="default" onClick={() => onStart(next)}>
              {t(solved ? "play.continue" : "play.begin")}
            </Button>
          )}
        </div>
      </div>
      {GROUPS.map((group) => {
        const list = ENDGAMES.filter((e) => e.group === group && visible(e));
        return (
          list.length > 0 && (
            <section key={group} className="mb-5">
              <h3 className="heading mb-2">{t(`play.group.${group}`)}</h3>
              <Grid>
                {list.map((e) => (
                  <Tile key={e.id} exercise={e} progress={progress[e.id]} onStart={onStart} />
                ))}
              </Grid>
            </section>
          )
        );
      })}
      {openOnly && solved === ENDGAMES.length && <p className="mb-5 text-muted-foreground">{t("play.allSolved")}</p>}
      <section>
        <h3 className="heading mb-2">{t("play.group.own")}</h3>
        {own.length > 0 && (
          <Grid>
            {own.filter(visible).map((e) => (
              <Tile key={e.id} exercise={e} progress={progress[e.id]} onStart={onStart} onRemove={() => setOwn((list) => list.filter((o) => o.id !== e.id))} />
            ))}
          </Grid>
        )}
        {adding ? (
          <AddOwn number={number} className={cn(own.length > 0 && "mt-4")} onClose={() => setAdding(false)} />
        ) : (
          <>
            {own.length === 0 && <p className="mb-2 max-w-[60ch] text-muted-foreground">{t("play.ownHint")}</p>}
            <Button className={cn(own.length > 0 && "mt-3")} onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              {t("play.addOwn")}
            </Button>
          </>
        )}
      </section>
    </div>
  );
}

const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-2 gap-x-3 gap-y-4 @md:grid-cols-3 @xl:grid-cols-4 @3xl:grid-cols-5 @5xl:grid-cols-7">{children}</div>;

function Tile({ exercise, progress, onStart, onRemove }: { exercise: Exercise; progress?: Progress; onStart: (e: Exercise) => void; onRemove?: () => void }) {
  const { t } = useI18n();
  const name = exerciseName(exercise, t);
  const status = progress?.solved ? t(progress.clean ? "play.solvedClean" : "play.solvedHelp") : progress?.tries ? t("play.tried") : "";
  return (
    <div className="group relative min-w-0">
      <button type="button" className="grid w-full cursor-pointer gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card" onClick={() => onStart(exercise)}>
        <span className="relative block overflow-hidden rounded-md ring-1 ring-border transition-shadow group-hover:ring-2 group-hover:ring-primary">
          <MiniBoard fen={exercise.fen} flipped={exercise.side === "black"} />
          {progress?.solved && (
            <span className="absolute right-1 bottom-1 grid size-5 place-content-center rounded-full bg-primary text-primary-foreground">
              <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />
            </span>
          )}
        </span>
        <span className="block leading-[17px] font-semibold text-balance">{name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <GoalTag goal={exercise.goal} />
          <span className="text-muted-foreground">{status}</span>
        </span>
      </button>
      {onRemove && (
        <Button size="icon" className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={t("play.removeOwn", { name })} title={t("play.removeOwn", { name })} onClick={onRemove}>
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

const reveal = (form: HTMLFormElement | null) => form?.scrollIntoView({ block: "nearest" });

/** Stockfish decides what can be achieved, so nobody practises an impossible goal. */
function AddOwn({ number, className, onClose }: { number: number; className?: string; onClose: () => void }) {
  const { t } = useI18n();
  const board = useBoard(number);
  const label = useBoardNumber(number);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [chosen, setSide] = useState<Side | null>(null);
  const legal = isLegalFen(text);
  const fen = legal ? normal(text) : "";
  const side = chosen ?? (legal ? turnOf(fen) : "white");
  const { analysis, error } = useEngine("stockfish", legal, { fen, start: fen, moves: [], lines: 1, threads: 2, depth: 20 });
  const line = legal && analysis.fen === fen && (analysis.lines[0]?.depth ?? 0) >= 18 ? analysis.lines[0] : undefined;
  const goal = line && goalFrom(scoreFor(side, line));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (goal !== "win" && goal !== "draw") return;
    const added: OwnEndgame = { id: `own-${crypto.randomUUID().slice(0, 8)}`, name: name.trim() || t("play.ownName"), fen, side, goal };
    setOwn((list) => [...list, added]);
    onClose();
  };
  return (
    <form ref={reveal} className={cn("grid max-w-xl items-start gap-3 @md:grid-cols-[9rem_1fr]", className)} onSubmit={submit}>
      <MiniBoard fen={legal ? fen : "8/8/8/8/8/8/8/8 w - - 0 1"} flipped={side === "black"} className="max-w-36 rounded-md" />
      <div className="grid content-start gap-2">
        <Input autoFocus value={name} placeholder={t("play.ownName")} aria-label={t("play.name")} onChange={(e) => setName(e.target.value)} />
        <Input value={text} placeholder="FEN" aria-label="FEN" aria-invalid={!!text && !legal} spellCheck={false} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setText(fenAt(board.tree, board.path))}>
            <ClipboardPaste aria-hidden="true" />
            {t("play.fromBoard", { number: label })}
          </Button>
          <Select aria-label={t("play.color")} value={side} onChange={(e) => setSide(e.target.value as Side)}>
            <option value="white">{t("play.youAre", { side: t("common.white") })}</option>
            <option value="black">{t("play.youAre", { side: t("common.black") })}</option>
          </Select>
        </div>
        <p role="status" className="min-h-[18px] text-muted-foreground">
          {error
            ? t("common.failed", { reason: error })
            : !text
              ? t("play.ownEmpty")
              : !legal
                ? t("play.badFen")
                : !line
                  ? t("play.judging")
                  : `${formatScore(line)}  ${t(goal === "win" ? "play.judgedWin" : goal === "draw" ? "play.judgedDraw" : "play.judgedLost")}`}
        </p>
        <div className="flex gap-2">
          <Button type="submit" variant="default" disabled={goal !== "win" && goal !== "draw"}>
            {t("play.add")}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}
