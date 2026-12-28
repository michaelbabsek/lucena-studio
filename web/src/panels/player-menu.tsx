import { ChevronDown, Globe, Link2, ListTree, type LucideIcon, Pin, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fail } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { type Member, type Who, ONLINE, connect, disconnect, labelOf, people, personOf, pin, sameMember } from "@/lib/people";
import { usePlayerSources } from "./player-api";
import { realNameFirst } from "./player-logic";
import { PlayerOnline } from "./player-online";
import { openPlayerMoves } from "./player-open";
import { focus, useSourceName } from "./players-parts";
import { PeopleSearch } from "./players-search";

/** Name of the player at the left of the table; unfolds pin, other names, databases and online games inside the window. */
export function PersonMenu({ who, onWho }: { who: Who; onWho: (who: Who) => void }) {
  const list = people.use((s) => s.list);
  const person = personOf(who, list) ?? { who };
  const name = labelOf(person);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    // A detached window has a document of its own.
    const page = box.current?.ownerDocument;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    page?.addEventListener("pointerdown", outside, true);
    return () => page?.removeEventListener("pointerdown", outside, true);
  }, [open]);
  return (
    <div
      ref={box}
      className="relative min-w-0"
      onKeyDown={(e) => {
        if (!open) return;
        // The keys of the board and of the table belong to the panel while it is open.
        e.stopPropagation();
        if (e.key !== "Escape") return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button ref={button} type="button" title={name} aria-expanded={open} onClick={() => setOpen(!open)} className={cn("flex h-7 max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 font-semibold hover:bg-muted aria-expanded:bg-muted", focus)}>
        <span className="truncate">{name}</span>
        <ChevronDown aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-180")} />
      </button>
      {open && <Details who={person.who} name={name} onWho={onWho} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Details({ who, name, onWho, onClose }: { who: Who; name: string; onWho: (who: Who) => void; onClose: () => void }) {
  const { t, num } = useI18n();
  const sourceName = useSourceName();
  const pinned = people.use((s) => !!personOf(who, s.list)?.pinned);
  const { data } = usePlayerSources(who);
  const [part, setPart] = useState<"connect" | "online">();

  // The panel ends with the window, which would cut it off.
  const panel = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ height: number; width: number }>();
  useLayoutEffect(() => {
    const frame = panel.current?.closest("[data-window]")?.getBoundingClientRect();
    const own = panel.current?.getBoundingClientRect();
    if (frame && own && frame.height > 0) setRoom({ height: Math.max(120, frame.bottom - own.top - 8), width: Math.max(200, frame.right - own.left - 8) });
  }, []);

  const add = (more: Who) => {
    const [first, ...rest] = realNameFirst([...who, ...more.filter((m) => !who.some((w) => sameMember(w, m)))]);
    if (!first) return;
    setPart(undefined);
    // Shown at once; the list of people follows when it is saved.
    onWho([first, ...rest]);
    void connect([first], rest).catch(fail);
  };
  const remove = (member: Member) => {
    onWho(who.filter((m) => !sameMember(m, member)));
    void disconnect(member).catch(fail);
  };
  const action = (label: string, Icon: LucideIcon, run: () => void, state: { "aria-pressed"?: boolean; "aria-expanded"?: boolean } = {}) => (
    <button type="button" {...state} onClick={run} className={cn("flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left hover:bg-muted aria-expanded:bg-muted", focus)}>
      <Icon aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground", state["aria-pressed"] && "fill-current")} />
      <span className="truncate">{label}</span>
    </button>
  );
  const toggle = (which: "connect" | "online") => setPart(part === which ? undefined : which);

  return (
    <div
      ref={panel}
      role="group"
      aria-label={name}
      className={cn("absolute top-full left-0 z-30 mt-1 overflow-auto rounded-lg border border-border bg-card p-1 text-card-foreground shadow-lg", part === "online" ? "w-96" : "w-64", part === "connect" && "min-h-72")}
      style={{ maxHeight: room?.height, maxWidth: room?.width }}
    >
      <ul aria-label={t("player.sources")} className="mb-1 border-b border-border pb-1">
        {who.map((m) => {
          const source = sourceName(m);
          const games = data?.find((c) => sameMember(c, m))?.games;
          const label = t("player.disconnect", { name: m.name });
          return (
            <li key={JSON.stringify(m)} className="flex h-6 items-center gap-2 px-2">
              <span className="min-w-0 flex-1 truncate" title={`${m.name}, ${source}`}>
                {who.length > 1 && `${m.name} `}
                <span className={cn(who.length > 1 && "text-muted-foreground")}>{source}</span>
              </span>
              {games !== undefined && <span className="shrink-0 text-muted-foreground">{num(games)}</span>}
              {who.length > 1 && (
                <button type="button" aria-label={label} title={label} onClick={() => remove(m)} className={cn("-mr-1 grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:bg-border hover:text-foreground", focus)}>
                  <X className="size-3" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {action(t("player.moves"), ListTree, () => {
        onClose();
        openPlayerMoves(who);
      })}
      {action(t("player.pin"), Pin, () => void pin(who, !pinned).catch(fail), { "aria-pressed": pinned })}
      {action(t("player.connect"), Link2, () => toggle("connect"), { "aria-expanded": part === "connect" })}
      {part === "connect" && (
        // The same surname is the best guess.
        <PeopleSearch className="z-10 mx-1 my-1" label={t("player.connectSearch")} start={who[0]?.source === ONLINE ? "" : (name.split(",")[0] ?? "").trim()} without={who} onPick={add} />
      )}
      {action(t("player.addOnline"), Globe, () => toggle("online"), { "aria-expanded": part === "online" })}
      {part === "online" && (
        <PlayerOnline
          who={who}
          onDone={(next) => {
            onWho(next);
            onClose();
          }}
        />
      )}
    </div>
  );
}
