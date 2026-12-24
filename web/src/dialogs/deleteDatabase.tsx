import { Download } from "lucide-react";
import { useState } from "react";
import { download, fail } from "@/lib/actions";
import { api } from "@/lib/api";
import { useCollections } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { notify, openDialog, refresh, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { releaseBoards } from "./import-delete";

export default function DeleteDatabaseDialog({ id, name, games }: { id: number; name: string; games: number }) {
  const { t } = useI18n();
  const { data: collections } = useCollections();
  const [busy, setBusy] = useState(false);
  // Only the games directly in this database go; the caller's number may include databases below it.
  const count = collections?.find((c) => c.id === id)?.games ?? games;
  const below = collections?.filter((c) => c.parent === id) ?? [];
  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteCollection(id);
      const { source, filter } = state.get().selection;
      if (source === "mine" && filter.collection === id) state.set({ selection: { source, filter: {} } });
      openDialog(null);
      refresh();
      notify(t("dialogs.deleteDatabase.done", { name }));
      await releaseBoards();
    } catch (e) {
      setBusy(false);
      fail(e);
    }
  };
  const backup = () => api.exportGames({ source: "mine", filter: { collection: id } }).then((pgn) => download(`${name.replace(/[/\\:]/g, "-")}.pgn`, pgn), fail);
  return (
    <Dialog
      title={t("dialogs.deleteDatabase.title", { name })}
      onClose={() => openDialog(null)}
      footer={
        <>
          {count > 0 && (
            <Button className="mr-auto" onClick={() => void backup()}>
              <Download />
              {t("dialogs.backup")}
            </Button>
          )}
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{t("dialogs.deleteDatabase.action")}</Button>
        </>
      }
    >
      <p>
        {count === 0 ? t("dialogs.deleteDatabase.empty") : count === 1 ? t("dialogs.deleteDatabase.gamesOne") : t("dialogs.deleteDatabase.games", { count })}{" "}
        {count > 0 && t("dialogs.delete.final")}
      </p>
      {below.length > 0 && <p className="text-muted-foreground">{t("dialogs.deleteDatabase.below", { names: below.map((c) => c.name).join(", ") })}</p>}
    </Dialog>
  );
}
