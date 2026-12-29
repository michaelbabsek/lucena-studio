// Links to the legal pages, where the installation has them. scripts/legal.mjs writes the pages.
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { type Key, useI18n } from "@/lib/i18n";
import { siteConfig } from "@/lib/site-config";

const PAGES = [
  ["imprint", "workspace.legal.imprint"],
  ["privacy", "workspace.legal.privacy"],
  ["terms", "workspace.legal.terms"],
  ["licences", "workspace.legal.licences"],
] as const satisfies [string, Key][];

/** Whether there are legal pages here. */
export function useLegal() {
  const [there, setThere] = useState(false);
  useEffect(() => void siteConfig().then(({ legal }) => setThere(!!legal)).catch(() => undefined), []);
  return there;
}

export function LegalLinks({ className }: { className?: string }) {
  const { t, language } = useI18n();
  if (!useLegal()) return null;
  // The pages exist in German and English.
  const folder = language === "de" ? "de" : "en";
  return (
    <nav aria-label={t("workspace.legal")} className={cn("flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted-foreground", className)}>
      {PAGES.map(([page, label]) => (
        <a key={page} href={`/legal/${folder}/${page}.html`} target="_blank" rel="noopener" className="rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {t(label)}
        </a>
      ))}
    </nav>
  );
}
