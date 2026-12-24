import { Download } from "lucide-react";
import { useState } from "react";
import { download, fail } from "@/lib/actions";
import { api } from "@/lib/api";
import { useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { notify, openDialog, refresh } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { releaseBoards } from "./import-delete";
import { scan } from "./import-preview";

const NAMED = 5;

export default function DeleteGamesDialog({ ids }: { ids: number[] }) {
  const { t, num } = useI18n();
  const [busy, setBusy] = useState(false);
  const one = ids.length === 1;
  const named = useRemote(ids.slice(0, NAMED).join(), async () =>
    (await Promise.all(ids.slice(0, NAMED).map((id) => api.pgn("mine", id)))).flatMap((pgn) => scan(pgn).first.slice(0, 1)),
  );
  const remove = async () => {
    setBusy(true);
    try {
      const { changed } = await api.deleteGames(ids);
      openDialog(null);
      refresh();
      notify(changed === 1 ? t("dialogs.deleteGames.doneOne") : t("dialogs.deleteGames.done", { count: changed }));
      await releaseBoards();
    } catch (e) {
      setBusy(false);
      fail(e);
    }
  };
  const backup = () => api.exportGames({ source: "mine", ids }).then((pgn) => download(`${t("dialogs.backup.name")}.pgn`, pgn), fail);
  return (
    <Dialog
      title={one ? t("dialogs.deleteGames.titleOne") : t("dialogs.deleteGames.title", { count: ids.length })}
      description={t("dialogs.delete.final")}
      onClose={() => openDialog(null)}
      footer={
        <>
          <Button className="mr-auto" onClick={() => void backup()}>
            <Download />
            {t("dialogs.backup")}
          </Button>
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button variant="destructive" disabled={busy || !ids.length} onClick={() => void remove()}>
            {one ? t("dialogs.deleteGames.actionOne") : t("dialogs.deleteGames.action", { count: ids.length })}
          </Button>
        </>
      }
    >
      <ul className="grid gap-0.5 border-y border-border py-2">
        {named.data?.map((g, i) => (
          <li key={i} className="flex gap-3">
            <span className="min-w-0 flex-1 truncate font-medium">{`${g.white || "?"} – ${g.black || "?"}`}</span>
            <span className="max-w-[45%] truncate text-muted-foreground">{[g.event, g.year].filter(Boolean).join(", ")}</span>
          </li>
        ))}
        {named.loading && <li className="text-muted-foreground">{t("common.loading")}</li>}
        {ids.length > NAMED && <li className="text-muted-foreground">{t("dialogs.import.andMore", { count: num(ids.length - NAMED) })}</li>}
      </ul>
    </Dialog>
  );
}
