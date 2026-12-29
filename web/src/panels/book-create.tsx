import { FilePlus2 } from "lucide-react";
import { useRef, useState } from "react";
import { CollectionOptions } from "@/dialogs/import-target";
import { fail } from "@/lib/actions";
import { api } from "@/lib/api";
import { type Side, countMoves, mergeTrees, readBook } from "@/lib/book";
import { createBook, createBooks, useBooks } from "@/lib/books";
import { cn } from "@/lib/cn";
import { useCollections } from "@/lib/data";
import { emptyTree } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { notify } from "@/lib/state";
import { Button } from "@/ui/button";
import { Field, Input, Select } from "@/ui/field";
import { FileNote, FileRows, type Item, isKnown, readFiles, usable } from "./book-create-files";

type From = "empty" | "file" | "folder";

/** Asks for name and colour, and where the moves come from. `bare` is for a dialog, which has the heading itself. */
export function CreateBook({ first, bare, onDone, onCreated }: { first: boolean; bare?: boolean; onDone: () => void; onCreated?: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [side, setSide] = useState<Side>("white");
  const [from, setFrom] = useState<From>("file");
  const [files, setFiles] = useState<File[]>([]);
  /** What is in the files; missing while they are read. */
  const [items, setItems] = useState<Item[]>();
  /** Each file becomes a repertoire of its own. */
  const [each, setEach] = useState(true);
  const { list } = useBooks();
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const latest = useRef<File[]>(null);
  const folders = (useCollections().data ?? []).filter((c) => !c.sample);
  const chosen = folder || String(folders[0]?.id ?? "");

  const choose = async (picked: File[]) => {
    if (!picked.length) return;
    latest.current = picked;
    setFiles(picked);
    setItems(undefined);
    const found = await readFiles(picked);
    // Others may have been chosen meanwhile.
    if (latest.current !== picked) return;
    // What is there already is not imported twice, unless the user wants it.
    setItems(found.map((item) => ({ ...item, on: item.on && !isKnown(item, list) })));
    const [one] = found;
    if (!one) return;
    setName((now) => (now.trim() ? now : found.length > 1 ? picked[0]!.name.replace(/\.[^.]+$/, "").slice(0, 80) : one.name));
    if (found.length === 1) setSide(one.side);
  };
  const several = from === "file" && !!items && items.length > 1;
  const many = several && each;
  const wanted = many ? items.filter((item) => item.on && item.name.trim()) : [];

  const content = async () => {
    if (from === "folder") return readBook(await (await api.exportGames({ source: "mine", filter: { collection: Number(chosen) } })).text());
    const read = from === "file" ? (items ?? []) : [];
    if (read.length === 1 && read[0]?.problem) throw new Error(t(`dialogs.problem.${read[0].problem}`));
    const sum = (key: "skipped" | "unread") => read.reduce((n, item) => n + item[key], 0);
    return { tree: read.map((item) => item.tree).reduce(mergeTrees, emptyTree()), skipped: sum("skipped"), unread: sum("unread") };
  };
  const createMany = async () => {
    const failed = await createBooks(wanted.map((item) => ({ name: item.name.trim(), side: item.side, tree: item.tree })));
    const count = wanted.length - failed.length;
    notify([count && t("repertoire.book.createdMany", { count }), failed.length && t("repertoire.book.failed", { names: failed.join(", ") })].filter(Boolean).join(" "), failed.length > 0);
    return count > 0;
  };
  const create = async () => {
    setBusy(true);
    try {
      if (many) {
        if (!(await createMany())) return;
        onDone();
        onCreated?.();
        return;
      }
      const { tree, skipped, unread } = await content();
      const moves = countMoves(tree.children);
      if (!moves && unread) throw new Error(t("repertoire.book.unreadable"));
      await createBook(name.trim(), side, tree);
      const lost = [unread && t("repertoire.book.unread", { count: unread }), skipped && t("repertoire.book.skipped", { count: skipped })].filter(Boolean).join(" ");
      notify(`${t("repertoire.book.created", { count: moves })} ${lost}`.trim(), !!lost);
      onDone();
      onCreated?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const ready = !busy && (many ? wanted.length > 0 : !!name.trim()) && (from !== "file" || !!items?.some(usable)) && (from !== "folder" || !!chosen);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", bare ? "pb-3" : "mx-auto max-w-[460px] px-4 py-5")}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void create();
        }}
      >
        {!bare && (
          <div className="grid gap-1.5">
            <h2 className="font-display text-xl leading-tight font-bold tracking-tight">{t(first ? "repertoire.book.firstTitle" : "repertoire.book.new")}</h2>
            <p className="text-muted-foreground">{t("repertoire.book.intro")}</p>
          </div>
        )}
        <Field label={t("repertoire.book.from")}>
          <Select className="h-8 w-full min-w-0" value={from} onChange={(e) => setFrom(e.target.value as From)}>
            {(["file", "folder", "empty"] as const).map((f) => (
              <option key={f} value={f}>
                {t(`repertoire.book.from.${f}`)}
              </option>
            ))}
          </Select>
        </Field>
        {from === "file" && (
          <div className="flex min-w-0 items-center gap-2">
            <input
              ref={picker}
              type="file"
              accept=".pgn,.zip,.gz"
              multiple
              className="hidden"
              aria-label={t("repertoire.book.chooseFiles")}
              onChange={(e) => {
                void choose([...(e.target.files ?? [])]);
                // The same files can be chosen again.
                e.target.value = "";
              }}
            />
            <Button onClick={() => picker.current?.click()}>
              <FilePlus2 aria-hidden="true" />
              {t("repertoire.book.chooseFiles")}
            </Button>
            <span className="truncate text-muted-foreground">{files.map((f) => f.name).join(", ")}</span>
          </div>
        )}
        {from === "file" && files.length > 0 && !items && <p role="status">{t("repertoire.book.reading")}</p>}
        {several && (
          <Field label={t("repertoire.book.each")}>
            <Select className="h-8 w-full min-w-0" value={each ? "own" : "one"} onChange={(e) => setEach(e.target.value === "own")}>
              <option value="own">{t("repertoire.book.each.own")}</option>
              <option value="one">{t("repertoire.book.each.one")}</option>
            </Select>
          </Field>
        )}
        {many && <FileRows items={items} known={list} onChange={(key, change) => setItems((all) => all?.map((item) => (item.key === key ? { ...item, ...change } : item)))} />}
        {from === "file" && items?.length === 1 && <FileNote item={items[0]!} className="-mt-2" />}
        {from === "folder" && (
          <Field label={t("repertoire.book.folder")}>
            <Select className="h-8 w-full min-w-0" value={chosen} onChange={(e) => setFolder(e.target.value)}>
              <CollectionOptions collections={folders} />
            </Select>
          </Field>
        )}
        {!many && (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Field label={t("repertoire.book.name")}>
              <Input value={name} maxLength={80} placeholder={t("repertoire.book.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t("repertoire.book.side")}>
              <Select className="h-8" value={side} onChange={(e) => setSide(e.target.value as Side)}>
                <option value="white">{t("common.white")}</option>
                <option value="black">{t("common.black")}</option>
              </Select>
            </Field>
          </div>
        )}
        <div className="flex gap-2">
          <Button type="submit" variant="default" disabled={!ready}>
            {busy ? t("repertoire.book.creating") : wanted.length > 1 ? t("repertoire.book.createMany", { count: wanted.length }) : t("repertoire.book.create")}
          </Button>
          {!first && <Button onClick={onDone}>{t("common.cancel")}</Button>}
        </div>
      </form>
    </div>
  );
}
