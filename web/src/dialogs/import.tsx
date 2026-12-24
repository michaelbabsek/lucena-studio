import { ClipboardPaste, FileUp, FolderOpen, X } from "lucide-react";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useCollections } from "@/lib/data";
import { type Key, useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Checkbox, Textarea } from "@/ui/field";
import { type Pairing, type Preview, preview, round, scan } from "./import-preview";
import { type Problem, type Source, SourceError, expand, importable } from "./import-source";
import { type Target, TargetPicker, defaultTarget, resolveTarget, taken } from "./import-target";
import { startImports } from "./jobs";

interface Item {
  key: string;
  name: string;
  size: number;
  source?: Source;
  preview?: Preview;
  problem?: Problem;
}

const problemOf = (e: unknown): Problem => (e instanceof SourceError ? e.problem : "unreadable");

async function inspect(file: File): Promise<Item[]> {
  try {
    const sources = await expand(file);
    return await Promise.all(
      sources.map(async (source): Promise<Item> => {
        const { key, name, size } = source;
        try {
          const found = await preview(source.open, size);
          return found.games ? { key, name, size, source, preview: found } : { key, name, size, problem: "noPgn" };
        } catch (e) {
          return { key, name, size, problem: problemOf(e) };
        }
      }),
    );
  } catch (e) {
    return [{ key: `${file.name}/${file.size}/${file.lastModified}`, name: file.name, size: file.size, problem: problemOf(e) }];
  }
}

/** Reads the beginning of each file, one file after the other. A file that is added twice counts once. */
function useItems(dropped: File[] | undefined) {
  const [items, setItems] = useState<Item[]>([]);
  const [pending, setPending] = useState(0);
  const add = async (files: File[]) => {
    setPending((n) => n + files.length);
    for (const file of files) {
      const found = await inspect(file);
      setItems((old) => [...old, ...found.filter((f) => !old.some((o) => o.key === f.key))]);
      setPending((n) => n - 1);
    }
  };
  // Files dropped onto the page while this dialog is open arrive as a new list.
  useEffect(() => {
    if (dropped?.length) void add(dropped);
  }, [dropped]);
  return { items, pending, add, remove: (key: string) => setItems((old) => old.filter((i) => i.key !== key)) };
}

function useSize() {
  const { language } = useI18n();
  return (bytes: number) => {
    const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, "gigabyte"] : bytes >= 1e6 ? [bytes / 1e6, "megabyte"] : [Math.max(bytes / 1e3, 0.1), "kilobyte"];
    return value.toLocaleString(language, { style: "unit", unit, maximumFractionDigits: value < 10 ? 1 : 0 });
  };
}

function usePairing() {
  const { t } = useI18n();
  return ({ white, black }: Pairing) => (white || black ? `${white || "?"} – ${black || "?"}` : t("dialogs.unknownGame"));
}

function Pairings({ games }: { games: Pairing[] }) {
  const pairing = usePairing();
  return (
    <ul className="grid gap-0.5">
      {games.map((g, i) => (
        <li key={i} className="flex gap-3 text-muted-foreground">
          <span className="min-w-0 flex-1 truncate text-card-foreground">{pairing(g)}</span>
          <span className="hidden min-w-0 max-w-[40%] truncate sm:block">{[g.event, g.year].filter(Boolean).join(", ")}</span>
          <span className="w-11 shrink-0 text-right">{g.result.replace("1/2-1/2", "½–½").replace("-", "–")}</span>
        </li>
      ))}
    </ul>
  );
}

function ItemRow({ item, single, onRemove }: { item: Item; single: boolean; onRemove: () => void }) {
  const { t, num } = useI18n();
  const size = useSize();
  const pairing = usePairing();
  const { preview: found, problem } = item;
  const count = found && (found.games === 1 ? t("dialogs.oneGame") : t(found.exact ? "dialogs.games" : "dialogs.gamesAbout", { count: found.games }));
  return (
    <li className="grid gap-1.5 py-2">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 truncate font-semibold" title={item.name}>{item.name}</span>
        <span className="shrink-0 text-muted-foreground">{size(item.size)}</span>
        {count && <span className="min-w-32 shrink-0 text-right">{count}</span>}
        <Button size="small" variant="ghost" className="-mr-2 w-6 px-0" aria-label={t("dialogs.import.remove", { name: item.name })} title={t("dialogs.import.remove", { name: item.name })} onClick={onRemove}>
          <X />
        </Button>
      </div>
      {problem && <p className="text-destructive">{t(`dialogs.problem.${problem}`)}</p>}
      {found && (single ? <Pairings games={found.first} /> : <p className="truncate text-muted-foreground">{found.first.map(pairing).join(" · ")}</p>)}
      {single && found && found.games > found.first.length && (
        <p className="text-muted-foreground">{t(found.exact ? "dialogs.import.andMore" : "dialogs.import.andMoreAbout", { count: num(found.games - found.first.length) })}</p>
      )}
    </li>
  );
}

function FileButton({ folder, children, onFiles }: { folder?: boolean; children: ReactNode; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button onClick={() => input.current?.click()}>{children}</Button>
      <input
        ref={(element) => {
          input.current = element;
          if (element) element.webkitdirectory = !!folder;
        }}
        type="file"
        multiple
        hidden
        accept={folder ? undefined : ".pgn,.zip,.gz,.txt"}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          onFiles(folder ? files.filter((f) => importable(f.name)) : files);
          // Otherwise choosing the same file again would not count as a change.
          e.target.value = "";
        }}
      />
    </>
  );
}

