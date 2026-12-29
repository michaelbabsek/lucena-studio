import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { cloud, decide, deleteAccount, forgotten, pending, round, setPassword, signIn, signInWith, signOut, signUp } from "@/cloud/cloud";
import { CloudError } from "@/cloud/error";
import type { Provider } from "@/cloud/remote";
import { type Key, useI18n } from "@/lib/i18n";
import { notify, openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Field, Input } from "@/ui/field";

const close = () => openDialog(null);

/** Runs one thing at a time and keeps what went wrong. */
function useWork() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      if (!(e instanceof CloudError)) console.error(e);
      setError(e instanceof CloudError ? e.key : "cloud.error.other");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, forget: () => setError(null) };
}

function Problem({ error }: { error: Key | null }) {
  const { t } = useI18n();
  return error && <p role="alert" className="text-destructive">{t(error)}</p>;
}

const NAMES: Record<Provider, string> = { google: "Google", apple: "Apple", "custom:lichess": "Lichess", "custom:chesscom": "Chess.com" };

type Mode = "in" | "up" | "forgotten";

function SignIn() {
  const { t } = useI18n();
  const providers = cloud.use((s) => s.providers);
  // A link from an e-mail may not have worked.
  const before = cloud.use((s) => s.error);
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const { busy, error, run, forget } = useWork();
  const go = (next: Mode) => {
    setMode(next);
    setMessage("");
    forget();
    cloud.set({ error: null });
  };
  const address = email.trim();
  const ready = /^\S+@\S+$/.test(address) && (mode === "forgotten" || password.length >= (mode === "up" ? 8 : 1));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setMessage("");
    void run(async () => {
      if (mode === "in") await signIn(address, password);
      else if (mode === "up") {
        if (await signUp(address, password)) setMessage(t("cloud.confirm", { email: address }));
      } else {
        await forgotten(address);
        setMessage(t("cloud.sent", { email: address }));
      }
    });
  };
  const action: Record<Mode, Key> = { in: "cloud.signIn", up: "cloud.signUp", forgotten: "cloud.send" };
  return (
    <Dialog
      title={t(mode === "up" ? "cloud.signUp" : "cloud.title")}
      description={t("cloud.about")}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t("common.close")}</Button>
          <Button type="submit" form="cloud" variant="default" disabled={!ready || busy}>{t(action[mode])}</Button>
        </>
      }
    >
      {mode !== "forgotten" && providers.length > 0 && (
        <div className="grid gap-2">
          {providers.map((provider) => (
            <Button key={provider} disabled={busy} onClick={() => void run(() => signInWith(provider))}>{t("cloud.with", { name: NAMES[provider] })}</Button>
          ))}
          <p className="text-center text-muted-foreground">{t("cloud.orEmail")}</p>
        </div>
      )}
      <form id="cloud" className="grid gap-3" onSubmit={submit}>
        <Field label={t("cloud.email")} hint={mode === "forgotten" ? t("cloud.forgottenHint") : undefined}>
          <Input autoFocus type="email" name="email" autoComplete="username" maxLength={250} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {mode !== "forgotten" && (
          <Field label={t("cloud.password")} hint={mode === "up" ? t("cloud.passwordHint") : undefined}>
            <Input type="password" name="password" autoComplete={mode === "up" ? "new-password" : "current-password"} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        <Problem error={error ?? before} />
        {message && <p role="status">{message}</p>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => go(mode === "in" ? "up" : "in")}>{t(mode === "in" ? "cloud.toSignUp" : "cloud.toSignIn")}</Button>
          {mode === "in" && <Button variant="ghost" onClick={() => go("forgotten")}>{t("cloud.toForgotten")}</Button>}
        </div>
        <p className="text-muted-foreground">{t("cloud.where")}</p>
      </form>
    </Dialog>
  );
}

function NewPassword({ email }: { email: string }) {
  const { t } = useI18n();
  const [password, setValue] = useState("");
  const { busy, error, run } = useWork();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length >= 8 && (await run(() => setPassword(password)))) notify(t("cloud.passwordSaved"));
  };
  const leave = () => {
    cloud.set({ recovering: false });
    close();
  };
  return (
    <Dialog
      title={t("cloud.newPassword")}
      description={t("cloud.choose", { email })}
      onClose={leave}
      footer={
        <>
          <Button onClick={leave}>{t("common.cancel")}</Button>
          <Button type="submit" form="cloud" variant="default" disabled={password.length < 8 || busy}>{t("cloud.savePassword")}</Button>
        </>
      }
    >
      <form id="cloud" className="grid gap-3" onSubmit={(e) => void save(e)}>
        <Field label={t("cloud.newPassword")} hint={t("cloud.passwordHint")}>
          <Input autoFocus type="password" autoComplete="new-password" maxLength={72} value={password} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Problem error={error} />
      </form>
    </Dialog>
  );
}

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

function Signed({ email }: { email: string }) {
  const { t, language } = useI18n();
  const { running, moved, last, error, copies } = cloud.use((s) => s);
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
          <Button variant="default" disabled={running} onClick={() => void round()}>{t("cloud.now")}</Button>
        </>
      }
    >
      <p role="status" className="font-medium">{running ? (moved ? t("cloud.runningItems", { count: moved }) : t("cloud.running")) : time ? t("cloud.last", { time }) : t("cloud.never")}</p>
      {!running && <Problem error={error} />}
      {copies > 0 && <p>{t("cloud.copies", { count: copies })}</p>}
      <p className="text-muted-foreground">{t("cloud.syncs")} {t("cloud.where")}</p>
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
