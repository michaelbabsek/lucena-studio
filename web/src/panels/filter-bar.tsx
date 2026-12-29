import { Bookmark, FunnelX, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Filter, type GamesOf, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Input } from "@/ui/field";
import { boardNumber, view as docking } from "@/workspace/dock";
import { FilterList } from "./filter-list";
import {
  type Chip,
  type Field,
  type Suggestion,
  changed,
  chipsOf,
  choicesOf,
  choose,
  fieldName,
  fieldsOf,
  foundSuggestions,
  isChosen,
  isRange,
  isText,
  localSuggestions,
  personField,
  splitField,
  textOf,
  valueQuery,
  valueSuggestions,
  without,
} from "./filter-logic";
import { RangeEditor } from "./filter-range";

export interface FilterBarProps {
  /** Which games the suggested values come from. */
  of: GamesOf;
  filter: Filter;
  onChange: (filter: Filter) => void;
  /** Whose side the games are seen from: the user among own games, or the player the window is about. */
  view?: "player";
  /** Board whose position the games must have; without `onPosition` this is not offered. */
  position?: number;
  onPosition?: (board: number | undefined) => void;
  /** Offers to keep the filter under a name. */
  onSave?: (name: string) => void;
}

const DELAY = 150;
/** Values per field: while a field is edited, and among other suggestions. */
const [MANY, FEW] = [40, 5];
/** Keys that windows and boards use as well. */
const OWN_KEYS = /^(Arrow.*|Home|End|Page.*|Enter|Backspace|Delete| )$/;

function useDelayed<T>(value: T, delay: number): T {
  const [late, setLate] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return late;
}

