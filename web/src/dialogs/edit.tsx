import { useState } from "react";
import { api } from "@/lib/api";
import { useRemote } from "@/lib/data";
import { parseGame } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boards, notify, openDialog, refresh } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { GameFields } from "./save-fields";
import { type GameDetails, complete, detailsOf, headersOf, withHeaders } from "./save-headers";

const close = () => openDialog(null);

/** Changes what the headers of an own game say. Its moves are not touched, also not those on a board. */
export default function EditDialog({ id }: { id: number }) {
  const { t } = useI18n();
  const { data: pgn, error: unread } = useRemote(`edit/${id}`, () => api.pgn("mine", id));
  const [changed, setChanged] = useState<GameDetails>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tree = pgn === undefined ? undefined : parseGame(pgn);
  const details = changed ?? (tree && detailsOf(tree));
  const ready = !!details && complete(details) && !busy;
  const failed = error ?? unread?.message;

  const save = async () => {
    if (!ready || !tree || pgn === undefined) return;
    setBusy(true);
    setError(null);
    try {
      const headers = headersOf(tree.headers, details);
      await api.replaceGame(id, withHeaders(pgn, headers));
      boards.described(id, headers);
      refresh();
      notify(t("board.saving.done"));
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("board.saving.edit")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="default" disabled={!ready} type="submit" form="edit-game">
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        id="edit-game"
        className="grid gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {details && <GameFields details={details} onChange={setChanged} />}
        {failed && (
          <p role="alert" className="text-destructive">
            {t("common.failed", { reason: failed })}
          </p>
        )}
      </form>
    </Dialog>
  );
}
