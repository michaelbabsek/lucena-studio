import { Menu as Base } from "@base-ui/react/menu";
import type { ReactElement, ReactNode } from "react";

export function Menu({ trigger, children }: { trigger: ReactElement; children: ReactNode }) {
  return (
    <Base.Root>
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner sideOffset={5} align="start" className="z-[900]">
          <Base.Popup className="min-w-48 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl outline-none">{children}</Base.Popup>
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

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Base.Group className="not-first:mt-1 not-first:border-t not-first:border-border not-first:pt-1">
      <Base.GroupLabel className="heading px-2.5 pt-1.5 pb-1">{label}</Base.GroupLabel>
      {children}
    </Base.Group>
  );
}
