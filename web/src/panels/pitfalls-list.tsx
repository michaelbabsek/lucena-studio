import { ChevronDown, Coins, Users } from "lucide-react";
import { type FocusEvent, Fragment, type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useLayoutEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { ScoreChip } from "@/ui/score";
import { type PitLine, isProvisional, keyOf, quietFrom, typicalMistake } from "./pitfalls-logic";
import { Figure, Mark, MoveText, QuietHeading, digits, pawns, share, signed } from "./pitfalls-parts";

const columns = "@2xl:grid-cols-[3.5rem_minmax(0,1fr)_7rem_3rem_4rem_3.5rem]";

/** Up and down go from card to card, and not through the game on the board. */
function moveFocus(e: KeyboardEvent<HTMLElement>) {
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-card]")];
  const at = cards.indexOf(e.target as HTMLElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: cards.length - 1 }[e.key];
  if (at < 0 || next === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  cards[next]?.focus();
}

interface Props {
  fen: string;
  lines: PitLine[];
  /** The line that was open just now. */
  focused: string | null;
  /** Cards that show all their numbers with names. */
  unfolded: ReadonlySet<string>;
  onUnfold: (key: string) => void;
  onOpen: (key: string) => void;
}

/**
 * One low card per line. Wide windows have a column for every number, narrow ones a second row, and very narrow
 * ones a third.
 */
export function LineList({ fen, lines, focused, unfolded, onUnfold, onOpen }: Props) {
  const { t } = useI18n();
  const quiet = quietFrom(lines);
  // Coming back from a line, the keyboard goes on where it was. Only once: news of the search must not take the focus.
  const last = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused !== null) last.current?.focus();
  }, [focused]);
  // If the search drops the card that has the focus, the one now in its place takes over.
  const list = useRef<HTMLOListElement>(null);
  const held = useRef<{ card: HTMLElement; at: number } | null>(null);
  useLayoutEffect(() => {
    if (!held.current) return;
    const cards = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])];
    if (held.current.card.isConnected) held.current.at = cards.indexOf(held.current.card);
    else cards[Math.min(held.current.at, cards.length - 1)]?.focus();
  }, [lines]);
  const onFocus = ({ target }: FocusEvent<HTMLElement>) => {
    const at = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].indexOf(target);
    held.current = at < 0 ? null : { card: target, at };
  };
  const onBlur = ({ target }: FocusEvent<HTMLElement>) => {
    if (target.isConnected) held.current = null;
  };
  return (
    <div className="min-h-36 flex-1 overflow-y-auto" onKeyDown={moveFocus} onFocus={onFocus} onBlur={onBlur}>
      <div aria-hidden="true" className={cn("sticky top-0 z-10 hidden gap-x-3 border-b border-border bg-card py-0.5 pr-10 pl-2.5 text-[11px] text-muted-foreground @2xl:grid", columns)}>
        <span className="text-right">{t("pitfalls.col.gain")}</span>
        <span>{t("pitfalls.col.line")}</span>
        <span>{t("pitfalls.col.wrong")}</span>
        <span className="text-right">{t("pitfalls.col.cost")}</span>
        <span className="text-right">{t("pitfalls.col.reach")}</span>
        <span className="text-right">{t("pitfalls.col.score")}</span>
      </div>
      <ol ref={list} aria-label={t("pitfalls.lines")}>
        {lines.map((line, i) => {
          const key = keyOf(line);
          return (
            <Fragment key={key}>
              {i === quiet && <QuietHeading>{t("pitfalls.quiet")}</QuietHeading>}
              <Card fen={fen} line={line} button={key === focused ? last : undefined} unfolded={unfolded.has(key)} onUnfold={() => onUnfold(key)} onOpen={() => onOpen(key)} />
            </Fragment>
          );
        })}
      </ol>
    </div>
  );
}

