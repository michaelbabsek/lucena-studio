import { Dialog as Base } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Button } from "./button";

interface Props {
  title: string;
  description?: string;
  onClose: () => void;
  footer?: ReactNode;
  wide?: boolean;
  children?: ReactNode;
}

export function Dialog({ title, description, onClose, footer, wide, children }: Props) {
  const { t } = useI18n();
  return (
    <Base.Root open onOpenChange={(open) => !open && onClose()}>
      <Base.Portal>
        <Base.Backdrop className="fixed inset-0 z-[1000] bg-black/45" />
        <Base.Popup className={cn("fixed top-1/2 left-1/2 z-[1001] flex max-h-[86vh] w-[min(94vw,480px)] -translate-1/2 flex-col rounded-xl border border-border bg-card text-card-foreground shadow-2xl outline-none", wide && "w-[min(94vw,680px)]")}>
          <header className="flex items-start gap-3 px-5 pt-4 pb-2">
            <div className="grid flex-1 gap-1">
              <Base.Title className="font-display text-xl leading-tight font-extrabold tracking-tight">{title}</Base.Title>
              {description && <Base.Description className="text-muted-foreground">{description}</Base.Description>}
            </div>
            <Base.Close render={<Button variant="ghost" size="icon" aria-label={t("common.close")} />}>
              <X />
            </Base.Close>
          </header>
          <div className="grid min-h-0 gap-4 overflow-auto px-5 py-2">{children}</div>
          {footer && <footer className="flex justify-end gap-2 px-5 pt-2 pb-4">{footer}</footer>}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}
