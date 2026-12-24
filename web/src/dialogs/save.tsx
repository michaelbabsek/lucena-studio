import { useState } from "react";
import { type Collection, api } from "@/lib/api";
import { useCollections } from "@/lib/data";
import { SITE } from "@/panels/play-rules";
import { toPgn } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boardOf, boards, notify, openDialog, refresh } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field, Input, Select } from "@/ui/field";
import { folderFor } from "./save-folder";
import { type GameDetails, detailsOf, headersOf, pgnDate } from "./save-headers";

const NEW = "new";
const close = () => openDialog(null);

/** Folders as a tree, children below their parent. */
function ordered(all: Collection[], parent: number | null = null, depth = 0): { collection: Collection; depth: number }[] {
  return all.filter((c) => c.parent === parent).flatMap((collection) => [{ collection, depth }, ...ordered(all, collection.id, depth + 1)]);
}

export default function SaveDialog({ board }: { board: number }) {
  const { t } = useI18n();
  const [{ tree, stored }] = useState(() => boardOf(board));
  const [details, setDetails] = useState(() => detailsOf(tree));
  const { data } = useCollections();
  const collections = data ?? [];
  // Games against the computer get their own folder, so that they do not mix with real ones.
  const training = tree.headers.Site === SITE;
  const [chosen, setChosen] = useState<string>();
  const [newName, setNewName] = useState(training ? t("play.folder") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = chosen ?? String(folderFor(collections, training) ?? NEW);
  const dateOk = pgnDate(details.Date) !== null;

  const save = async (copy: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const headers = headersOf(tree.headers, details);
      const pgn = toPgn({ ...tree, headers });
      let id = stored;
      if (id !== undefined && !copy) await api.replaceGame(id, pgn);
      else {
        const collection = target === NEW ? (await api.createCollection(newName.trim())).id : Number(target);
        // If saving the game fails now, a second try must not create the folder again.
        setChosen(String(collection));
        id = (await api.createGame(collection, pgn)).id;
      }
      boards.saved(board, id, headers);
      refresh();
      notify(t("board.saving.done"));
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      refresh();
    }
  };

  const field = (name: keyof GameDetails, props: { inputMode?: "numeric"; placeholder?: string; autoFocus?: boolean } = {}) => (
    <Input value={details[name]} maxLength={120} autoComplete="off" onChange={(e) => setDetails({ ...details, [name]: name.endsWith("Elo") ? e.target.value.replace(/\D/g, "").slice(0, 4) : e.target.value })} {...props} />
  );
  const newOk = !!data && (target !== NEW || !!newName.trim());
  const ready = dateOk && !busy;
  return (
    <Dialog
      title={t(stored === undefined ? "board.saving.title" : "board.saving.change")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          {stored !== undefined && (
            <Button disabled={!ready || !newOk} onClick={() => void save(true)}>
              {t("board.saving.copy")}
            </Button>
          )}
          <Button variant="default" disabled={!ready || (stored === undefined && !newOk)} type="submit" form="save-game">
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        id="save-game"
        className="grid gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && (stored !== undefined || newOk)) void save(false);
        }}
      >
        {(["White", "Black"] as const).map((color) => (
          <div key={color} className="grid grid-cols-[1fr_5rem] gap-2">
            <Field label={t(color === "White" ? "common.white" : "common.black")}>{field(color, { placeholder: t("board.saving.name"), autoFocus: color === "White" })}</Field>
            <Field label="Elo">{field(`${color}Elo`, { inputMode: "numeric" })}</Field>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("board.saving.result")}>
            <Select className="h-8" value={details.Result} onChange={(e) => setDetails({ ...details, Result: e.target.value })}>
              <option value="*">{t("board.saving.open")}</option>
              <option value="1-0">1–0</option>
              <option value="1/2-1/2">½–½</option>
              <option value="0-1">0–1</option>
            </Select>
          </Field>
          <Field label={t("board.saving.date")}>
            {field("Date", { placeholder: t("board.saving.dateExample") })}
            {!dateOk && (
              <span role="alert" className="text-destructive">
                {t("board.saving.dateWrong")}
              </span>
            )}
          </Field>
        </div>
        <div className="grid grid-cols-[1fr_5rem] gap-2">
          <Field label={t("board.saving.event")}>{field("Event")}</Field>
          <Field label={t("board.saving.round")}>{field("Round")}</Field>
        </div>
        <Field label={t("board.saving.site")}>{field("Site")}</Field>
        <Field label={t(stored === undefined ? "board.saving.collection" : "board.saving.copyCollection")}>
          <Select className="h-8" value={target} onChange={(e) => setChosen(e.target.value)}>
            {ordered(collections).map(({ collection, depth }) => (
              <option key={collection.id} value={collection.id}>
                {"\u2003".repeat(depth) + collection.name}
              </option>
            ))}
            <option value={NEW}>{t("board.saving.newCollection")}</option>
          </Select>
        </Field>
        {target === NEW && <Input aria-label={t("board.saving.newName")} placeholder={t("board.saving.newName")} value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)} />}
        {error && (
          <p role="alert" className="text-destructive">
            {t("common.failed", { reason: error })}
          </p>
        )}
      </form>
    </Dialog>
  );
}
