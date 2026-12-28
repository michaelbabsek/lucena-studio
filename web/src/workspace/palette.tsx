import { Dialog as Base } from "@base-ui/react/dialog";
import { ArrowLeft, BookOpen, ChessKnight, ClipboardPaste, CloudDownload, Pin, Search, UserRound, UserRoundSearch } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { openGame, openPgn, openPosition } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useEngines, useSources } from "@/lib/data";
import { countPlies, parseGame } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { validName } from "@/lib/online";
import { encode, loadPeople, people } from "@/lib/people";
import { state } from "@/lib/state";
import { usePeople } from "@/panels/player-api";
import { PlayerOnline } from "@/panels/player-online";
import { openPlayer } from "@/panels/player-open";
import { useGames, useSourceName } from "@/panels/players-parts";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { type Command, commands, wantsNewBoard } from "./commands";
import { boardNumber } from "./dock";
import { type PersonHit, looksLikeName, looksLikePgn, meansOpening, mergePeople, readFen, surelyMeant, useFound, useHits } from "./palette-data";
import { type Match, englishOpening, highlight, match, rank } from "./search";
import { type Recent, remember, session } from "./session";
import { overlay, showOverlay } from "./shortcuts";

export const togglePalette = (open = overlay.get().open !== "palette") => showOverlay(open ? "palette" : null);

interface Entry {
  id: string;
  label: string;
  marks?: Match["marks"];
  icon: ReactNode;
  detail?: string;
  hint?: string;
  /** Shown again as "recently used". */
  recent?: Recent;
  /** Opens a game or position, so that a new board is possible. */
  onBoard?: boolean;
  /** Enter waits until all answers are there: another one may still bring a better entry. */
  found?: boolean;
  /** Leads to a second step; the palette stays open. */
  stays?: boolean;
  run: (newBoard: boolean) => void;
}
interface Section {
  title: Key;
  entries: Entry[];
}

const fromCommand = (c: Command, marks?: Match["marks"]): Entry => ({
  id: c.id,
  label: c.label,
  marks,
  icon: c.chip ? <Chip kind={c.chip} /> : c.icon ? <c.icon /> : null,
  hint: c.hint,
  recent: { command: c.id },
  run: c.run,
});

const RESULTS: Record<string, string> = { "1/2-1/2": "½–½", "1-0": "1–0", "0-1": "0–1" };

/** Entries for people, the same in the search for everything and in the one for players. */
function usePeopleEntries(query: string, limit: number) {
  const { t } = useI18n();
  const sourceName = useSourceName();
  const total = useGames();
  const list = people.use((s) => s.list);
  const { found, searching, error } = useFound(query, limit);
  useEffect(() => void loadPeople().catch(() => undefined), []);
  const entry = (hit: PersonHit): Entry => {
    return {
      id: `player:${encode(hit.who)}`,
      label: hit.label,
      marks: query.trim() ? match(query.trim(), hit.label)?.marks : undefined,
      detail: [hit.elo && t("playerLookup.elo", { elo: String(hit.elo) }), hit.games && total(hit.games), ...new Set(hit.who.map(sourceName))].filter(Boolean).join(" · "),
      icon: hit.pinned ? <Pin /> : <UserRound />,
      found: hit.found,
      run: () => openPlayer(hit.who),
    };
  };
  const known = list.map((p): PersonHit => ({ who: p.who, label: p.label ?? p.who[0]?.name ?? "", pinned: p.pinned }));
  const hits = query.trim() ? mergePeople(query, list, found).slice(0, limit) : [];
  return { entry, hits, known, searching, error };
}

interface Found {
  sections: Section[];
  /** Anything is still on its way. */
  searching: boolean;
  /** The best entry can still change. */
  open: boolean;
  /** Why the list is empty or not complete. */
  note?: string;
  partly?: boolean;
}

/** The search for players: before the first letter the ones that are likely meant. */
function usePlayerSections(query: string, showOnline: (name: string) => void): Found {
  const { t } = useI18n();
  const { entry, hits, known, searching, error } = usePeopleEntries(query, 20);
  const typed = !!query.trim();
  const frequent = usePeople(typed || known.length ? null : "", 8).data;
  const online: Entry = { id: "online", label: t("playerLookup.online"), icon: <CloudDownload />, stays: true, run: () => showOnline(query.trim()) };
  const more: Section = { title: "playerLookup.more", entries: [online] };
  const sections: Section[] = typed
    ? [{ title: "playerLookup.found", entries: hits.map(entry) }, more]
    : [
        { title: "playerLookup.pinned", entries: known.filter((p) => p.pinned).map(entry) },
        { title: "playerLookup.recent", entries: known.filter((p) => !p.pinned).map(entry) },
        { title: "playerLookup.frequent", entries: (frequent ?? []).map((f) => entry({ who: [f.who], label: f.who.name, games: f.games, elo: f.elo })) },
        more,
      ];
  const note = !typed || hits.length || searching ? undefined : error !== null ? t("playerLookup.failed", { reason: error }) : t("playerLookup.nothing", { query: query.trim() });
  return { sections: sections.filter((s) => s.entries.length), searching, open: searching, note };
}

