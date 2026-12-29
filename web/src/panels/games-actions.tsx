// Selecting games and doing something with them, the same in the table and in the files.
import { Copy, Download, FolderInput, Pencil, Trash2, X } from "lucide-react";
import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { taken } from "@/dialogs/import-target";
import { copy, fail } from "@/lib/actions";
import { type Filter, type ListedGame, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useCollections } from "@/lib/data";
import { type Key, useI18n } from "@/lib/i18n";
import { notify, openDialog, refresh } from "@/lib/state";
import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/field";
import { editGame } from "./games-edit";
import { fileName, filterWords } from "./games-filters";
import type { useGameRows } from "./games-rows";
import { ALL, NONE, type Selection, countSelected, isSelected, mark, toggle } from "./games-selection";
import { type Batch, allMine, batchIds, batchRefs, exportBatch, exportRefs, transfer } from "./games-transfer";
import { buildTree, flatten } from "./library-tree";
import { Footer } from "./shared";

/** Copying more games than this as text is a job for the export. */
const MAX_COPY = 200;

/** Hidden until the row is pointed at, chosen or reached with the keys. Fingers cannot point, so they always see it. */
export const QUIET = "opacity-0 focus-visible:opacity-100 pointer-coarse:opacity-100";

export function Tool({ label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} {...props} />;
}

/** The selected rows of a list. Another `key` drops them: games that nobody sees any more would stay selected. */
export function useSelection(rows: ReturnType<typeof useGameRows>, key: string) {
  const [selection, setSelection] = useState(NONE);
  /** Where a range begins. */
  const anchor = useRef(0);
  useEffect(() => setSelection(NONE), [key]);

  /** Gives all rows between the last chosen one and `index` the same state. */
  const extend = async (index: number, on: boolean) => {
    const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
    try {
      const games = await rows.refs(a, b + 1);
      setSelection((s) => mark(s, games, on));
    } catch (e) {
      fail(e);
    }
  };
  const toggleRow = (index: number) => {
    const game = rows.row(index);
    if (game) setSelection((s) => toggle(s, game));
    anchor.current = index;
  };
  /** A click on the box of a row; with Shift, everything up to it follows. */
  const tick = (index: number, shift: boolean) => {
    const game = rows.row(index);
    if (shift && game) void extend(index, !isSelected(selection, game));
    else toggleRow(index);
  };
  return { selection, setSelection, anchor, extend, toggleRow, tick };
}

