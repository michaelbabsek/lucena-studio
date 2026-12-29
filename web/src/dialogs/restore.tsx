import { FolderOpen } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";

/** The games from other accounts are in a file of this name, see `backUp`. */
const isOnline = (file: File) => file.name.startsWith("online");

export default function RestoreDialog(_: object) {
  const { t } = useI18n();
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const restore = async () => {
    setError("");
    setRunning(true);
    for (const file of files) {
      try {
        await api.restore(file, isOnline(file) ? "online" : "mine");
      } catch {
        // An earlier file was fine. Half a backup must not replace anything.
        await api.keepOwn().catch(() => undefined);
        setRunning(false);
        return setError(t("dialogs.restore.failed", { name: file.name }));
      }
    }
    void api.restart();
  };
  return (
    <Dialog
      title={t("dialogs.restore.title")}
      description={t("dialogs.restore.description")}
      onClose={() => openDialog(null)}
      footer={
        <>
          <Button onClick={() => openDialog(null)}>{t("common.cancel")}</Button>
          <Button variant="default" disabled={!files.length || running} onClick={() => void restore()}>{t("dialogs.restore.action")}</Button>
        </>
      }
    >
      <div className="flex min-w-0 items-center gap-3">
        <input ref={picker} type="file" accept=".sqlite" multiple className="hidden" aria-label={t("dialogs.restore.choose")} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        <Button onClick={() => picker.current?.click()}>
          <FolderOpen aria-hidden="true" />
          {t("dialogs.restore.choose")}
        </Button>
        <span className="min-w-0 text-muted-foreground">{files.length ? files.map((f) => f.name).join(", ") : t("dialogs.restore.none")}</span>
      </div>
      {error && <p role="alert" className="mt-3 text-destructive">{error}</p>}
    </Dialog>
  );
}
