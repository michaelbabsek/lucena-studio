import { type ComponentProps, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Filter } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Checkbox, Input, Select } from "@/ui/field";
import { type Scope, changeFilter, parseDate, saveFilter, setScope, useOwnGames } from "./games-filters";

interface DraftProps extends Omit<ComponentProps<"input">, "value" | "onChange"> {
  value: string;
  onCommit: (value: string) => void;
  /** Returns null for text that is not usable yet. */
  parse?: (text: string) => string | null;
}

/** A text field that applies itself shortly after typing stops. */
export function DraftInput({ value, onCommit, parse = (t) => t.trim(), className, ...props }: DraftProps) {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const parsed = draft.trim() ? parse(draft) : "";
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setDraft(value);
  }, [value]);
  useEffect(() => {
    if (parsed === null || parsed === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = parsed;
      commit.current(parsed);
    }, 250);
    return () => clearTimeout(timer);
  }, [parsed]);
  return <Input className={cn("h-7 px-2", parsed === null && "border-destructive", className)} aria-invalid={parsed === null || undefined} value={draft} onChange={(e) => setDraft(e.target.value)} {...props} />;
}

const whole = (text: string) => (/^\d{1,4}$/.test(text.trim()) ? String(Number(text)) : null);
const amount = (text: string) => (text ? Number(text) : undefined);
const shown = (n: number | undefined) => (n === undefined ? "" : String(n));

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-19 shrink-0 text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

interface Props {
  scope: Scope;
  /** The scope with the position that is on the board right now. */
  fixed: Scope;
  position: number | undefined;
  onPosition: (board: number | undefined) => void;
}

export function FilterForm({ scope, fixed, position, onPosition }: Props) {
  const { t } = useI18n();
  const { filter } = scope;
  const own = useOwnGames().length > 0;
  const sided = own || !!filter.player;
  const boards = state.use((s) => s.boards);
  const numbers = Object.keys(boards).map(Number);
  const [name, setName] = useState("");
  const positionId = useId();
  const empty = !Object.keys(filter).some((k) => k !== "collection") && !position;
  const range = (label: string, low: [keyof Filter, string], high: [keyof Filter, string], number: boolean, placeholders: [string, string], extra?: ReactNode) => (
    <Row label={label}>
      {[low, high].map(([key, value], i) => (
        <DraftInput
          key={key}
          aria-label={t(i ? "games.to" : "games.from", { label })}
          placeholder={placeholders[i]}
          inputMode={number ? "numeric" : undefined}
          value={value}
          parse={number ? whole : parseDate}
          onCommit={(v) => changeFilter({ [key]: number ? amount(v) : v })}
        />
      ))}
      {extra}
    </Row>
  );
  const whose = (
    <Select aria-label={t("games.eloOf")} className="shrink-0" value={filter.eloOf ?? (own ? "opponent" : "")} onChange={(e) => changeFilter({ eloOf: (e.target.value || undefined) as Filter["eloOf"] })}>
      {!own && <option value="">{t("games.eloBoth")}</option>}
      {!own && <option value="any">{t("games.eloAny")}</option>}
      {sided && <option value="own">{t(own ? "games.eloMine" : "games.eloOwn")}</option>}
      {sided && <option value="opponent">{t("games.eloOpponent")}</option>}
    </Select>
  );
  const save = async () => {
    await saveFilter(name.trim(), fixed);
    setName("");
  };
  return (
    <section aria-label={t("games.filter")} className="min-h-0 overflow-y-auto border-b border-border bg-muted/60 px-2.5 py-2.5">
      <div className="grid gap-x-5 gap-y-2 @xl:grid-cols-2 @4xl:grid-cols-3">
        <Row label={t(own ? "games.opponent" : "games.player")}>
          <DraftInput aria-label={t(own ? "games.opponent" : "games.player")} placeholder={t("games.playerHint")} value={filter.player ?? ""} onCommit={(player) => changeFilter({ player })} />
          <Select aria-label={t(own ? "games.myColor" : "games.color")} className="shrink-0" disabled={!sided} value={filter.color ?? ""} onChange={(e) => changeFilter({ color: (e.target.value || undefined) as Filter["color"] })}>
            <option value="">{t("games.bothColors")}</option>
            <option value="white">{t(own ? "games.withWhite" : "common.white")}</option>
            <option value="black">{t(own ? "games.withBlack" : "common.black")}</option>
          </Select>
        </Row>
        <Row label={t("games.result")}>
          <Select aria-label={t("games.result")} className="w-full min-w-0" value={filter.result ?? ""} onChange={(e) => changeFilter({ result: e.target.value })}>
            <option value="">{t("games.anyResult")}</option>
            {sided && <option value="win">{t(own ? "games.won" : "games.playerWins")}</option>}
            {sided && <option value="loss">{t(own ? "games.lost" : "games.playerLoses")}</option>}
            <option value="1/2-1/2">{t("games.drawn")}</option>
            <option value="1-0">{t("games.whiteWins")}</option>
            <option value="0-1">{t("games.blackWins")}</option>
            <option value="*">{t("games.unfinished")}</option>
          </Select>
        </Row>
        {range(t("games.elo"), ["minElo", shown(filter.minElo)], ["maxElo", shown(filter.maxElo)], true, ["2400", "2800"], whose)}
        {range(t("games.date"), ["from", filter.from ?? ""], ["to", filter.to ?? ""], false, ["2020", "2026-03"])}
        <Row label={t("games.opening")}>
          <DraftInput aria-label={t("games.opening")} placeholder={t("games.ecoHint")} maxLength={3} value={filter.eco ?? ""} onCommit={(eco) => changeFilter({ eco })} />
        </Row>
        <Row label={t("games.event")}>
          <DraftInput aria-label={t("games.event")} placeholder={t("games.eventHint")} value={filter.event ?? ""} onCommit={(event) => changeFilter({ event })} />
        </Row>
        {range(t("games.moves"), ["minMoves", shown(filter.minMoves)], ["maxMoves", shown(filter.maxMoves)], true, ["1", "60"])}
        <div className="flex min-h-7 items-center gap-2">
          <Checkbox id={positionId} checked={!!position} onChange={(e) => onPosition(e.target.checked ? state.get().active : undefined)} />
          <label htmlFor={positionId} className="cursor-pointer">
            {t("games.samePosition")}
          </label>
          <Select aria-label={t("common.boardOf")} value={position ?? state.get().active} onChange={(e) => onPosition(Number(e.target.value))}>
            {numbers.map((n) => (
              <option key={n} value={n}>
                {t("common.board", { number: n })}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex min-h-7 cursor-pointer items-center gap-2">
          <Checkbox checked={!!filter.annotated} onChange={(e) => changeFilter({ annotated: e.target.checked || undefined })} />
          {t("games.onlyAnnotated")}
        </label>
      </div>
      <form
        className="mt-2.5 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !empty) void save();
        }}
      >
        <Input className="h-7 w-44 flex-1 px-2 @lg:max-w-60" aria-label={t("games.filterName")} placeholder={t("games.filterName")} maxLength={60} value={name} disabled={empty} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={empty || !name.trim()}>
          {t("games.saveFilter")}
        </Button>
        <Button
          variant="ghost"
          disabled={empty}
          onClick={() => {
            onPosition(undefined);
            setScope({ source: scope.source, filter: { collection: filter.collection } });
          }}
        >
          {t("games.clearFilter")}
        </Button>
      </form>
    </section>
  );
}
