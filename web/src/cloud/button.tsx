import { CircleUserRound, CloudAlert } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { cloud, startCloud } from "./cloud";

/** The way to the account; not there if this installation has none. */
export function AccountButton() {
  const { t } = useI18n();
  const { host, user, error, other } = cloud.use((s) => s);
  useEffect(() => void startCloud(), []);
  if (!host) return null;
  const attention = !!other || (!!user && !!error);
  const state = attention ? t("cloud.button.attention") : user ? t("cloud.signedIn", { email: user.email }) : t("cloud.button.out");
  return (
    <Button variant="bar" size="icon" aria-label={t("cloud.button")} title={`${t("cloud.button")}: ${state}`} onClick={() => openDialog({ type: "cloud" })}>
      {attention ? <CloudAlert /> : <CircleUserRound />}
    </Button>
  );
}
