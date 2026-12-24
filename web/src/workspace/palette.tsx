import { Dialog as Base } from "@base-ui/react/dialog";
import { BookOpen, ChessKnight, ClipboardPaste, Search, UserRound } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { openGame, openPgn, openPosition } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useEngines, useSources } from "@/lib/data";
import { countPlies, parseGame } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Chip } from "@/ui/chip";
import { type Command, commands, wantsNewBoard } from "./commands";
import { openPanel } from "./dock";
import { looksLikePgn, readFen, useHits } from "./palette-data";
import { type Match, englishOpening, fold, highlight, match, rank } from "./search";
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

function useSections(query: string): { sections: Section[]; searching: boolean; failed: number } {
  const { t, date, language } = useI18n();
  const engines = useEngines().data;
  const sources = useSources().data;
  const recent = session.use((s) => s.recent);
  const layouts = session.use((s) => s.layouts);
  const { hits, searching } = useHits(query, sources);
  const all = useMemo(() => commands(engines ?? []), [engines, layouts, language]);
  const sourceName = (id: string) => (id === "mine" ? t("palette.mine") : (sources?.find((s) => s.id === id)?.name ?? id));

  const sections = useMemo(() => {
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
        { title: "palette.actions", entries: rest("actions", ["newGame", "setup", "import", "account"]) },
        { title: "palette.layouts", entries: rest("layouts") },
        { title: "palette.windows", entries: rest("windows") },
      ] satisfies Section[];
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
      run: (newBoard) => openPgn(o.moves, { newBoard, ply: countPlies(parseGame(o.moves)) }),
    }));
    const players = hits.players.map((p): Entry => ({
      id: `player:${p.source}/${p.name}`,
      label: p.name,
      marks: match(text, p.name)?.marks,
      detail: p.rating ? `${sourceName(p.source)} · ${p.rating}` : sourceName(p.source),
      icon: <UserRound />,
      run: () => openPanel("players", { source: p.source, options: { player: p.name } }),
    }));
    const games = hits.games.map((g) => {
      const label = `${g.white} – ${g.black}`;
      const detail = [RESULTS[g.result] ?? g.result, g.event, date(g.date)].filter(Boolean).join(" · ");
      return game(g.source, g.id, label, detail, match(text, label)?.marks);
    });
    // "Carlsen" means the player rather than an opening named after him, "Najdorf" the opening.
    const name = fold(text);
    const named = hits.openings.some((o) => fold(o.name).includes(`: ${name}`) || fold(o.name).startsWith(name));
    const people: Section = { title: "palette.players", entries: players };
    const lines: Section = { title: "palette.openings", entries: openings };
    return [
      { title: "palette.paste", entries: pasted },
      { title: "palette.commands", entries: pasted.length ? [] : found.map(({ marks, ...c }) => fromCommand(c, marks)) },
      ...(named ? [lines, people] : [people, lines]),
      { title: "palette.games", entries: games },
    ] satisfies Section[];
  }, [query, all, hits, recent, language, sources]);
  return { sections: sections.filter((s) => s.entries.length), searching, failed: hits.failed };
}

const Cap = ({ children }: { children: ReactNode }) => <kbd className="rounded border border-border bg-muted px-1 font-sans text-[11px] leading-4 text-foreground">{children}</kbd>;

function Finder({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const { sections, searching, failed } = useSections(query);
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
    onClose();
    entry.run(newBoard || (!!entry.onBoard && wantsNewBoard()));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(at + 8, entries.length - 1), PageUp: Math.max(at - 8, 0) }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      setChosen(entries[(to + entries.length) % entries.length]?.id ?? null);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      run(current, e.metaKey || e.ctrlKey);
    }
  };
  const board = state.get().active;
  return (
    <>
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          role="combobox"
          aria-expanded={entries.length > 0}
          aria-controls={`${prefix}list`}
          aria-activedescendant={current && optionId(current)}
          aria-autocomplete="list"
          aria-label={t("palette.title")}
          placeholder={t("palette.placeholder")}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setChosen(null);
          }}
          onKeyDown={onKeyDown}
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
        {searching && <span className="animate-in text-muted-foreground delay-300 fade-in fill-mode-both">{t("palette.searching")}</span>}
      </div>
      <div ref={list} id={`${prefix}list`} role="listbox" aria-label={t("palette.results")} className="min-h-0 flex-1 scroll-py-2 overflow-y-auto p-1.5">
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
        {!entries.length && !searching && <p className="mx-auto max-w-[46ch] px-4 py-10 text-center text-balance text-muted-foreground">{t("palette.nothing", { query: query.trim() })}</p>}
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
            <Cap>{/Mac/.test(navigator.userAgent) ? "⌘↵" : "Ctrl+↵"}</Cap> {t("palette.onNewBoard")}
          </span>
        )}
        <span className="ml-auto">{failed > 0 ? t("palette.partly") : ""}</span>
      </footer>
    </>
  );
}

/** Finds commands, windows, openings, players and games from one field. */
export function Palette() {
  const { t } = useI18n();
  const open = overlay.use((s) => s.open === "palette");
  const close = () => showOverlay(null);
  return (
    <Base.Root open={open} onOpenChange={(o) => !o && close()}>
      <Base.Portal>
        <Base.Backdrop className="fixed inset-0 z-[1000] bg-black/45 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Base.Popup
          aria-label={t("palette.title")}
          className="fixed top-[12vh] left-1/2 z-[1001] flex max-h-[min(70vh,600px)] w-[min(94vw,660px)] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-2xl outline-none transition-[opacity,translate] duration-150 data-ending-style:-translate-y-1 data-ending-style:opacity-0 data-starting-style:-translate-y-1 data-starting-style:opacity-0"
        >
          <Finder onClose={close} />
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}
