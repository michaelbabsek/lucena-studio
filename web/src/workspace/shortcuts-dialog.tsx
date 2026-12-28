import { type Key, useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { type Shortcut, keysOf, overlay, shortcuts, showOverlay } from "./shortcuts";
import { startTour } from "./tour-state";

const groups: [Shortcut["group"], Key][] = [
  ["general", "palette.general"],
  ["game", "palette.onActiveBoard"],
  ["windows", "palette.windows"],
];

/** The overview behind "?". It lists the same table that the key handler uses. */
export function Shortcuts() {
  const { t } = useI18n();
  const open = overlay.use((s) => s.open === "shortcuts");
  if (!open) return null;
  const close = () => showOverlay(null);
  const all: Shortcut[] = Object.values(shortcuts);
  return (
    <Dialog
      title={t("palette.shortcuts")}
      wide
      onClose={close}
      footer={
        <Button
          onClick={() => {
            close();
            startTour();
          }}
        >
          {t("palette.tour")}
        </Button>
      }
    >
      <div className="grid gap-x-10 gap-y-5 pb-1 sm:grid-cols-2">
        {groups.map(([group, label]) => (
          <section key={group} className="last:sm:col-start-2 last:sm:row-span-2 last:sm:row-start-1">
            <h3 className="heading pb-1.5">{t(label)}</h3>
            <dl>
              {all
                .filter((s) => s.group === group)
                .map((s) => (
                  <div key={s.combo} className="flex min-h-8 items-center justify-between gap-4 border-t border-border py-1">
                    <dt>{t(s.label)}</dt>
                    <dd className="flex shrink-0 gap-1">
                      {[...keysOf(s.combo), ...(s.also ? keysOf(s.also) : [])].map((k) => (
                        <kbd key={k} className="min-w-6 rounded border border-border bg-muted px-1.5 text-center font-sans font-medium">
                          {k}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