/** What can be done with the selection, or with `current` where nothing is selected. `place` and `filter` name the files. */
export function useGameActions(batch: Batch, { current, place, filter }: { current: ListedGame | undefined; place: string; filter: Filter }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<Key | null>(null);
  const { selection, total } = batch;
  const count = countSelected(selection, total);

  const run = async (label: Key, work: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await work();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const save = (chosen: Selection) => {
    const number = countSelected(chosen, total);
    const single = number === 1 && current && isSelected(chosen, current) ? current : undefined;
    const name = single ? fileName(single.white.split(",")[0], single.black.split(",")[0], single.date) : fileName(place, ...filterWords(filter), chosen.all ? undefined : `${number} ${t("common.games")}`);
    void run("games.exporting", () => exportBatch({ ...batch, selection: chosen }, name));
  };
  return {
    busy,
    count,
    mine: allMine(batch),
    exportSelection: () => save(selection),
    exportAll: () => save(ALL),
    remove: () => void run("games.collecting", async () => openDialog({ type: "deleteGames", ids: await batchIds(batch) })),
    copyGames: () =>
      void run("games.collecting", async () => {
        const games = count ? await batchRefs({ ...batch, total: selection.all ? Math.min(total, MAX_COPY + selection.games.size + 1) : total }) : current ? [current] : [];
        if (games.length > MAX_COPY) return notify(t("games.copyLimit", { count: MAX_COPY }), true);
        if (games.length) await copy(await (await exportRefs(games)).text());
      }),
  };
}

interface BarProps {
  batch: Batch;
  actions: ReturnType<typeof useGameActions>;
  /** The only selected game. */
  one: Pick<ListedGame, "source" | "id"> | undefined;
  /** The folder on display, where moving to makes no sense. */
  folder: number | undefined;
  /** In a narrow list, the two most important actions get a line of their own. */
  narrow?: boolean;
  onClear: () => void;
}

/** Appears below a list as soon as something is selected. */
export function SelectionBar({ batch, actions, one, folder, narrow, onClear }: BarProps) {
  const { t, num } = useI18n();
  const [target, setTarget] = useState(false);
  const { busy, count, mine, exportSelection, remove, copyGames } = actions;
  const move = { "aria-expanded": target, onClick: () => setTarget(!target) };
  return (
    <>
      {target && <Target mine={mine} folder={mine ? folder : undefined} count={count} onClose={() => setTarget(false)} onChoose={(id, name) => transfer(batch, id, name)} onDone={onClear} />}
      <Footer className={cn("gap-1 py-1", narrow && "flex-wrap")}>
        <span role="status" className="mr-1 whitespace-nowrap">
          <b className="font-semibold text-foreground">{num(count)}</b> {t("games.selected")}
        </span>
        <Tool label={t("games.selectNone")} className={cn(narrow && "mr-auto")} onClick={onClear}>
          <X />
        </Tool>
        {!narrow && (
          <Tool label={t(mine ? "games.move" : "games.copy")} {...move}>
            <FolderInput />
          </Tool>
        )}
        {one?.source === "mine" && (
          <Tool label={t("games.edit")} onClick={() => editGame(one)}>
            <Pencil />
          </Tool>
        )}
        {count <= MAX_COPY && (
          <Tool label={t("games.copyPgn")} disabled={!!busy} onClick={copyGames}>
            <Copy />
          </Tool>
        )}
        {mine && (
          <Tool label={t("games.delete")} disabled={!!busy} onClick={remove}>
            <Trash2 />
          </Tool>
        )}
        {narrow ? (
          <div className="grid basis-full grid-cols-2 gap-1.5 pb-0.5">
            <Button className="min-w-0" title={t(mine ? "games.move" : "games.copy")} {...move}>
              <FolderInput />
              <span className="truncate">{t(mine ? "games.moveNow" : "games.copyNow")}</span>
            </Button>
            <Button className="min-w-0" title={t("games.exportSelection")} disabled={!!busy} onClick={exportSelection}>
              <Download />
              <span className="truncate">{t(busy ?? "games.download")}</span>
            </Button>
          </div>
        ) : (
          <Button className="ml-auto min-w-0 shrink" disabled={!!busy} onClick={exportSelection}>
            <Download />
            <span className="truncate">{t(busy ?? "games.exportSelection")}</span>
          </Button>
        )}
      </Footer>
    </>
  );
}

interface TargetProps {
  mine: boolean;
  folder: number | undefined;
  count: number;
  onChoose: (id: number, name: string) => Promise<boolean>;
  onDone: () => void;
  onClose: () => void;
}

/** Asks for the folder that the games go to, which can be a new one. */
function Target({ mine, folder, count, onChoose, onDone, onClose }: TargetProps) {
  const { t } = useI18n();
  const collections = useCollections().data;
  const tree = useMemo(() => flatten(buildTree(collections ?? [])).filter((c) => c.id !== folder), [collections, folder]);
  const [chosen, setChosen] = useState<number | "new">();
  const [name, setName] = useState("");
  const [running, setRunning] = useState(false);
  const create = chosen === "new" || (!!collections && !tree.length);
  const target = create ? undefined : (tree.find((c) => c.id === chosen) ?? (tree.length === 1 ? tree[0] : undefined));
  const clash = create && taken(collections, name);
  const ready = !running && (create ? !!name.trim() && !clash : !!target);
  const go = async () => {
    if (!ready) return;
    setRunning(true);
    try {
      const to = target ?? { id: (await api.createCollection(name.trim())).id, name: name.trim() };
      if (await onChoose(to.id, to.name)) {
        onDone();
        onClose();
      } else if (create) refresh();
    } catch (e) {
      fail(e);
    } finally {
      setRunning(false);
    }
  };
  return (
    <form className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/60 px-2.5 py-2" onSubmit={(e) => (e.preventDefault(), void go())}>
      <label className="flex min-w-0 flex-[1_1_14rem] flex-wrap items-center gap-x-2 gap-y-1">
        <span className="whitespace-nowrap">{count === 1 ? t(mine ? "games.moveToOne" : "games.copyToOne") : t(mine ? "games.moveTo" : "games.copyTo", { count })}</span>
        <Select autoFocus className="max-w-60 min-w-24 flex-1" value={create ? "new" : (target?.id ?? "")} onChange={(e) => setChosen(e.target.value === "new" ? "new" : Number(e.target.value))}>
          {!target && !create && <option value="">{t("games.chooseFolder")}</option>}
          {tree.map((c) => (
            <option key={c.id} value={c.id}>
              {"\u2003".repeat(c.depth) + c.name}
            </option>
          ))}
          <option value="new">{t("dialogs.target.new")}</option>
        </Select>
      </label>
      {create && <Input autoFocus className="h-7 min-w-0 flex-[1_1_9rem] px-2" aria-label={t("games.folderName")} placeholder={t("games.folderName")} maxLength={80} value={name} aria-invalid={clash} onChange={(e) => setName(e.target.value)} />}
      <Button type="submit" variant="default" disabled={!ready}>
        {t(mine ? "games.moveNow" : "games.copyNow")}
      </Button>
      <Button variant="ghost" onClick={onClose}>
        {t("common.cancel")}
      </Button>
      {clash && <p role="alert" className="basis-full text-destructive">{t("dialogs.name.taken")}</p>}
    </form>
  );
}