/** The search for everything. */
function useSections(query: string): Found {
  const { t, date, language } = useI18n();
  const engines = useEngines().data;
  const sources = useSources().data;
  const recent = session.use((s) => s.recent);
  const layouts = session.use((s) => s.layouts);
  const { hits, searching } = useHits(query, sources);
  const persons = usePeopleEntries(query.trim().length < 2 ? "" : query, 6);
  const nameLike = (found: { label: string }[]) => looksLikeName(query.trim(), found.map((c) => c.label));
  const all = useMemo(() => commands(engines ?? []), [engines, layouts, language]);

  const build = (): Section[] => {
    const game = (source: string, id: number, label: string, detail: string, marks?: Match["marks"]): Entry => ({
      id: `game:${source}/${id}`,
      label,
      detail,
      marks,
      icon: source === "mine" ? <ChessKnight /> : <Chip kind={source} />,
      recent: { source, game: id, label, detail },
      onBoard: true,
      run: (newBoard) => void openGame(source, id, { newBoard }),
    });
    const text = query.trim();
    if (!text) {
      const used = recent.flatMap((r) => {
        if ("game" in r) return [game(r.source, r.game, r.label, r.detail)];
        const known = all.find((c) => c.id === r.command);
        return known ? [fromCommand(known)] : [];
      });
      const rest = (group: Command["group"], ids?: string[]) => all.filter((c) => c.group === group && !c.chip && (!ids || ids.includes(c.id)) && !used.some((u) => u.id === c.id)).map((c) => fromCommand(c));
      return [
        { title: "palette.recent", entries: used },
        { title: "palette.players", entries: persons.known.slice(0, 4).map(persons.entry) },
        { title: "palette.actions", entries: rest("actions", ["players", "newGame", "setup", "import", "account"]) },
        { title: "palette.layouts", entries: rest("layouts") },
        { title: "palette.windows", entries: rest("windows") },
      ];
    }
    const fen = readFen(text);
    const pasted: Entry[] = fen
      ? [{ id: "fen", label: t("palette.openFen"), detail: fen, icon: <ClipboardPaste />, onBoard: true, run: (newBoard) => openPosition(fen, { newBoard }) }]
      : looksLikePgn(text)
        ? [{ id: "pgn", label: t("palette.openPgn"), detail: text, icon: <ClipboardPaste />, onBoard: true, run: (newBoard) => openPgn(text, { newBoard }) }]
        : [];
    const found = rank(text, all, 7);
    const openings = hits.openings.map((o): Entry => ({
      id: `opening:${o.eco}/${o.name}`,
      label: o.name,
      marks: match(englishOpening(text), o.name)?.marks,
      detail: o.moves,
      hint: o.eco,
      icon: <BookOpen />,
      onBoard: true,
      found: true,
      run: (newBoard) => openPgn(o.moves, { newBoard, ply: countPlies(parseGame(o.moves)) }),
    }));
    const games = hits.games.map((g) => {
      const label = `${g.white} – ${g.black}`;
      const detail = [RESULTS[g.result] ?? g.result, g.event, date(g.date)].filter(Boolean).join(" · ");
      return { ...game(g.source, g.id, label, detail, match(text, label)?.marks), found: true };
    });
    const orders: Section = { title: "palette.commands", entries: pasted.length ? [] : found.map(({ marks, ...c }) => ({ ...fromCommand(c, marks), found: nameLike(found) })) };
    const who: Section = { title: "palette.players", entries: persons.hits.map(persons.entry) };
    const lines: Section = { title: "palette.openings", entries: openings };
    const named = meansOpening(text, hits.openings, persons.hits);
    const people = named ? [lines, who] : [who, lines];
    return [
      { title: "palette.paste", entries: pasted },
      ...(nameLike(found) ? [...people, orders] : [orders, ...people]),
      { title: "palette.games", entries: games },
    ];
  };
  return {
    sections: build().filter((s) => s.entries.length),
    searching: searching || persons.searching,
    // Openings decide as well, unless it is clear which player is meant.
    open: persons.searching || (searching && !surelyMeant(query, persons.hits)),
    note: searching || persons.searching ? undefined : t("palette.nothing", { query: query.trim() }),
    partly: hits.failed > 0 || persons.error !== null,
  };
}

