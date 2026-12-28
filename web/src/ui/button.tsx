import { type VariantProps, cva } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export const buttonStyles = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-primary bg-primary text-primary-foreground hover:opacity-90",
        outline: "border-border bg-card text-card-foreground hover:bg-muted",
        ghost: "border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
        bar: "border-bar-foreground/40 bg-transparent text-bar-foreground hover:bg-bar-foreground/15 focus-visible:ring-bar-foreground",
        plainBar: "border-transparent bg-transparent text-bar-foreground/85 hover:bg-bar-foreground/15 hover:text-bar-foreground focus-visible:ring-bar-foreground aria-pressed:border-transparent aria-pressed:bg-bar-foreground/15 aria-pressed:text-bar-foreground data-popup-open:bg-bar-foreground/15",
        destructive: "border-destructive bg-destructive text-destructive-foreground hover:opacity-90",
      },
      size: { default: "h-7 px-2.5", large: "h-9 px-4 text-sm", icon: "size-7", small: "h-6 px-2" },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
);

export function Button({ className, variant, size, type = "button", ...props }: ComponentProps<"button"> & VariantProps<typeof buttonStyles>) {
  return <button type={type} className={cn(buttonStyles({ variant, size }), className)} {...props} />;
}
