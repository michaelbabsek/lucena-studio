import { Dialog as Base } from "@base-ui/react/dialog";
import { ArrowLeft, Eye, EyeOff, LoaderCircle, MailCheck, X } from "lucide-react";
import { type ComponentProps, type FormEvent, type ReactNode, useId, useState } from "react";
import { Lockup } from "@/brand/logo";
import { PROVIDERS } from "@/brand/providers";
import { cloud, forgotten, setPassword, signIn, signInWith, signUp } from "@/cloud/cloud";
import { type Key, useI18n } from "@/lib/i18n";
import { notify, openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { Input } from "@/ui/field";
import { LegalLinks, useLegal } from "@/workspace/legal";
import { Problem, useWork } from "./account-work";

const close = () => openDialog(null);

/** The way in looks like a page of its own: the wordmark, one column, one main button. */
function Frame({ title, about, onClose, children }: { title: string; about?: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Base.Root open onOpenChange={(open) => !open && onClose()}>
      <Base.Portal>
        <Base.Backdrop className="fixed inset-0 z-[1000] bg-black/55 backdrop-blur-[2px]" />
        <Base.Popup className="fixed top-1/2 left-1/2 z-[1001] max-h-[94vh] w-[min(94vw,420px)] -translate-1/2 overflow-auto rounded-2xl border border-border bg-card px-9 pt-9 pb-7 text-sm text-card-foreground shadow-2xl outline-none max-sm:px-6">
          <Base.Close className="absolute top-3 right-3" render={<Button variant="ghost" size="icon" aria-label={t("common.close")} />}>
            <X />
          </Base.Close>
          <header className="mb-6 grid justify-items-center gap-1.5 text-center">
            <div className="mb-4"><Lockup /></div>
            <Base.Title className="font-display text-2xl leading-tight font-extrabold tracking-tight">{title}</Base.Title>
            {about && <Base.Description className="text-balance text-muted-foreground">{about}</Base.Description>}
          </header>
          {children}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

const FIELD = "h-10 rounded-lg px-3 text-sm";

function Email(props: ComponentProps<"input">) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-semibold">{t("cloud.email")}</label>
      <Input id={id} type="email" name="email" autoComplete="username" maxLength={250} className={FIELD} {...props} />
    </div>
  );
}

/** `beside` stands at the right of the label. */
function Password({ label, hint, beside, ...props }: ComponentProps<"input"> & { label: string; hint?: string; beside?: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="font-semibold">{label}</label>
        {beside}
      </div>
      <div className="relative">
        <Input id={id} type={shown ? "text" : "password"} name="password" maxLength={72} aria-describedby={hint && `${id}-hint`} className={`${FIELD} pr-10`} {...props} />
        <Button variant="ghost" size="icon" className="absolute top-1.5 right-1.5" aria-label={t(shown ? "cloud.hide" : "cloud.show")} title={t(shown ? "cloud.hide" : "cloud.show")} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff /> : <Eye />}
        </Button>
      </div>
      {hint && <p id={`${id}-hint`} className="text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Submit({ busy, disabled, children }: { busy: boolean; disabled: boolean; children: ReactNode }) {
  return (
    <Button type="submit" variant="default" className="h-10 w-full rounded-lg text-sm font-semibold" disabled={disabled || busy}>
      {busy && <LoaderCircle className="animate-spin" />}
      {children}
    </Button>
  );
}

function Link({ className = "", ...props }: ComponentProps<"button">) {
  return <button type="button" className={`cursor-pointer rounded font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring ${className}`} {...props} />;
}

type Mode = "in" | "up" | "forgotten";
const TITLE: Record<Mode, Key> = { in: "cloud.welcome", up: "cloud.signUp", forgotten: "cloud.toForgotten" };
const ABOUT: Record<Mode, Key> = { in: "cloud.about", up: "cloud.about", forgotten: "cloud.forgottenHint" };
const ACTION: Record<Mode, Key> = { in: "cloud.signIn", up: "cloud.signUp", forgotten: "cloud.send" };

export function SignIn() {
  const { t } = useI18n();
  const legal = useLegal();
  const { providers, email: byEmail } = cloud.use((s) => s);
  // A link from an e-mail may not have worked.
  const before = cloud.use((s) => s.error);
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setValue] = useState("");
  /** What the e-mail that was sent is about. */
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
  const back = (
    <Link className="inline-flex items-center gap-1.5 justify-self-center" onClick={() => go("in")}>
      <ArrowLeft className="size-3.5" />
      {t("cloud.back")}
    </Link>
  );
  if (message)
    return (
      <Frame title={t("cloud.look")} onClose={close}>
        <div className="grid justify-items-center gap-5 text-center">
          <MailCheck className="size-10 text-muted-foreground" strokeWidth={1.5} />
          <p role="status" className="break-words">{message}</p>
          {back}
        </div>
      </Frame>
    );
  return (
    <Frame title={t(TITLE[mode])} about={t(ABOUT[mode])} onClose={close}>
      <div className="grid gap-5">
        {mode !== "forgotten" && providers.length > 0 && (
          <>
            <div className="grid gap-2.5">
              {providers.map((provider) => {
                const { name, Icon } = PROVIDERS[provider];
                return (
                  <Button key={provider} className="h-10 w-full gap-2.5 rounded-lg text-sm [&_svg]:size-[18px]" disabled={busy} onClick={() => void run(() => signInWith(provider))}>
                    {Icon && <Icon />}
                    {t("cloud.with", { name })}
                  </Button>
                );
              })}
            </div>
            {byEmail && <div className="flex items-center gap-3 text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">{t("cloud.or")}</div>}
          </>
        )}
        {!byEmail && (
          <>
            <Problem error={error ?? before} />
            <p className="text-center text-muted-foreground">{t("cloud.firstTime")}</p>
          </>
        )}
        {byEmail && <form className="grid gap-4" onSubmit={submit}>
          <Email autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          {mode !== "forgotten" && (
            <Password
              label={t("cloud.password")}
              hint={mode === "up" ? t("cloud.passwordHint") : undefined}
              beside={mode === "in" && <Link className="font-normal text-muted-foreground" onClick={() => go("forgotten")}>{t("cloud.toForgotten")}</Link>}
              autoComplete={mode === "up" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          <Problem error={error ?? before} />
          <Submit busy={busy} disabled={!ready}>{t(ACTION[mode])}</Submit>
        </form>}
        {byEmail && (mode === "forgotten" ? back : (
          <p className="text-center text-muted-foreground">
            {t(mode === "in" ? "cloud.noAccount" : "cloud.hasAccount")}{" "}
            <Link className="text-card-foreground" onClick={() => go(mode === "in" ? "up" : "in")}>{t(mode === "in" ? "cloud.toSignUp" : "cloud.toSignIn")}</Link>
          </p>
        ))}
        {mode !== "forgotten" && <p className="border-t border-border pt-4 text-center text-xs text-balance text-muted-foreground">{t("cloud.optional")}{legal && ` ${t("cloud.agree")}`}</p>}
        <LegalLinks className="-mt-2 justify-center" />
      </div>
    </Frame>
  );
}

export function NewPassword({ email }: { email: string }) {
  const { t } = useI18n();
  const [password, setValue] = useState("");
  const { busy, error, run } = useWork();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length >= 8 && !busy && (await run(() => setPassword(password)))) notify(t("cloud.passwordSaved"));
  };
  const leave = () => {
    cloud.set({ recovering: false });
    close();
  };
  return (
    <Frame title={t("cloud.newPassword")} about={t("cloud.choose", { email })} onClose={leave}>
      <form className="grid gap-4" onSubmit={(e) => void save(e)}>
        {/* Password managers save the new password for this address. */}
        <input type="text" name="email" autoComplete="username" value={email} readOnly hidden />
        <Password label={t("cloud.newPassword")} hint={t("cloud.passwordHint")} autoFocus autoComplete="new-password" value={password} onChange={(e) => setValue(e.target.value)} />
        <Problem error={error} />
        <Submit busy={busy} disabled={password.length < 8}>{t("cloud.savePassword")}</Submit>
      </form>
    </Frame>
  );
}
