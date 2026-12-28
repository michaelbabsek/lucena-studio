import { Download, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { download, fail } from "@/lib/actions";
import type { Side } from "@/lib/book";
import { type Book, changeBook, deleteBook } from "@/lib/books";
import { toPgn } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/field";
import { fileName } from "./games-filters";

/** Name, colour, export and deletion. */
export function ManageBook({ book, onDone }: { book: Book; onDone: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(book.name);
  const [side, setSide] = useState<Side>(book.side);
  const [sure, setSure] = useState(false);
  const run = (work: Promise<unknown>) => void work.then(onDone, fail);
  const save = (e: FormEvent) => {
    e.preventDefault();
    run(changeBook(book, { name: name.trim(), side }));
  };
  return (
    <form onSubmit={save} className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/60 px-2.5 py-2">
      <Input className="h-7 w-40 flex-1" aria-label={t("repertoire.book.name")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <Select aria-label={t("repertoire.book.side")} value={side} onChange={(e) => setSide(e.target.value as Side)}>
        <option value="white">{t("common.white")}</option>
        <option value="black">{t("common.black")}</option>
      </Select>
      <Button type="submit" disabled={!name.trim() || (name.trim() === book.name && side === book.side)}>
        {t("common.save")}
      </Button>
      <Button onClick={() => download(fileName(book.name), toPgn({ ...book.tree, headers: { Event: book.name, Result: "*" } }))}>
        <Download aria-hidden="true" />
        {t("repertoire.export")}
      </Button>
      <Button variant={sure ? "destructive" : "outline"} onBlur={() => setSure(false)} onClick={() => (sure ? run(deleteBook(book.id)) : setSure(true))}>
        <Trash2 aria-hidden="true" />
        {t(sure ? "repertoire.book.deleteSure" : "common.delete")}
      </Button>
    </form>
  );
}
