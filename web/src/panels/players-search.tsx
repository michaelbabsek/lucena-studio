import { Search } from "lucide-react";
import { type KeyboardEvent, useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Input } from "@/ui/field";
import { usePlayers } from "./players-data";

/** Name field with suggestions, the most frequent players first. The list belongs to the window, not to the page. */
export function PlayerSearch({ source, value, label, onPick, className }: { source: string | undefined; value: string; label: string; onPick: (name: string) => void; className?: string }) {
  const { t, num } = useI18n();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const query = useDeferredValue(text ?? "");
  const { data } = usePlayers(text === null ? undefined : source, query, { limit: 30 });
  const open = text !== null;
  const found = data ?? [];

  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const pick = (name: string | undefined) => {
    if (!name) return;
    onPick(name);
    setText(null);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setText("");
      setAt((n) => Math.min(found.length - 1, Math.max(0, n + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") pick(found[at]?.name);
    else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setText(null);
    }
  };
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && found.length ? `${id}-${at}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        className="h-7 pl-7"
        placeholder={value || label}
        value={text ?? value}
        onFocus={() => setText("")}
        onClick={() => text === null && setText("")}
        onBlur={() => setText(null)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={key}
      />
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 min-w-56 overflow-auto rounded-lg border border-border bg-card p-1 shadow-lg">
          {found.map((p, i) => (
            <li
              key={p.name}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              // Before the field loses focus, which would close the list.
              onPointerDown={(e) => {
                e.preventDefault();
                pick(p.name);
                (e.currentTarget.ownerDocument.activeElement as HTMLElement | null)?.blur();
              }}
              onPointerMove={() => setAt(i)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 aria-selected:bg-selected"
            >
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-muted-foreground">{p.elo ?? ""}</span>
              <span className="w-10 text-right">{num(p.games)}</span>
            </li>
          ))}
          {data && !found.length && <li className="px-2 py-1.5 text-muted-foreground">{t("players.nobody", { name: query })}</li>}
        </ul>
      )}
    </div>
  );
}
