import { UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fail } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useRemote, useSources } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { saveMe, useMe } from "@/lib/me";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { Answers } from "./repertoire-answers";
import { type Answer, type Gap, type Move, type Query, type Reason, type Side, moveLabel, namesOf, repertoire, shortName, worthwhile } from "./repertoire-data";
import { Detail } from "./repertoire-detail";
import { Coverage, GapFilter, GapList, inVariant, variantId } from "./repertoire-gaps";
import { type Choice, Setup } from "./repertoire-setup";
import { Footer, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const DEPTHS = [6, 8, 10, 12, 15];

/** What was done last, with the way back. */
interface Done {
  text: string;
  move?: { ply: number; san: string };
  undo: () => Promise<unknown>;
}

export default function RepertoirePanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const options = params.options ?? {};
  const set = (change: Record<string, string | number | boolean>) => update({ options: { ...options, ...change } });
  const text = (key: string, fallback = "") => String(options[key] ?? fallback);

  const me = useMe();
  const sources = useSources();
  const color: Side = text("color") === "black" ? "black" : "white";
  const source = text("source", "mine");
  // The user's own games belong to the user. A window from before that was known has its own name.
  const player = (source === "mine" && me.join("; ")) || text("player");
  const collection = options.collection ? Number(options.collection) : undefined;
  const reference = sources.data?.find((s) => s.id === options.reference)?.id ?? sources.data?.[0]?.id;
  const depth = Number(options.depth ?? 10);
  const showAnswers = text("tab") === "answers";
  const name = source === "mine" ? undefined : shortName(player);

  const [choosing, setChoosing] = useState(false);
  const [reason, setReason] = useState<Reason | "">("");
  const [variant, setVariant] = useState("");
  const [current, setCurrent] = useState<{ fen: string; index: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const wide = useWide(frame);
  /** Narrow windows show either the list or one gap. */
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);

  const query: Query | null = player && reference ? { source, player, color, collection, reference, depth } : null;
  const revision = state.use((s) => s.revision);
  const report = useRemote(query && JSON.stringify([query, revision]), (signal) => repertoire.gaps(query as Query, signal));
  const answers = useRemote(color, (signal) => repertoire.answers(color, signal));

  const gaps = (report.data?.gaps ?? []).filter(worthwhile);
  const visible = gaps.filter((g) => (!reason || g.reason === reason) && inVariant(g, variant));
  // A closed gap leaves the list, then the next one takes its place.
  const selected = visible.find((g) => g.fen === current?.fen) ?? visible[Math.min(current?.index ?? 0, visible.length - 1)];
  const select = (gap: Gap) => setCurrent({ fen: gap.fen, index: visible.indexOf(gap) });

  const run = async (work: () => Promise<unknown>, next: Done | null) => {
    setBusy(true);
    try {
      await work();
      setDone(next);
      report.reload();
      answers.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const answer = (gap: Gap, move: Move | null) => {
    select(gap);
    void run(() => repertoire.save(gap.line, move), {
      text: t(move ? "repertoire.saved" : "repertoire.dismissed", { move: "\u0001" }),
      move: move ? { ply: gap.line.length, san: move.san } : undefined,
      // The position may already have had an answer.
      undo: () => (gap.answer ? repertoire.save(gap.line, gap.answer, gap.adopted) : repertoire.remove(gap.fen)),
    });
  };
  const remove = (a: Answer) =>
    void run(() => repertoire.remove(a.fen), a.answer ? { text: `${t("repertoire.remove")}: \u0001`, move: { ply: a.line.length, san: a.answer.san }, undo: () => repertoire.save(a.line, a.answer, a.adopted) } : null);
  const adopt = () =>
    query &&
    void run(() => repertoire.adopt(query), { text: t("repertoire.adopted", { count: report.data?.habits ?? 0 }), undo: () => repertoire.unadopt(color) });

  const switchTo = (change: Record<string, string>) => {
    setCurrent(null);
    setVariant("");
    setReason("");
    setOpen(false);
    setDone(null);
    set(change);
  };
  const choose = async (c: Choice) => {
    const { collection: _, player: __, ...rest } = options;
    const mine = c.source === "mine";
    try {
      if (mine) await saveMe(namesOf(c.player));
    } catch (e) {
      return fail(e);
    }
    setCurrent(null);
    setVariant("");
    setReason("");
    setDone(null);
    setOpen(false);
    setChoosing(false);
    update({ options: { ...rest, ...(mine ? {} : { player: c.player }), source: c.source, ...(c.collection === undefined ? {} : { collection: c.collection }) } });
  };

  const settingUp = choosing || !player;
  const max = gaps[0]?.importance ?? 1;

  const comparison = (
    <>
      <Select aria-label={t("repertoire.reference")} title={t("repertoire.reference")} value={reference} onChange={(e) => set({ reference: e.target.value })}>
        {sources.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </Select>
      <Select aria-label={t("repertoire.depth")} title={t("repertoire.depth")} value={depth} onChange={(e) => set({ depth: Number(e.target.value) })}>
        {DEPTHS.map((n) => (
          <option key={n} value={n}>
            {t("repertoire.moves", { count: n })}
          </option>
        ))}
      </Select>
    </>
  );

  const body = () => {
    if (showAnswers) {
      if (answers.error) return <Message action={{ label: t("common.retry"), run: answers.reload }}>{t("common.failed", { reason: answers.error.message })}</Message>;
      if (!answers.data) return <Message>{t("common.loading")}</Message>;
      return <Answers answers={answers.data} side={color} onRemove={remove} onUnadopt={() => void run(() => repertoire.unadopt(color), null)} onGaps={() => set({ tab: "gaps" })} />;
    }
    if (settingUp) {
      return (
        <Setup key={player} choice={{ source, collection, player }} onChoose={(c) => void choose(c)}>
          <div className="flex flex-wrap gap-2 @2xl:hidden">{comparison}</div>
        </Setup>
      );
    }
    const error = report.error ?? sources.error;
    if (error) return <Message action={{ label: t("common.retry"), run: report.error ? report.reload : sources.reload }}>{t("common.failed", { reason: error.message })}</Message>;
    if (!report.data) return <Message>{t("repertoire.working")}</Message>;
    if (!report.data.games) return <Message action={{ label: t("repertoire.choosePlayer"), run: () => setChoosing(true) }}>{t("repertoire.noGames", { name: player })}</Message>;
    return (
      <div className={cn("flex min-h-0 flex-1 transition-opacity duration-150", report.loading && "opacity-60")} aria-busy={report.loading}>
        <div className={cn("min-h-0 w-full overflow-y-auto border-border @3xl:w-[340px] @3xl:shrink-0 @3xl:border-r", open && !wide && "hidden")}>
          <Coverage report={report.data} depth={depth} name={name} variant={variant} onVariant={setVariant} />
          <GapFilter gaps={gaps.filter((g) => inVariant(g, variant))} value={reason} onChange={setReason} variant={report.data.variants.find((v) => variantId(v) === variant)} onClear={() => setVariant("")} />
          <GapList
            gaps={visible}
            max={max}
            selected={selected}
            onSelect={select}
            onOpen={(gap) => {
              select(gap);
              setOpen(true);
            }}
          />
          {!visible.length && <Message action={gaps.length ? { label: t("repertoire.showAll"), run: () => switchTo({}) } : undefined}>{t(gaps.length ? "repertoire.noneHere" : "repertoire.none")}</Message>}
        </div>
        {(wide || open) && (
          <div className="flex min-h-0 min-w-0 flex-1">
            {selected && reference ? (
              <Detail key={selected.fen} gap={selected} query={query as Query} name={name} busy={busy || report.loading} onAnswer={answer} onBack={wide ? undefined : () => setOpen(false)} />
            ) : (
              <Message action={!wide ? { label: t("repertoire.back"), run: () => setOpen(false) } : undefined}>{t(gaps.length ? "repertoire.noneHere" : "repertoire.none")}</Message>
            )}
          </div>
        )}
      </div>
    );
  };

  const habits = report.data?.habits ?? 0;
  const [before, after] = (done?.text ?? "").split("\u0001");
  return (
    <Panel>
      <Toolbar>
        <Segments label={t("repertoire.view")} value={showAnswers ? "answers" : "gaps"} options={["gaps", "answers"]} text={(v) => t(`repertoire.${v}`)} onChange={(tab) => set({ tab })} />
        <Segments label={t("repertoire.color")} value={color} options={["white", "black"]} text={(v) => t(`common.${v}`)} onChange={(v) => switchTo({ color: v })} />
        {!showAnswers && player && (
          <>
            <Button aria-expanded={settingUp} aria-label={t("repertoire.changePlayer", { name: player })} onClick={() => setChoosing(!choosing)} className="min-w-0 @max-md:size-7 @max-md:px-0 @md:max-w-[220px]">
              {source === "mine" ? <UserRound aria-hidden="true" /> : <Chip kind={source} />}
              <span className="hidden truncate @md:inline">{player}</span>
            </Button>
            <div className="ml-auto hidden items-center gap-2 @2xl:flex">
              {comparison}
            </div>
          </>
        )}
      </Toolbar>
      <div ref={frame} className="flex min-h-0 flex-1 flex-col">
        {body()}
      </div>
      {done ? (
        <Footer>
          <span role="status">
            {before}
            {done.move && (
              <strong className="text-foreground">
                {moveLabel(done.move.ply, true)}
                <San san={done.move.san} />
              </strong>
            )}
            {after}
          </span>
          <Button size="small" className="ml-auto" disabled={busy} onClick={() => void run(done.undo, null)}>
            {t("repertoire.undo")}
          </Button>
        </Footer>
      ) : (
        !showAnswers &&
        !settingUp &&
        habits > 0 && (
          <Footer className="flex-wrap">
            <span className="mr-auto">{t("repertoire.habits", { count: habits })}</span>
            <Button size="small" disabled={busy || report.loading} onClick={adopt}>
              {t("repertoire.adopt")}
            </Button>
          </Footer>
        )
      )}
    </Panel>
  );
}

function Segments<T extends string>({ label, value, options, text, onChange }: { label: string; value: T; options: T[]; text: (value: T) => string; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 overflow-hidden rounded-md border border-border">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={o === value}
          onClick={() => o !== value && onChange(o)}
          className="h-[26px] cursor-pointer px-2.5 font-medium text-muted-foreground outline-none not-first:border-l not-first:border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-selected aria-pressed:text-foreground"
        >
          {text(o)}
        </button>
      ))}
    </div>
  );
}

/** Whether list and detail fit side by side, the same width as the `@3xl` variants. */
function useWide(ref: React.RefObject<HTMLElement | null>) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => entry && entry.contentRect.width > 0 && setWide(entry.contentRect.width >= 768));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return wide;
}
