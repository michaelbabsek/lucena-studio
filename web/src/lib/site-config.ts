// What the host of the page says about this installation, /config.json. Asked for once.
import type { Config } from "@/cloud/remote";

export interface SiteConfig {
  supabase?: Config;
  /** There are legal pages, because this installation is open to others. */
  legal?: boolean;
}

let asked: Promise<SiteConfig> | undefined;
export const siteConfig = () =>
  (asked ??= fetch("/config.json").then(
    (response): SiteConfig | Promise<SiteConfig> => (response.ok ? response.json() : {}),
    (): SiteConfig => ({}),
  ));