function Card({ fen, line, button, unfolded, onUnfold, onOpen }: { fen: string; line: PitLine; button?: Ref<HTMLButtonElement>; unfolded: boolean; onUnfold: () => void; onOpen: () => void }) {
  const { t, num } = useI18n();
  const id = useId();
  const wrong = typicalMistake(line);
  return (
    <li data-row className="border-b border-border">
      <div className="flex items-center pr-1.5 hover:bg-muted/60">
        <button
          type="button"
          data-card
          ref={button}
          onClick={onOpen}
          className={cn(
            "grid min-w-0 flex-1 cursor-pointer grid-cols-[3.5rem_auto_auto_auto_minmax(0,1fr)] items-center gap-x-3 px-2.5 py-1 text-left leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @md:grid-cols-[3.5rem_minmax(0,1fr)_auto_auto_auto]",
            columns,
          )}
        >
          <Gain line={line} className={cn("row-span-3 justify-end text-[15px] @md:row-span-2 @2xl:row-span-1", line.gain <= -0.05 ? "text-muted-foreground" : "font-semibold")} />
          <span className="col-span-4 overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,#000_calc(100%-20px),transparent)] @2xl:col-span-1">
            <MoveText fen={fen} ucis={line.moves.map((m) => m.uci)} />
          </span>
          <Figure className="col-span-4 @md:col-span-1" label={t("pitfalls.col.wrong")} hint={wrong ? t("pitfalls.wrongHint", { percent: num(Math.round(line.steps.at(-1)?.mistake ?? 0)) }) : t("pitfalls.onTheWay")}>
            {wrong ? (
              <>
                <San san={wrong.san} />
                <Mark reply={wrong} /> <span className="text-muted-foreground">{t("pitfalls.percent", { percent: share(wrong.percent, num) })}</span>
              </>
            ) : (
              "–"
            )}
          </Figure>
          <Facts line={line} narrow="@2xl:hidden" />
        </button>
        <Button size="icon" variant="ghost" className="size-6" aria-expanded={unfolded} aria-controls={unfolded ? id : undefined} aria-label={t("pitfalls.details")} title={t("pitfalls.details")} onClick={onUnfold}>
          <ChevronDown className={cn("transition-transform", unfolded && "rotate-180")} />
        </Button>
      </div>
      {unfolded && <Details id={id} line={line} />}
    </li>
  );
}

/** Every number of a line with its name. The first is the second less the third. */
function Details({ id, line }: { id: string; line: PitLine }) {
  const { t, num, language } = useI18n();
  const wrong = typicalMistake(line);
  const percent = (n: string) => t("pitfalls.percent", { percent: n });
  const rows: [label: string, value: ReactNode, hint: string][] = [
    [t("pitfalls.col.gain"), percent(signed(line.gain, language)), t("pitfalls.gainHint")],
    [t("pitfalls.detail.given"), percent(signed(line.gain + line.price, language)), t("pitfalls.detail.givenHint")],
    [t("pitfalls.detail.price"), percent(signed(-line.price, language)), t("pitfalls.detail.priceHint")],
    [t("pitfalls.col.cost"), t("pitfalls.pawns", { count: pawns(line.cost, language) }), t("pitfalls.costHint")],
    [t("pitfalls.col.reach"), percent(share(line.reach, num)), t("pitfalls.reachHint")],
    [t("pitfalls.detail.wrong"), percent(num(Math.round(line.steps.at(-1)?.mistake ?? 0))), t("pitfalls.detail.wrongHint")],
    [t("pitfalls.detail.typical"), wrong ? <><San san={wrong.san} /><Mark reply={wrong} /> {percent(share(wrong.percent, num))}</> : "–", t("pitfalls.detail.typicalHint")],
    [t("pitfalls.col.score"), <ScoreChip key="score" value={line} />, t("pitfalls.scoreHint", { depth: line.depth })],
    [t("pitfalls.detail.depth"), num(line.depth), t(isProvisional(line) ? "pitfalls.provisional" : "pitfalls.detail.depthHint")],
  ];
  return (
    <dl id={id} className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-6 gap-y-0.5 border-t border-border/60 bg-muted/40 px-2.5 py-1.5">
      {rows.map(([label, value, hint]) => (
        <div key={label} title={hint} className="flex justify-between gap-2 whitespace-nowrap">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What a line brings. "≈" says that only the quick look has seen it so far. */
export function Gain({ line, className }: { line: PitLine; className?: string }) {
  const { t, language } = useI18n();
  const provisional = isProvisional(line);
  const hints = [provisional && t("pitfalls.provisional"), line.gain <= -0.05 && t("pitfalls.notWorth"), t("pitfalls.gainHint")];
  return (
    <Figure label={t("pitfalls.col.gain")} hint={hints.filter(Boolean).join(". ")} className={className}>
      {provisional && (
        <>
          <span aria-hidden="true" className="font-normal text-muted-foreground">
            ≈
          </span>
          <span className="sr-only">{t("pitfalls.provisional")} </span>
        </>
      )}
      {signed(line.gain, language)}
    </Figure>
  );
}

/** Cost, reach and evaluation. `narrow` hides the icons where a heading says the same. */
export function Facts({ line, narrow }: { line: PitLine; narrow?: string }) {
  const { t, num, language } = useI18n();
  return (
    <>
      <Figure label={t("pitfalls.col.cost")} hint={t("pitfalls.costOf", { cost: pawns(line.cost, language), price: digits(line.price, language) })} icon={<Coins className={narrow} />} className="justify-end">
        {pawns(line.cost, language)}
      </Figure>
      <Figure label={t("pitfalls.col.reach")} hint={t("pitfalls.reachHint")} icon={<Users className={narrow} />} className="justify-end">
        {t("pitfalls.percent", { percent: share(line.reach, num) })}
      </Figure>
      <Figure label={t("pitfalls.col.score")} hint={t("pitfalls.scoreHint", { depth: line.depth })} className="min-w-11 justify-end">
        <ScoreChip value={line} />
      </Figure>
    </>
  );
}
