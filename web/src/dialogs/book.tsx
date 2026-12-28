import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { CreateBook } from "@/panels/book-create";
import { showBook } from "@/panels/book-open";
import { Dialog } from "@/ui/dialog";

export default function BookDialog() {
  const { t } = useI18n();
  const close = () => openDialog(null);
  return (
    <Dialog title={t("repertoire.book.new")} description={t("repertoire.book.intro")} onClose={close}>
      <CreateBook bare first={false} onDone={close} onCreated={showBook} />
    </Dialog>
  );
}
