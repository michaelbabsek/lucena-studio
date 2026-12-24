import { ChevronDown, Moon, Plus, Search, Sun, SunMoon } from "lucide-react";
import { useState } from "react";
import { Lockup } from "@/brand/logo";
import { copyFen, copyPgn, download, fail, newGame } from "@/lib/actions";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEngines } from "@/lib/data";
import { type Key, languages, useI18n } from "@/lib/i18n";
import { openDialog, state } from "@/lib/state";
import { addable } from "@/panels/registry";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Dialog } from "@/ui/dialog";
import { Field, Input } from "@/ui/field";
import { Menu, MenuGroup, MenuItem } from "@/ui/menu";
import { openPanel, view } from "./dock";
import { togglePalette } from "./palette";
import { type Theme, addLayout, changeLanguage, deleteLayout, layoutName, openLayout, renameLayout, resetLayout, saveLayout, session, setTheme } from "./session";

const mac = /Mac/.test(navigator.userAgent);
export const ALT = mac ? "⌥" : "Alt+";
export const MOD = mac ? "⌘" : "Ctrl+";

function NameDialog({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(initial);
  const save = () => {
    if (!name.trim()) return;
    onSave(name.trim());
    onClose();
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="default" disabled={!name.trim()} onClick={save}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field label={t("workspace.layoutName")}>
        <Input autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      </Field>
    </Dialog>
  );
}

function Layouts() {
  const { t } = useI18n();
  const layouts = session.use((s) => s.layouts);
  const active = session.use((s) => s.active);
  const page = view.use((s) => s.page);
  const [naming, setNaming] = useState<{ id?: string; name: string } | null>(null);
  const layout = layouts.find((l) => l.id === active);
  return (
    <nav aria-label={t("workspace.layouts")} className="flex min-w-0 items-center gap-0.5 rounded-lg border border-bar-foreground/25 bg-bar-foreground/10 p-0.5">
      <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {layouts.map((l, i) => {
          const current = l.id === active && page === "workspace";
          return (
            <button
              key={l.id}
              type="button"
              aria-current={current ? "page" : undefined}
              onClick={() => openLayout(l.id)}
              onDoubleClick={() => setNaming({ id: l.id, name: layoutName(l, t) })}
              className={cn(
                "flex h-6.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 font-medium whitespace-nowrap text-bar-foreground outline-none hover:bg-bar-foreground/15 focus-visible:ring-2 focus-visible:ring-bar-foreground",
                current && "bg-[#f3ecdf] text-[#59000a] hover:bg-[#f3ecdf]",
              )}
            >
              {layoutName(l, t)}
              {current && l.working ? (
                <span className="text-[11px] opacity-70">{t("workspace.edited")}</span>
              ) : (
                i < 9 && <span className="text-[11px] opacity-60 max-xl:hidden">{ALT + (i + 1)}</span>
              )}
            </button>
          );
        })}
      </div>
      <Menu
        trigger={
          <Button variant="plainBar" size="icon" className="size-6.5" aria-label={t("workspace.layouts")}>
            <Plus />
          </Button>
        }
      >
        <MenuItem onClick={() => setNaming({ name: t("workspace.untitled", { number: layouts.length + 1 }) })}>{t("workspace.newLayout")}</MenuItem>
        <MenuItem disabled={!layout?.working} onClick={saveLayout}>
          {t("workspace.saveLayout")}
        </MenuItem>
        <MenuItem disabled={!layout?.working} onClick={resetLayout}>
          {t("workspace.resetLayout")}
        </MenuItem>
        {layout && <MenuItem onClick={() => setNaming({ id: layout.id, name: layoutName(layout, t) })}>{t("workspace.renameLayout")}</MenuItem>}
        <MenuItem disabled={layouts.length < 2} onClick={() => deleteLayout(active)}>
          {t("workspace.deleteLayout")}
        </MenuItem>
      </Menu>
      {naming && (
        <NameDialog
          title={t(naming.id ? "workspace.renameLayout" : "workspace.newLayout")}
          initial={naming.name}
          onClose={() => setNaming(null)}
          onSave={(name) => (naming.id ? renameLayout(naming.id, name) : addLayout(name))}
        />
      )}
    </nav>
  );
}

const themes: [Theme, Key, typeof Sun][] = [
  ["light", "workspace.light", Sun],
  ["dark", "workspace.dark", Moon],
  ["system", "workspace.system", SunMoon],
];

const exportMine = async () => {
  try {
    download("my-games.pgn", await api.exportGames({ source: "mine", filter: {} }));
  } catch (e) {
    fail(e);
  }
};

const menu = (label: string) => (
  <Button variant="plainBar" className="px-2">
    {label}
  </Button>
);

export function Bar() {
  const { t } = useI18n();
  const engines = useEngines().data ?? [];
  const detached = view.use((s) => s.detached);
  const theme = session.use((s) => s.theme);
  const language = useI18n().language;
  const edited = session.use((s) => !!s.layouts.find((l) => l.id === s.active)?.working);
  const page = view.use((s) => s.page);
  const board = () => state.get().active;
  return (
    <header className="flex h-11 shrink-0 items-center gap-3 px-3 text-bar-foreground">
      <button type="button" aria-label={t("workspace.home")} onClick={() => view.set({ page: "home" })} className="cursor-pointer rounded-md px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-bar-foreground">
        <Lockup />
      </button>
      <div className="flex">
        <Menu trigger={menu(t("workspace.file"))}>
          <MenuItem onClick={() => openDialog({ type: "import" })}>{t("workspace.import")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "account" })}>{t("workspace.account")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "database" })}>{t("workspace.newDatabase")}</MenuItem>
          <MenuItem onClick={() => void exportMine()}>{t("workspace.exportMine")}</MenuItem>
        </Menu>
        <Menu trigger={menu(t("workspace.game"))}>
          <MenuItem onClick={() => newGame()}>{t("workspace.newGame")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "setup", board: board() })}>{t("workspace.setup")}</MenuItem>
          <MenuItem hint={`${MOD}S`} onClick={() => openDialog({ type: "save", board: board() })}>
            {t("workspace.saveGame")}
          </MenuItem>
          <MenuItem onClick={() => void copyPgn(board())}>{t("workspace.copyPgn")}</MenuItem>
          <MenuItem onClick={() => void copyFen(board())}>{t("workspace.copyFen")}</MenuItem>
        </Menu>
        <Menu trigger={menu(t("workspace.window"))}>
          <MenuGroup label={t("workspace.appearance")}>
            {themes.map(([id, label, Icon]) => (
              <MenuItem key={id} hint={theme === id ? "✓" : undefined} onClick={() => setTheme(id)}>
                <Icon />
                {t(label)}
              </MenuItem>
            ))}
          </MenuGroup>
          <MenuGroup label={t("workspace.languages")}>
            {Object.entries(languages).map(([code, texts]) => (
              <MenuItem key={code} hint={language === code ? "✓" : undefined} onClick={() => changeLanguage(code)}>
                {texts["common.language"]}
              </MenuItem>
            ))}
          </MenuGroup>
        </Menu>
      </div>
      <Layouts />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {detached > 0 && <span className="text-bar-foreground/75 max-lg:hidden">{t("workspace.detached", { count: detached })}</span>}
        <Button variant="bar" onClick={() => togglePalette(true)} aria-label={t("workspace.search")} title={t("workspace.search")}>
          <Search />
          <span className="text-[11px] opacity-70">{MOD}K</span>
        </Button>
        <Menu
          trigger={
            <Button variant="bar" className="max-md:hidden">
              {t("workspace.add")}
              <ChevronDown />
            </Button>
          }
        >
          <MenuGroup label={t("workspace.engines")}>
            <div className="max-h-56 overflow-auto">
              {engines.map((e) => (
                <MenuItem key={e.id} onClick={() => openPanel("engine", { engine: e.id, running: true, ...(e.kind === "search" && { depth: 24, threads: 2, lines: 3 }) })}>
                  <Chip kind={e.family} />
                  {e.name}
                </MenuItem>
              ))}
            </div>
          </MenuGroup>
          <MenuGroup label={t("workspace.windows")}>
            {addable.map((kind) => (
              <MenuItem key={kind} onClick={() => openPanel(kind, kind === "explorer" || kind === "atlas" ? { source: "broadcasts" } : {})}>
                {t(`workspace.kind.${kind}` as Key)}
              </MenuItem>
            ))}
          </MenuGroup>
        </Menu>
        {edited && page === "workspace" && (
          <Button variant="bar" className="max-lg:hidden" onClick={saveLayout}>
            {t("workspace.saveLayout")}
          </Button>
        )}
      </div>
    </header>
  );
}