export default function ImportDialog({ files }: { files?: File[] }) {
  const { t } = useI18n();
  const collections = useCollections();
  const { items, pending, add, remove } = useItems(files);
  const [pasted, setPasted] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Target>();
  const [skip, setSkip] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const settled = useDeferredValue(pasted);
  const fromText = useMemo(() => (settled?.trim() ? scan(settled) : null), [settled]);

  const list = collections.data ?? [];
  const suggestion = t("dialogs.target.suggestion");
  const target = chosen ?? defaultTarget(list, suggestion);
  const ready = items.flatMap((i) => (i.source && i.preview ? [{ source: i.source, preview: i.preview }] : []));
  const previews = [...ready.map((r) => r.preview), ...(fromText?.games ? [fromText] : [])];
  const exact = previews.every((p) => p.exact);
  const counted = previews.reduce((n, p) => n + p.games, 0);
  const games = exact ? counted : round(counted);
  const named = typeof target === "number" || (!!target.create.trim() && !taken(list, target.create));

  const start = async () => {
    setBusy(true);
    try {
      const collection = await resolveTarget(target);
      const sources = ready.map((r) => r.source);
      if (pasted && fromText?.games) {
        const text = new Blob([pasted]);
        sources.push({ key: "text", name: t("dialogs.import.text"), size: text.size, open: () => text.stream() });
      }
      openDialog({ type: "job", id: startImports(collection, !skip, sources) });
    } catch {
      setError("dialogs.import.noTarget");
      setBusy(false);
    }
  };

  const total = games === 1 ? t("dialogs.oneGame") : t(exact ? "dialogs.games" : "dialogs.gamesAbout", { count: games });
  return (
    <Dialog
      wide
      title={t("dialogs.import.title")}
      description={t("dialogs.import.description")}
      onClose={() => openDialog(null)}
      footer={
        <>
          <span role="status" className="mr-auto self-center text-muted-foreground">
            {pending > 0 ? t("dialogs.import.reading", { count: pending }) : games > 0 ? (previews.length > 1 ? t("dialogs.import.total", { games: total, files: previews.length }) : total) : ""}
          </span>
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button variant="default" disabled={!previews.length || pending > 0 || !named || !collections.data || busy} onClick={() => void start()}>
            {t("dialogs.import.start")}
          </Button>
        </>
      }
    >
      <div className={items.length ? "flex flex-wrap gap-2" : "flex flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed border-muted-foreground/50 bg-muted px-4 py-7"}>
        {!items.length && <p className="mb-1.5 w-full text-center font-display text-base font-bold">{t("dialogs.import.drop")}</p>}
        <FileButton onFiles={(f) => void add(f)}>
          <FileUp />
          {t(items.length ? "dialogs.import.moreFiles" : "dialogs.import.files")}
        </FileButton>
        <FileButton folder onFiles={(f) => void add(f)}>
          <FolderOpen />
          {t("dialogs.import.folder")}
        </FileButton>
        {pasted === null && (
          <Button onClick={() => setPasted("")}>
            <ClipboardPaste />
            {t("dialogs.import.paste")}
          </Button>
        )}
      </div>
      {items.length > 0 && (
        <ul className="max-h-72 divide-y divide-border overflow-auto border-y border-border pr-1">
          {/* Files that cannot be used come first, so that nobody misses them in a long list. */}
          {items.toSorted((a, b) => Number(!!b.problem) - Number(!!a.problem)).map((item) => (
            <ItemRow key={item.key} item={item} single={items.length === 1} onRemove={() => remove(item.key)} />
          ))}
        </ul>
      )}
      {pasted !== null && (
        <div className="grid gap-1.5">
          <div className="flex items-center">
            <label htmlFor="import-text" className="flex-1 font-semibold">{t("dialogs.import.text")}</label>
            <Button size="small" variant="ghost" className="-mr-2" aria-label={t("dialogs.import.dropText")} title={t("dialogs.import.dropText")} onClick={() => setPasted(null)}>
              <X />
            </Button>
          </div>
          <Textarea id="import-text" autoFocus rows={7} spellCheck={false} className="font-sans" placeholder={'[White "Morphy, Paul"]\n[Black "Anderssen, Adolf"]\n\n1. e4 e5 2. Nf3 …'} value={pasted} onChange={(e) => setPasted(e.target.value)} />
          {fromText && (fromText.games ? <Pairings games={fromText.first} /> : <p className="text-destructive">{t("dialogs.problem.noPgn")}</p>)}
        </div>
      )}
      <TargetPicker target={target} onChange={setChosen} collections={list} suggestion={suggestion} />
      <label className="flex cursor-pointer items-start gap-2">
        <Checkbox className="mt-0.5" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
        <span className="grid">
          <span className="font-semibold">{t("dialogs.import.skip")}</span>
          <span className="text-muted-foreground">{t("dialogs.import.skipHint")}</span>
        </span>
      </label>
      {(error || collections.error) && <p role="alert" className="text-destructive">{t(error ?? "workspace.offline")}</p>}
    </Dialog>
  );
}
