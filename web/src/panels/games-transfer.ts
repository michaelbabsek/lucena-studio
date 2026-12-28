// Everything that takes a set of games somewhere: export, move, copy, drag and drop.
import { addJobs, describe, importPgn, updateJob } from "@/dialogs/jobs";
import { download, fail } from "@/lib/actions";
import { type JobState, api } from "@/lib/api";
import { text } from "@/lib/i18n";
import { notify, refresh } from "@/lib/state";
import { type Query, fetchRefs } from "./games-rows";
import { type Ref, type Selection, countSelected, isSelected } from "./games-selection";

/** A selection together with the list it was made in. */
export interface Batch {
  query: Query;
  selection: Selection;
  total: number;
}

export const batchSize = (b: Batch) => countSelected(b.selection, b.total);

/** Only games of the user can be moved and deleted. */
export function allMine({ query, selection }: Batch): boolean {
  if (!query.who) return query.source === "mine";
  return selection.all ? query.who.every((m) => m.source === "mine") : [...selection.games.values()].every((g) => g.source === "mine");
}

export async function batchRefs({ query, selection, total }: Batch): Promise<Ref[]> {
  if (!selection.all) return [...selection.games.values()];
  return (await fetchRefs(query, 0, total)).filter((g) => isSelected(selection, g));
}
export const batchIds = async (batch: Batch) => (await batchRefs(batch)).map((g) => g.id);

export const exportRefs = (games: Ref[]) => api.exportGames({ refs: games.map(({ source, id }) => [source, id]) });

async function toBlob(batch: Batch): Promise<Blob> {
  const { query, selection } = batch;
  if (!selection.all || selection.games.size) return exportRefs(await batchRefs(batch));
  return api.exportGames(query.who ? { who: query.who, filter: query.filter } : { source: query.source, filter: query.filter });
}

export async function exportBatch(batch: Batch, name: string) {
  try {
    const count = batchSize(batch);
    download(name, await toBlob(batch));
    notify(count === 1 ? text("games.exportedOne", { name }) : text("games.exported", { count, name }));
  } catch (e) {
    fail(e);
  }
}

/** Exports the games and imports them again, as one of the imports that the library and the dialogs show. */
async function copyInto(batch: Batch, collection: number, name: string): Promise<JobState> {
  const id = addJobs([name], collection, "loading")[0] as number;
  try {
    const pgn = await toBlob(batch);
    describe(id, { phase: "running" });
    const result = await importPgn(collection, false, pgn, (now) => updateJob(id, now));
    updateJob(id, { ...result, progress: 1 });
    return result;
  } catch (e) {
    updateJob(id, { done: true, message: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/** Own games move to the folder. As soon as others are among them, all are copied, and the import leaves out what is there. */
export async function transfer(batch: Batch, collection: number, name: string): Promise<boolean> {
  const count = batchSize(batch);
  try {
    if (allMine(batch)) {
      const { changed } = await api.moveGames(await batchIds(batch), collection);
      refresh();
      notify(changed === 1 ? text("games.movedOne", { name }) : text("games.moved", { count: changed, name }));
    } else {
      notify(count === 1 ? text("games.copyingOne", { name }) : text("games.copying", { count, name }));
      const done = await copyInto(batch, collection, name);
      refresh();
      if (done.message) notify(done.message, true);
      else notify(text(!done.imported && done.duplicates ? "games.copiedNone" : done.duplicates ? "games.copiedSome" : "games.copied", { count: done.imported, duplicates: done.duplicates, name }));
    }
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

// Browsers hide the dragged data until the drop. All windows of the app share this module, so the batch can stay here.
const TYPE = "application/x-lucena-games";
let dragged: Batch | null = null;

export function startDrag(e: React.DragEvent, batch: Batch) {
  dragged = batch;
  const count = batchSize(batch);
  e.dataTransfer.setData(TYPE, "");
  e.dataTransfer.effectAllowed = allMine(batch) ? "move" : "copy";
  const { ownerDocument } = e.currentTarget;
  const label = ownerDocument.createElement("div");
  label.textContent = count === 1 ? text("games.oneGame") : text("common.total", { count });
  label.className = "fixed top-0 -left-96 rounded-md bg-primary px-2.5 py-1 font-semibold text-primary-foreground";
  ownerDocument.body.append(label);
  e.dataTransfer.setDragImage(label, -8, -8);
  setTimeout(() => label.remove());
}
export const endDrag = () => {
  dragged = null;
};
export const draggedGames = (e: React.DragEvent) => (e.dataTransfer.types.includes(TYPE) ? dragged : null);
