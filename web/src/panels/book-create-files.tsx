// The files that become repertoires: what is in them, and what each one is called.
import { type Problem, SourceError, contentOf, expand } from "@/dialogs/import-source";
import type { Side } from "@/lib/book";
import { type BookFile, readBookFile } from "@/lib/book-files";
import type { BookInfo } from "@/lib/books";
import { emptyTree } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Checkbox, Input, Select } from "@/ui/field";

export interface Item extends BookFile {
  key: string;
  file: string;
  on: boolean;
  problem?: Problem;
}

const broken = (key: string, file: string, e: unknown): Item => ({
  key,
  file,
  name: file,
  side: "white",
  tree: emptyTree(),
  moves: 0,
  skipped: 0,
  unread: 0,
  on: false,
  problem: e instanceof SourceError ? e.problem : "unreadable",
});

/** One item for each PGN, also for those in archives. A file that cannot be read does not stop the others. */
export async function readFiles(files: File[]): Promise<Item[]> {
  const out = new Map<string, Item>();
  for (const [n, file] of files.entries()) {
    try {
      for (const source of await expand(file)) {
        try {
          // Large courses take a moment; between two of them the page can draw.
          await new Promise((resolve) => setTimeout(resolve));
          const read = readBookFile(source.name, await (await contentOf(source)).text());
          out.set(source.key, { key: source.key, file: source.name, on: read.moves > 0, ...read });
        } catch (e) {
          out.set(source.key, broken(source.key, source.name, e));
        }
      }
    } catch (e) {
      out.set(`${n}/${file.name}`, broken(`${n}/${file.name}`, file.name, e));
    }
  }
  return [...out.values()];
}

export const isKnown = ({ name, side }: { name: string; side: Side }, list: readonly BookInfo[] = []) =>
  list.some((b) => b.side === side && b.name.toLowerCase() === name.trim().toLowerCase());

export function FileRows({ items, known, onChange }: { items: Item[]; known: readonly BookInfo[] | undefined; onChange: (key: string, change: Partial<Item>) => void }) {
  const { t, num } = useI18n();
  return (
    <ul className="grid max-h-[40vh] gap-px overflow-y-auto rounded-md border border-border bg-border">
      {items.map((item) => {
        const { key, file, name, side, moves, on, problem, unread, skipped } = item;
        const notes = [
          isKnown(item, known) && t("repertoire.book.exists"),
          unread > 0 && t("repertoire.book.unread", { count: unread }),
          skipped > 0 && t("repertoire.book.skipped", { count: skipped }),
        ].filter(Boolean);
        return (
          <li key={key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 bg-card px-2.5 py-2">
            <Checkbox aria-label={t("repertoire.book.include", { name: name || file })} checked={on} disabled={!moves} onChange={(e) => onChange(key, { on: e.target.checked })} />
            {moves ? (
              <>
                <Input className="h-7 px-2" aria-label={t("repertoire.book.nameOf", { file })} maxLength={80} value={name} disabled={!on} onChange={(e) => onChange(key, { name: e.target.value })} />
                <Select aria-label={t("repertoire.book.sideOf", { file })} value={side} disabled={!on} onChange={(e) => onChange(key, { side: e.target.value as Side })}>
                  <option value="white">{t("common.white")}</option>
                  <option value="black">{t("common.black")}</option>
                </Select>
                <p className="col-start-2 col-end-4 text-muted-foreground">{[t("repertoire.book.moves.count", { count: num(moves) }), ...notes].join(" · ")}</p>
              </>
            ) : (
              <p className="col-start-2 col-end-4 min-w-0">
                <span className="block truncate">{file}</span>
                <span className="text-destructive">{t(problem ? `dialogs.problem.${problem}` : unread ? "repertoire.book.unreadable" : "repertoire.book.nothing")}</span>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