/** One line: the active filters as chips, and an input that finds fields and values. */
export function FilterBar({ of, filter, onChange, view, position, onPosition, onSave }: FilterBarProps) {
  const { t, date } = useI18n();
  const id = useId();
  const line = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Field | null>(null);
  /** False while the field still shows the value it has. */
  const [typing, setTyping] = useState(false);
  const [at, setAt] = useState(0);
  const [naming, setNaming] = useState<string | null>(null);
  /** The headers are asked for with the first use. */
  const [used, setUsed] = useState(false);
  /** Enter was pressed for this text before the backend has answered. */
  const wanted = useRef<string | null>(null);
  const takeFocus = useRef(false);
  const quiet = useRef(false);

  const revision = state.use((s) => s.revision);
  const active = state.use((s) => s.active);
  const onScreen = docking.use((s) => s.shown);
  // Also follows the numbers, which change when a board is closed.
  docking.use((s) => s.meant);
  const boards = onScreen.length ? onScreen : [active];

  const chips: Chip[] = chipsOf(filter, view, t, date);
  if (position && onPosition) {
    const board = t("common.board", { number: boardNumber(position) });
    chips.push({ field: "position", label: boards.length > 1 ? `${t("filter.position")} · ${board}` : t("filter.position"), title: boards.length > 1 ? t("filter.chip", { field: t("filter.field.position"), value: board }) : t("filter.field.position") });
  }
  const headers = useRemote(used ? JSON.stringify(["fields", of, revision]) : null, (signal) => api.gameFields(of, signal)).data;
  const fields = useMemo(() => fieldsOf(filter, view, !!onPosition, headers ?? []), [filter, view, !onPosition, headers]);
  const all = [...fields.main, ...fields.more, ...fields.hidden];

  const typed = editing && !typing ? "" : text.trim();
  const direct = editing ? undefined : splitField(typed, all, t);
  /** The one field whose values are listed. */
  const target = editing && isText(editing) ? { field: editing, rest: typed } : direct && isText(direct.field) ? direct : undefined;
  const asked: { field: Field; q: string; limit: number }[] = target
    ? [{ field: target.field, q: target.rest, limit: MANY }]
    : editing || !typed
      ? []
      : ([personField(filter, view), "event"] as const).map((field) => ({ field, q: typed, limit: FEW }));
  const key = open && asked.length ? JSON.stringify(["values", of, asked, filter, view, revision]) : null;
  const lateKey = useDelayed(key, typed ? DELAY : 0);
  const values = useRemote(key && lateKey, async (signal) => ({
    key: lateKey,
    found: await Promise.all(asked.map(async ({ field, q, limit }) => ({ field, values: await api.gameValues({ ...of, ...valueQuery(field, filter, view), q: q || undefined, limit }, signal) }))),
  }));
  const settled = !key || values.data?.key === key || (!!values.error && !values.loading && lateKey === key);
  /** Those of the text before stay until the new ones are there. */
  const found = asked.map(({ field }) => ({ field, values: values.data?.found.find((f) => f.field === field)?.values ?? [] }));

  const local = !editing && !target ? localSuggestions({ text: typed, filter, view, fields: all, t, date, year: new Date().getFullYear() }) : [];
  const items: Suggestion[] = !open
    ? []
    : target
      ? valueSuggestions(target.field, target.rest, found[0]?.values ?? [], filter, editing ? undefined : fieldName(target.field, t))
      : editing === "position"
        ? boards.map((board) => ({ key: String(board), text: t("common.board", { number: boardNumber(board) }), board, selected: board === position }))
        : editing
          ? choicesOf(editing, filter, view, t)
              .filter((c) => c.label.toLocaleLowerCase().includes(typed.toLocaleLowerCase()))
              .map((c) => ({ key: c.value, text: c.label, selected: isChosen(editing, c.value, filter), change: choose(editing, c.value, filter) }))
          : typed
            ? [...local, ...(direct || (!settled && !values.data) ? [] : foundSuggestions(typed, found, filter, (field) => fieldName(field, t)))]
            : [...fields.main, ...fields.more].filter((f) => !chips.some((c) => c.field === f)).map((field) => ({ key: field, text: fieldName(field, t), opens: field }));
  const failed = open && asked.length > 0 && settled && values.error;
  const note = failed ? t("common.failed", { reason: failed.message }) : items.length ? undefined : settled ? t("filter.none") : t("common.loading");

  // Editing a value starts with nothing chosen, so that Enter leaves it as it is.
  const start = editing && isText(editing) && !typed && textOf(editing, filter) ? -1 : 0;
  const current = Math.min(at, items.length - 1);
  useEffect(() => {
    wanted.current = null;
    setAt(editing && !isText(editing) && !typed ? Math.max(0, items.findIndex((i) => i.selected)) : start);
  }, [typed, editing, open]);
  useEffect(() => {
    if (!takeFocus.current) return;
    takeFocus.current = false;
    quiet.current = true;
    input.current?.focus();
    if (editing) input.current?.select();
    quiet.current = false;
  });

  const close = () => {
    wanted.current = null;
    setText("");
    setTyping(false);
    setEditing(null);
    setOpen(false);
  };
  /** Back to the empty field, which keeps the focus. */
  const finish = () => {
    close();
    takeFocus.current = true;
  };
  const edit = (field: Field) => {
    if (field === "position" && boards.length < 2) {
      onPosition?.(boards[0]);
      return finish();
    }
    if (field === "annotated") {
      onChange(changed(filter, { annotated: true }, view));
      return finish();
    }
    wanted.current = null;
    setUsed(true);
    setNaming(null);
    setEditing(field);
    setTyping(false);
    setText(isText(field) ? textOf(field, filter) : "");
    setOpen(!isRange(field));
    takeFocus.current = !isRange(field);
  };
  const pick = (item: Suggestion | undefined) => {
    if (!item) return;
    if (item.opens) return edit(item.opens);
    if (item.board) onPosition?.(item.board);
    else if (item.change) onChange(changed(filter, item.change, view));
    // More speeds may follow.
    if (editing === "speeds") {
      setText("");
      setTyping(false);
    } else finish();
  };
  const remove = (field: Field) => {
    if (field === "position") onPosition?.(undefined);
    else onChange(without(filter, field, view));
    if (editing === field) close();
  };
  const clear = () => {
    // The position first: it is kept beside the filter, and a window may store both together.
    if (position) onPosition?.(undefined);
    onChange(changed({ collection: filter.collection }, {}, view));
    finish();
  };
  useEffect(() => {
    if (!settled || wanted.current === null) return;
    const right = wanted.current === text;
    wanted.current = null;
    if (right) pick(items[0]);
  }, [settled, values.data]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      setAt(Math.max(0, Math.min(items.length - 1, current + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!open) return setOpen(true);
      if (editing && isText(editing) && !typed && at < 0) {
        // The value was left alone or emptied.
        if (typing) onChange(without(filter, editing, view));
        finish();
      } else if (!settled && at <= 0 && !local.length && typed) wanted.current = text;
      else pick(items[current]);
    } else if (e.key === "Escape" && (open || editing || text)) {
      e.preventDefault();
      e.stopPropagation();
      finish();
    } else if (e.key === "Backspace" && !text) {
      e.preventDefault();
      if (editing) return finish();
      const last = chips.at(-1);
      if (last && !e.repeat) remove(last.field);
    }
  };

  const label = editing ? fieldName(editing, t) : t("filter.label");
  return (
    <div
      ref={line}
      role="group"
      aria-label={t("filter.label")}
      className="relative flex w-full min-w-0 flex-wrap items-center gap-1"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setNaming(null);
        // The limits of a range apply themselves when they are left.
        if (!editing || !isRange(editing)) close();
      }}
      onKeyDown={(e) => OWN_KEYS.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && e.stopPropagation()}
    >
      {chips.map(({ field, label: short, title }) => {
        const fixed = field === "annotated" || field === "fen" || (field === "position" && boards.length < 2);
        const inner = "h-full min-w-0 truncate rounded-md pl-2";
        return (
          <span key={field} title={title} className={cn("inline-flex h-6 max-w-52 min-w-0 items-center rounded-md bg-selected", editing === field && "ring-1 ring-ring")}>
            {fixed ? (
              <span className={cn(inner, "leading-6")}>{short}</span>
            ) : (
              <button
                type="button"
                aria-label={title}
                className={cn(inner, "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                onClick={() => edit(field)}
                onKeyDown={(e) => {
                  if (e.key !== "Delete" && e.key !== "Backspace") return;
                  e.preventDefault();
                  remove(field);
                  takeFocus.current = true;
                }}
              >
                {short}
              </button>
            )}
            <button
              type="button"
              aria-label={t("filter.remove", { name: title })}
              className="grid h-6 w-5.5 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                remove(field);
                takeFocus.current = true;
              }}
            >
              <X aria-hidden="true" className="size-3" />
            </button>
          </span>
        );
      })}
      {editing && isRange(editing) ? (
        <RangeEditor
          key={editing}
          field={editing}
          filter={filter}
          view={view}
          onDone={(next, left) => {
            if (next) onChange(next);
            if (left) close();
            else finish();
          }}
        />
      ) : naming !== null ? (
        <Input
          autoFocus
          className="h-6 w-40 px-2"
          aria-label={t("filter.name")}
          placeholder={t("filter.name")}
          maxLength={60}
          value={naming}
          onChange={(e) => setNaming(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Enter" && !naming.trim()) return;
            if (e.key === "Enter") onSave?.(naming.trim());
            setNaming(null);
            finish();
          }}
        />
      ) : (
        <span className="flex h-7 min-w-24 flex-1 items-center gap-1">
          {editing && <span className="shrink-0 text-muted-foreground">{label}:</span>}
          <input
            ref={input}
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={open && current >= 0 ? `${id}-list-${current}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            className="h-6 w-full min-w-0 rounded-md bg-transparent px-1 outline-none placeholder:text-muted-foreground focus-visible:bg-muted/70"
            placeholder={editing ? undefined : t("filter.placeholder")}
            value={text}
            onFocus={() => {
              if (quiet.current) return;
              setUsed(true);
              setOpen(true);
            }}
            onClick={() => {
              setUsed(true);
              setOpen(true);
            }}
            onChange={(e) => {
              setText(e.target.value);
              setTyping(true);
              setUsed(true);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
          />
        </span>
      )}
      {chips.length > 0 && onSave && naming === null && (
        <Button size="icon" variant="ghost" className="size-6" aria-label={t("filter.save")} title={t("filter.save")} onClick={() => {
          close();
          setNaming("");
        }}>
          <Bookmark />
        </Button>
      )}
      {chips.length > 1 && (
        <Button size="icon" variant="ghost" className="size-6" aria-label={t("filter.clear")} title={t("filter.clear")} onClick={clear}>
          <FunnelX />
        </Button>
      )}
      {open && !(editing && isRange(editing)) && naming === null && <FilterList id={`${id}-list`} label={label} items={items} at={current} onAt={setAt} onPick={pick} multiple={editing === "speeds"} note={note} field={input} line={line} />}
    </div>
  );
}
