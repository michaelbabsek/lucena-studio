import { Globe, Pin, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { type Who, encode, labelOf, people, personOf, samePerson } from "@/lib/people";
import { state } from "@/lib/state";
import { Input } from "@/ui/field";
import { findPeople } from "./player-api";
import { type Hit, hitsOf } from "./player-logic";
import { useGames, useSourceName } from "./players-parts";

type Item = Partial<Omit<Hit, "who">> & { key: string; who?: Who; name: string; pinned?: boolean };

interface PeopleSearchProps {
  label: string;
  onPick: (who: Who) => void;
  /** Offers to fetch the games of the typed name. */
  onOnline?: (name: string) => void;
  /** Names that make no sense here, for example the player himself. */
  without?: Who;
  /** Opens at once with this text. */
  start?: string;
  className?: string;
}

/**
 * Finds a player in all databases. Before anything is typed it lists the pinned and the last players. Enter takes the
 * first one, also when it is pressed before the answer is there. The list belongs to the window, not to the page.
 */
export function PeopleSearch({ label, onPick, onOnline, without = [], start, className }: PeopleSearchProps) {
  const { t, date } = useI18n();
  const total = useGames();
  const id = useId();
  const [text, setText] = useState<string | null>(start ?? null);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Enter was pressed for this text, but its hits are not there yet. */
  const wanted = useRef<string | null>(null);
  const sourceName = useSourceName();
  const known = people.use((s) => s.list);
  const revision = state.use((s) => s.revision);
  const open = text !== null;
  const typed = (text ?? "").trim();
  const query = useDeferredValue(typed);
  // Nothing is asked before a letter is typed: the most frequent names of a large database mean nothing to anybody.
  const { data, error } = useRemote(open && query ? JSON.stringify(["people", query, revision]) : null, async (signal) => ({ query, found: await findPeople(query, 20, signal) }));
  const fresh = !!data && data.query === typed;

  const allowed = (who: Who) => !samePerson(who, without);
  const items: Item[] = [];
  if (!typed) {
    for (const p of [...known].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.seen - a.seen)) if (allowed(p.who)) items.push({ key: encode(p.who), who: p.who, name: labelOf(p), pinned: p.pinned });
  } else {
    for (const h of hitsOf(data?.found ?? [], known)) if (allowed(h.who)) items.push({ key: encode(h.who), ...h });
  }
  const online = !!onOnline && typed.length > 1;
  if (online) items.push({ key: "online", name: typed });

  useEffect(() => setAt(0), [typed]);
  useEffect(() => {
    list.current?.querySelector(`[aria-selected="true"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [at]);
  useEffect(() => {
    if (start !== undefined) field.current?.focus();
  }, []);

  const close = () => {
    wanted.current = null;
    setText(null);
    field.current?.blur();
  };
  const pick = (item: Item | undefined) => {
    if (!item) return;
    close();
    if (item.who) onPick(personOf(item.who)?.who ?? item.who);
    else onOnline?.(item.name);
  };
  useEffect(() => {
    if (!fresh || wanted.current === null) return;
    const right = wanted.current === typed;
    wanted.current = null;
    // Without a hit the list explains what can be done; nothing is fetched unasked.
    if (right && items[0]?.who) pick(items[0]);
  }, [data, typed]);

  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setText("");
      setAt((n) => Math.min(items.length - 1, Math.max(0, n + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (fresh || !typed) pick(items[at]);
      else wanted.current = typed;
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      close();
    }
  };

  const row = (item: Item, i: number, content: ReactNode) => (
    <li
      key={item.key}
      id={`${id}-${i}`}
      role="option"
      aria-selected={i === at}
      // Before the field loses focus, which would close the list.
      onPointerDown={(e) => {
        e.preventDefault();
        pick(item);
      }}
      onPointerMove={() => setAt(i)}
      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 aria-selected:bg-selected"
    >
      {content}
    </li>
  );
  const nobody = fresh && !!typed && !items.some((i) => i.who);
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search className={"pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"} />
      <Input
        ref={field}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && items.length ? `${id}-${at}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        className="h-7 pl-7"
        placeholder={label}
        value={text ?? ""}
        onFocus={() => text === null && setText("")}
        onClick={() => text === null && setText("")}
        onBlur={() => setText(null)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={key}
      />
      {open && (items.length > 0 || nobody || error) && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 min-w-60 overflow-auto rounded-lg border border-border bg-card p-1 text-left shadow-lg">
          {error && <li className="px-2 py-1.5 text-muted-foreground">{t("common.failed", { reason: error.message })}</li>}
          {nobody && <li className="px-2 py-1.5 text-muted-foreground">{t("player.nobody", { name: typed })}</li>}
          {items.map((item, i) =>
            row(
              item,
              i,
              item.who ? (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{item.name}</span>
                      {item.pinned && <Pin role="img" aria-label={t("player.pinned")} className="size-3 shrink-0 text-muted-foreground" />}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[...new Set(item.who.map(sourceName))].join(", ")}
                      {item.last && ` · ${t("player.lastGame", { date: date(item.last) })}`}
                    </span>
                  </span>
                  {item.games !== undefined && (
                    <span className="shrink-0 text-right">
                      <span className="block">{item.elo ?? ""}</span>
                      <span className="block text-xs text-muted-foreground">{total(item.games)}</span>
                    </span>
                  )}
                </>
              ) : (
                <>
                  <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">{t("player.onlineFor", { name: item.name })}</span>
                </>
              ),
            ),
          )}
        </ul>
      )}
    </div>
  );
}
