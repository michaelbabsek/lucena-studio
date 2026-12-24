import { Menu as Base } from "@base-ui/react/menu";
import type { ReactElement, ReactNode } from "react";

export function Menu({ trigger, children }: { trigger: ReactElement; children: ReactNode }) {
  return (
    <Base.Root>
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner sideOffset={5} align="start" collisionPadding={8} className="z-[900]">
          <Base.Popup className="max-h-(--available-height) min-w-48 origin-(--transform-origin) overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl outline-none transition-[opacity,scale] duration-100 data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0">
            {children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

export function MenuItem({ children, hint, ...props }: Omit<Base.Item.Props, "className"> & { hint?: string }) {
  return (
    <Base.Item className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none data-disabled:opacity-45 data-highlighted:bg-muted [&_svg]:size-3.5 [&_svg]:text-muted-foreground" {...props}>
      {children}
      {hint && <span className="ml-auto pl-6 text-muted-foreground">{hint}</span>}
    </Base.Item>
  );
}

// A line above, and one below when single items follow instead of another group.
const group =
  "border-border not-first:mt-1 not-first:border-t not-first:pt-1 not-last:[&:not(:has(+[role=group]))]:mb-1 not-last:[&:not(:has(+[role=group]))]:border-b not-last:[&:not(:has(+[role=group]))]:pb-1";

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Base.Group className={group}>
      <Base.GroupLabel className="heading px-2.5 pt-1.5 pb-1">{label}</Base.GroupLabel>
      {children}
    </Base.Group>
  );
}

/** A row of icons for variants of the same action. */
export function MenuButtons({ label, buttons }: { label: string; buttons: { label: string; icon: ReactNode; run: () => void }[] }) {
  return (
    <Base.Group className={group}>
      <Base.GroupLabel className="heading px-2.5 pt-1.5 pb-1">{label}</Base.GroupLabel>
      <div className="flex px-1">
        {buttons.map((b) => (
          <Base.Item
            key={b.label}
            aria-label={b.label}
            title={b.label}
            onClick={b.run}
            className="grid h-8 flex-1 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none data-highlighted:bg-muted data-highlighted:text-foreground [&_svg]:size-4"
          >
            {b.icon}
          </Base.Item>
        ))}
      </div>
    </Base.Group>
  );
}