const OTHER = /Mac/.test(navigator.userAgent) ? "⌘↵" : "Ctrl+↵";
const Cap = ({ children }: { children: ReactNode }) => <kbd className="rounded border border-border bg-muted px-1 font-sans text-[11px] leading-4 text-foreground">{children}</kbd>;

interface FinderProps {
  initial: string;
  onClose: () => void;
}
const EverythingFinder = (p: FinderProps) => {
  const [query, setQuery] = useState(p.initial);
  return <Finder {...p} query={query} setQuery={setQuery} result={useSections(query)} />;
};
const PlayerFinder = ({ onOnline, ...p }: FinderProps & { onOnline: (name: string) => void }) => {
  const [query, setQuery] = useState(p.initial);
  return <Finder {...p} players query={query} setQuery={setQuery} result={usePlayerSections(query, onOnline)} />;
};

function Finder({ onClose, players, query, setQuery, result }: { onClose: () => void; players?: boolean; query: string; setQuery: (query: string) => void; result: Found }) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<string | null>(null);
  /** Enter was pressed before the answer was there. */
  const [waiting, setWaiting] = useState<{ newBoard: boolean } | null>(null);
  const { sections, searching, open, note, partly } = result;
  const list = useRef<HTMLDivElement>(null);
  const prefix = useId();
  const entries = sections.flatMap((s) => s.entries);
  // The choice survives new results; when it is gone, the best entry takes over.
  const at = Math.max(0, entries.findIndex((e) => e.id === chosen));
  const current = entries[at];
  const optionId = (e: Entry) => `${prefix}${e.id}`;

  useEffect(() => {
    if (!current) return;
    const option = document.getElementById(optionId(current));
    // The first entry also brings its heading into view.
    if (at === 0) list.current?.scrollTo({ top: 0 });
    else option?.scrollIntoView({ block: "nearest" });
  }, [current?.id]);

  const run = (entry: Entry | undefined, newBoard = false) => {
    if (!entry) return;
    if (entry.recent) remember(entry.recent);
    if (!entry.stays) onClose();
    entry.run(newBoard || (!!entry.onBoard && wantsNewBoard()));
  };
  // A name and Enter in one go: the answer to the whole name decides, not the one to its first letters.
  const enter = (newBoard: boolean) => {
    if (chosen === null && ((open && (!current || current.found || current.stays)) || (searching && !current))) setWaiting({ newBoard });
    else run(current, newBoard);
  };
  useEffect(() => {
    if (!waiting || open || (searching && !current)) return;
    setWaiting(null);
    // Without a hit the message stays readable, instead of the next step opening by itself.
    if (current && !current.stays) run(current, waiting.newBoard);
  }, [waiting, open, searching, current]);
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(at + 8, entries.length - 1), PageUp: Math.max(at - 8, 0) }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      setChosen(entries[(to + entries.length) % entries.length]?.id ?? null);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      enter(e.metaKey || e.ctrlKey);
    }
  };
  const board = boardNumber(state.get().active);
  return (
    <>
      <div className="flex items-center gap-3 border-b border-border px-4">
        {players ? <UserRoundSearch className="size-4 shrink-0 text-muted-foreground" /> : <Search className="size-4 shrink-0 text-muted-foreground" />}
        <input
          autoFocus
          role="combobox"
          aria-expanded={entries.length > 0}
          aria-controls={`${prefix}list`}
          aria-activedescendant={current && optionId(current)}
          aria-autocomplete="list"
          aria-label={t(players ? "playerLookup.title" : "palette.title")}
          placeholder={t(players ? "playerLookup.placeholder" : "palette.placeholder")}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setChosen(null);
            setWaiting(null);
          }}
          onKeyDown={onKeyDown}
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
        {searching && <span className="animate-in text-muted-foreground delay-300 fade-in fill-mode-both">{t("palette.searching")}</span>}
      </div>
      <div ref={list} id={`${prefix}list`} role="listbox" aria-label={t("palette.results")} className="min-h-0 flex-1 scroll-py-2 overflow-y-auto p-1.5">
        {note && (players || !entries.length) && <p className="mx-auto max-w-[46ch] px-4 py-10 text-center text-balance text-muted-foreground">{note}</p>}
        {sections.map((section) => (
          <div key={section.title} role="group" aria-labelledby={`${prefix}${section.title}`} className="not-first:mt-1.5">
            <div id={`${prefix}${section.title}`} className="heading px-2.5 pt-1.5 pb-1">
              {t(section.title)}
            </div>
            {section.entries.map((e) => (
              <div
                key={e.id}
                id={optionId(e)}
                role="option"
                aria-selected={e === current}
                onPointerMove={() => e !== current && setChosen(e.id)}
                onClick={(event) => run(e, event.metaKey || event.ctrlKey)}
                className={cn("flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2.5", e === current && "bg-selected")}
              >
                <span aria-hidden="true" className="grid w-5 shrink-0 place-items-center text-muted-foreground [&_svg]:size-3.5">
                  {e.icon}
                </span>
                <span className="max-w-[70%] shrink-0 truncate">{e.marks ? highlight(e.label, e.marks).map((p, i) => (p.hit ? <b key={i}>{p.text}</b> : p.text)) : e.label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{e.detail}</span>
                {e.hint && <span className="shrink-0 text-muted-foreground">{e.hint}</span>}
              </div>
            ))}
          </div>
        ))}
        {!entries.length && searching && <p className="px-4 py-10 text-center text-muted-foreground">{t("palette.searching")}</p>}
      </div>
      <p role="status" className="sr-only">
        {query && !searching ? t("palette.count", { count: entries.length }) : ""}
      </p>
      <footer className="flex h-9 shrink-0 items-center gap-4 border-t border-border px-4 text-muted-foreground max-sm:hidden">
        <span className="flex items-center gap-1.5">
          <Cap>↑</Cap>
          <Cap>↓</Cap> {t("palette.choose")}
        </span>
        <span className="flex items-center gap-1.5">
          <Cap>↵</Cap> {current?.onBoard && !wantsNewBoard() ? t("palette.onBoard", { number: board }) : t(current?.onBoard ? "palette.onNewBoard" : "palette.open")}
        </span>
        {current?.onBoard && !wantsNewBoard() && (
          <span className="flex items-center gap-1.5">
            <Cap>{OTHER}</Cap> {t("palette.onNewBoard")}
          </span>
        )}
        <span className="ml-auto">{partly ? t("palette.partly") : ""}</span>
      </footer>
    </>
  );
}

