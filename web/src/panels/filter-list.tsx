import { Check } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { Suggestion } from "./filter-logic";

const WIDTH = 288;
const HEIGHT = 340;
const LEAST = 84;

interface Props {
  id: string;
  label: string;
  items: readonly Suggestion[];
  /** Index of the chosen entry, -1 for none. */
  at: number;
  onAt: (index: number) => void;
  onPick: (item: Suggestion) => void;
  /** Several entries can be chosen. */
  multiple?: boolean;
  /** Shown instead of entries. */
  note?: string;
  /** The field the list belongs to, and the line around it, which the list never leaves. */
  field: RefObject<HTMLInputElement | null>;
  line: RefObject<HTMLDivElement | null>;
}

/** The space below the field, up to the edge of the window that would cut the list off. */
function placeBelow(field: HTMLElement, line: HTMLElement) {
  const [at, frame] = [field.getBoundingClientRect(), line.getBoundingClientRect()];
  const page = field.ownerDocument.defaultView;
  let bottom = page?.innerHeight ?? at.bottom + HEIGHT;
  for (let around = line.parentElement; around; around = around.parentElement) {
    if (page?.getComputedStyle(around).overflowY !== "visible") bottom = Math.min(bottom, around.getBoundingClientRect().bottom);
  }
  const width = Math.min(WIDTH, frame.width);
  return {
    width,
    left: Math.max(0, Math.min(at.left - frame.left, frame.width - width)),
    top: at.bottom - frame.top + 4,
    maxHeight: Math.max(LEAST, Math.min(HEIGHT, bottom - at.bottom - 12)),
  };
}

export function FilterList({ id, label, items, at, onAt, onPick, multiple, note, field, line }: Props) {
  const { num } = useI18n();
  const list = useRef<HTMLUListElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof placeBelow>>();
  // After every change: chips can move the field to another line.
  useLayoutEffect(() => {
    if (!field.current || !line.current) return;
    const next = placeBelow(field.current, line.current);
    if (JSON.stringify(next) !== JSON.stringify(place)) setPlace(next);
  });
  useEffect(() => {
    list.current?.querySelector(`[aria-selected="true"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [at]);
  return (
    <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label={label}
      aria-multiselectable={multiple || undefined}
      style={place}
      className="absolute z-30 overflow-y-auto rounded-lg border border-border bg-card p-1 text-left text-card-foreground shadow-lg"
      // The field keeps the focus.
      onMouseDown={(e) => e.preventDefault()}
    >
      {note && (
        <li role="presentation" className="px-2 py-1 text-muted-foreground">
          {note}
        </li>
      )}
      {items.map((item, i) => (
        <li
          key={item.key}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === at}
          aria-checked={item.selected}
          onClick={() => onPick(item)}
          onPointerMove={() => i !== at && onAt(i)}
          className="flex min-h-6.5 cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 aria-selected:bg-selected"
        >
          <span className={cn("min-w-0 flex-1 truncate", item.selected && "font-semibold")} title={item.text}>
            {item.name && <span className="text-muted-foreground">{item.name}: </span>}
            {item.text}
          </span>
          {item.games !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{num(item.games)}</span>}
          {item.selected && <Check aria-hidden="true" className="size-3.5 shrink-0" />}
        </li>
      ))}
    </ul>
  );
}
