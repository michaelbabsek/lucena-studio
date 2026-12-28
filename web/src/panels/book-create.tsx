import { FilePlus2 } from "lucide-react";
import { useRef, useState } from "react";
import { contentOf, expand } from "@/dialogs/import-source";
import { CollectionOptions } from "@/dialogs/import-target";
import { fail } from "@/lib/actions";
import { api } from "@/lib/api";
import { type Side, countMoves, readBook } from "@/lib/book";
import { createBook } from "@/lib/books";
import { cn } from "@/lib/cn";
import { useCollections } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { notify } from "@/lib/state";
import { Button } from "@/ui/button";
import { Field, Input, Select } from "@/ui/field";

type From = "empty" | "file" | "folder";

/** Asks for name and colour, and where the moves come from. `bare` is for a dialog, which has the heading itself. */
export function CreateBook({ first, bare, onDone, onCreated }: { first: boolean; bare?: boolean; onDone: () => void; onCreated?: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [side, setSide] = useState<Side>("white");
  const [from, setFrom] = useState<From>("file");
  const [files, setFiles] = useState<File[]>([]);
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const folders = (useCollections().data ?? []).filter((c) => !c.sample);
  const chosen = folder || String(folders[0]?.id ?? "");

  const content = async (): Promise<string> => {
    if (from === "file") {
      const sources = (await Promise.all(files.map(expand))).flat();
      return (await Promise.all(sources.map(async (s) => (await contentOf(s)).text()))).join("\n\n");
    }
    if (from === "folder") return (await api.exportGames({ source: "mine", filter: { collection: Number(chosen) } })).text();
    return "";
  };
  const create = async () => {
    setBusy(true);
    try {
      const { tree, skipped, unread } = readBook(await content());
      if (from !== "empty" && !tree.children.length) throw new Error(t(unread ? "repertoire.book.unreadable" : "repertoire.book.nothing"));
      await createBook(name.trim(), side, tree);
      const lost = [unread && t("repertoire.book.unread", { count: unread }), skipped && t("repertoire.book.skipped", { count: skipped })].filter(Boolean).join(" ");
      notify(`${t("repertoire.book.created", { count: countMoves(tree.children) })} ${lost}`.trim(), !!lost);
      onDone();
      onCreated?.();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const ready = !!name.trim() && !busy && (from !== "file" || files.length > 0) && (from !== "folder" || !!chosen);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        className={cn("grid gap-4", bare ? "pb-3" : "mx-auto max-w-[460px] px-4 py-5")}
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
          <Select className="h-8" value={from} onChange={(e) => setFrom(e.target.value as From)}>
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
                const list = [...(e.target.files ?? [])];
                setFiles(list);
                if (!name.trim() && list[0]) setName(list[0].name.replace(/\.[^.]+$/, "").slice(0, 80));
              }}
            />
            <Button onClick={() => picker.current?.click()}>
              <FilePlus2 aria-hidden="true" />
              {t("repertoire.book.chooseFiles")}
            </Button>
            <span className="truncate text-muted-foreground">{files.map((f) => f.name).join(", ")}</span>
          </div>
        )}
        {from === "folder" && (
          <Field label={t("repertoire.book.folder")}>
            <Select className="h-8" value={chosen} onChange={(e) => setFolder(e.target.value)}>
              <CollectionOptions collections={folders} />
            </Select>
          </Field>
        )}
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
        <div className="flex gap-2">
          <Button type="submit" variant="default" disabled={!ready}>
            {t(busy ? "repertoire.book.creating" : "repertoire.book.create")}
          </Button>
          {!first && <Button onClick={onDone}>{t("common.cancel")}</Button>}
        </div>
      </form>
    </div>
  );
}