/** Second step of the search for players: games of somebody who is in no database yet. */
function Online({ name, onBack, onClose }: { name: string; onBack: () => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button variant="ghost" size="icon" aria-label={t("playerLookup.back")} title={t("playerLookup.back")} onClick={onBack}>
          <ArrowLeft />
        </Button>
        <h2 className="font-semibold">{t("playerLookup.online").replace(/…$/, "")}</h2>
      </header>
      <div className="@container min-h-0 flex-1 overflow-y-auto p-4">
        <PlayerOnline
          name={validName(name) ? name : ""}
          onDone={(who) => {
            onClose();
            openPlayer(who);
          }}
        />
      </div>
    </>
  );
}

function Players(p: FinderProps) {
  /** The form for online games is open, with the name that was typed. */
  const [online, setOnline] = useState<string>();
  return online === undefined ? <PlayerFinder {...p} onOnline={setOnline} /> : <Online name={online} onBack={() => setOnline(undefined)} onClose={p.onClose} />;
}

/** Finds commands, windows, openings, players and games from one field, or only players. */
export function Palette() {
  const { t } = useI18n();
  const { open: shown, players, query } = overlay.use((s) => s);
  const open = shown === "palette";
  const close = () => showOverlay(null);
  return (
    <Base.Root open={open} onOpenChange={(o) => !o && close()}>
      <Base.Portal>
        <Base.Backdrop className="fixed inset-0 z-[1000] bg-black/45 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Base.Popup
          aria-label={t(players ? "playerLookup.title" : "palette.title")}
          className="fixed top-[12vh] left-1/2 z-[1001] flex max-h-[min(70vh,600px)] w-[min(94vw,660px)] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-2xl outline-none transition-[opacity,translate] duration-150 data-ending-style:-translate-y-1 data-ending-style:opacity-0 data-starting-style:-translate-y-1 data-starting-style:opacity-0"
        >
          {players ? <Players key={`players ${query}`} initial={query} onClose={close} /> : <EverythingFinder key="all" initial="" onClose={close} />}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}
