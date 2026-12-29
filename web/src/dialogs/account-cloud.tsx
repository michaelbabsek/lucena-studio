import { type ReactNode, useEffect, useState } from "react";
import { cloud, decide, deleteAccount, measure, pending, round, signOut } from "@/cloud/cloud";
import type { Usage } from "@/cloud/remote";
import { useI18n } from "@/lib/i18n";
import { notify, openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { LegalLinks } from "@/workspace/legal";
import { Dialog } from "@/ui/dialog";
import { Problem, useWork } from "./account-work";
import { NewPassword, SignIn } from "./sign-in";

const close = () => openDialog(null);

/** One of several ways, with what it means. */
function Way({ label, hint, ...props }: { label: string; hint: string; name: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="radio" className="mt-0.5 size-3.5 cursor-pointer accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring" {...props} />
      <span className="grid gap-0.5">
        <span className="font-semibold">{label}</span>
        <span className="text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

function Question({ title, description, children, action, danger, disabled, onBack, onDone }: { title: string; description?: string; children?: ReactNode; action: string; danger?: boolean; disabled: boolean; onBack: () => void; onDone: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog
      title={title}
      description={description}
      onClose={onBack}
      footer={
        <>
          <Button onClick={onBack}>{t("common.cancel")}</Button>
          <Button variant={danger ? "destructive" : "default"} disabled={disabled} onClick={onDone}>{action}</Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

function Leave({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  const [remove, setRemove] = useState(false);
  const [unsaved, setUnsaved] = useState(0);
  const { busy, error, run } = useWork();
  useEffect(() => void pending().then(setUnsaved, () => undefined), []);
  const leave = () => run(() => signOut(remove)).then((good) => good && close());
  return (
    <Question title={t("cloud.signOut")} action={t("cloud.signOut")} danger={remove} disabled={busy} onBack={onBack} onDone={() => void leave()}>
      <fieldset className="grid gap-3">
        <legend className="mb-3">{t("cloud.signOutQuestion")}</legend>
        <Way name="data" label={t("cloud.keep")} hint={t("cloud.keepHint")} checked={!remove} onChange={() => setRemove(false)} />
        <Way name="data" label={t("cloud.remove")} hint={t("cloud.removeHint")} checked={remove} onChange={() => setRemove(true)} />
      </fieldset>
      {remove && unsaved > 0 && <p role="alert" className="text-destructive">{t("cloud.unsaved", { count: unsaved })}</p>}
      <Problem error={error} />
    </Question>
  );
}

function Delete({ email, onBack }: { email: string; onBack: () => void }) {
  const { t } = useI18n();
  const { busy, error, run } = useWork();
  const remove = async () => {
    if (!(await run(deleteAccount))) return;
    close();
    notify(t("cloud.deleted"));
  };
  return (
    <Question title={t("cloud.deleteQuestion", { email })} description={t("cloud.deleteEffect")} action={t("cloud.deleteFinal")} danger disabled={busy} onBack={onBack} onDone={() => void remove()}>
      <Problem error={error} />
    </Question>
  );
}

/** The device has data of somebody else. Nothing is exchanged until this is answered. */
function Other({ user, email, pending: waiting }: { user: string; email: string; pending: number }) {
  const { t } = useI18n();
  const [how, setHow] = useState<"replace" | "merge">("replace");
  const { busy, error, run } = useWork();
  const cancel = () => void run(() => signOut(false)).then((good) => good && close());
  return (
    <Dialog
      title={t("cloud.otherTitle")}
      onClose={close}
      footer={
        <>
          <Button disabled={busy} onClick={cancel}>{t("cloud.cancel")}</Button>
          <Button variant={how === "replace" ? "destructive" : "default"} disabled={busy} onClick={() => void run(() => decide(how))}>{t(how === "replace" ? "cloud.replace" : "cloud.merge")}</Button>
        </>
      }
    >
      <fieldset className="grid gap-3">
        <legend className="mb-3">{t("cloud.otherQuestion", { email, user })}</legend>
        <Way name="other" label={t("cloud.replace")} hint={t("cloud.replaceHint", { email })} checked={how === "replace"} onChange={() => setHow("replace")} />
        <Way name="other" label={t("cloud.merge")} hint={t("cloud.mergeHint", { user })} checked={how === "merge"} onChange={() => setHow("merge")} />
      </fieldset>
      {how === "replace" && waiting > 0 && <p role="alert" className="text-destructive">{t("cloud.otherPending", { email, count: waiting })}</p>}
      <Problem error={error} />
    </Dialog>
  );
}

/** How much of the account is used. */
function Room({ bytes, max }: Usage) {
  const { t, language } = useI18n();
  const size = (n: number) => (n / 1e6).toLocaleString(language, { maximumFractionDigits: 1 });
  const text = t("cloud.room", { used: size(bytes), max: size(max) });
  return (
    <div className="grid gap-1.5">
      <p>{text}</p>
      <div role="meter" aria-label={text} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(bytes, max)} className="h-1.5 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (100 * bytes) / max)}%` }} />
      </div>
    </div>
  );
}

function Signed({ email }: { email: string }) {
  const { t, language } = useI18n();
  const { running, moved, last, error, copies, usage } = cloud.use((s) => s);
  useEffect(() => void measure(), []);
  const [asking, setAsking] = useState<"leave" | "delete" | null>(null);
  const back = () => setAsking(null);
  if (asking === "leave") return <Leave onBack={back} />;
  if (asking === "delete") return <Delete email={email} onBack={back} />;
  const time = last && new Date(last).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Dialog
      title={t("cloud.title")}
      description={t("cloud.signedIn", { email })}
      onClose={close}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => setAsking("delete")}>{t("cloud.delete")}</Button>
          <Button onClick={() => setAsking("leave")}>{t("cloud.signOut")}</Button>
          <Button variant="default" disabled={running} onClick={() => void round(true)}>{t("cloud.now")}</Button>
        </>
      }
    >
      <p role="status" className="font-medium">{running ? (moved ? t("cloud.runningItems", { count: moved }) : t("cloud.running")) : time ? t("cloud.last", { time }) : t("cloud.never")}</p>
      {!running && <Problem error={error} />}
      {usage && <Room {...usage} />}
      {copies > 0 && <p>{t("cloud.copies", { count: copies })}</p>}
      <p className="text-muted-foreground">{t("cloud.syncs")} {t("cloud.where")}</p>
      <LegalLinks />
    </Dialog>
  );
}

export default function CloudDialog() {
  const { user, other, recovering } = cloud.use((s) => s);
  if (!user) return <SignIn />;
  if (recovering) return <NewPassword email={user.email} />;
  if (other) return <Other user={user.email} email={other.email} pending={other.pending} />;
  return <Signed email={user.email} />;
}
