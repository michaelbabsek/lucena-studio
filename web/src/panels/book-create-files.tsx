// The files that become repertoires: what is in them, and what each one is called.
import { TriangleAlert } from "lucide-react";
import { type Problem, SourceError, contentOf, expand } from "@/dialogs/import-source";
import type { Side } from "@/lib/book";
import { type BookFile, readBookFile } from "@/lib/book-files";
import type { BookInfo } from "@/lib/books";
import { emptyTree } from "@/lib/game";
import { cn } from "@/lib/cn";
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

/** An empty repertoire is one as well. Moves that nobody can read would be lost without a trace. */
export const usable = ({ moves, unread, problem }: Item) => !problem && (moves > 0 || !unread);

/** A tag, or the result of a game without moves. Other text is no PGN. */
const PGN = /^\s*(\[\w+\s+"|\*\s*$)/m;

/** One item for each PGN, also for those in archives. A file that cannot be read does not stop the others. */
export async function readFiles(files: File[]): Promise<Item[]> {
  const out = new Map<string, Item>();
  for (const [n, file] of files.entries()) {
    try {
      for (const source of await expand(file)) {
        try {
          // Large courses take a moment; between two of them the page can draw.
          await new Promise((resolve) => setTimeout(resolve));
          const pgn = await (await contentOf(source)).text();
          const read = readBookFile(source.name, pgn);
          if (!read.moves && !read.unread && !PGN.test(pgn)) throw new SourceError("noPgn");
          const item = { key: source.key, file: source.name, on: false, ...read };
          out.set(source.key, { ...item, on: usable(item) });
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

/** Why a file cannot be imported, or that its repertoire will be empty. Nothing if there are moves in it. */
export function FileNote({ item, more, className }: { item: Item; more?: string; className?: string }) {
  const { t } = useI18n();
  const { moves, problem, skipped } = item;
  if (moves) return null;
  if (!usable(item)) return <p className={cn("text-destructive", className)}>{t(problem ? `dialogs.problem.${problem}` : "repertoire.book.unreadable")}</p>;
  return (
    <p className={cn("flex gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-warning", className)}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>{[t("repertoire.book.nothing"), skipped > 0 && t("repertoire.book.skipped", { count: skipped }), more].filter(Boolean).join(" ")}</span>
    </p>
  );
}

export function FileRows({ items, known, onChange }: { items: Item[]; known: readonly BookInfo[] | undefined; onChange: (key: string, change: Partial<Item>) => void }) {
  const { t, num } = useI18n();
  return (
    <ul className="grid max-h-[40vh] gap-px overflow-y-auto rounded-md border border-border bg-border">
      {items.map((item) => {
        const { key, file, name, side, moves, on, unread, skipped } = item;
        const notes = [
          isKnown(item, known) && t("repertoire.book.exists"),
          unread > 0 && t("repertoire.book.unread", { count: unread }),
          skipped > 0 && t("repertoire.book.skipped", { count: skipped }),
        ].filter(Boolean);
        return (
          <li key={key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 bg-card px-2.5 py-2">
            <Checkbox aria-label={t("repertoire.book.include", { name: name || file })} checked={on} disabled={!usable(item)} onChange={(e) => onChange(key, { on: e.target.checked })} />
            {usable(item) ? (
              <>
                <Input className="h-7 px-2" aria-label={t("repertoire.book.nameOf", { file })} maxLength={80} value={name} disabled={!on} onChange={(e) => onChange(key, { name: e.target.value })} />
                <Select aria-label={t("repertoire.book.sideOf", { file })} value={side} disabled={!on} onChange={(e) => onChange(key, { side: e.target.value as Side })}>
                  <option value="white">{t("common.white")}</option>
                  <option value="black">{t("common.black")}</option>
                </Select>
                {moves ? (
                  <p className="col-start-2 col-end-4 text-muted-foreground">{[t("repertoire.book.moves.count", { count: num(moves) }), ...notes].join(" · ")}</p>
                ) : (
                  <FileNote item={item} more={isKnown(item, known) ? t("repertoire.book.exists") : undefined} className="col-start-2 col-end-4 justify-self-start" />
                )}
              </>
            ) : (
              <div className="col-start-2 col-end-4 min-w-0">
                <p className="truncate">{file}</p>
                <FileNote item={item} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
