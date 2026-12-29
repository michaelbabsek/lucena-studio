// Types of site.mjs for web/vite.config.ts.
import type { IncomingMessage, ServerResponse } from "node:http";

export interface Config {
  supabase?: { url: string; key: string; providers?: string[] };
  /** Who runs an installation that is open to others. */
  legal?: { name: string; address: string; email: string; source: string; phone?: string; vat?: string; business?: string };
}
export interface Options {
  web?: string;
  data?: string;
  config: Config;
  fixed: Record<string, string>;
}
/** Without `providers`, signing in goes by e-mail only. */
export function settings(environment?: Record<string, string | undefined>): Config;
export function headers(config: Config, options?: { development?: boolean }): Record<string, string>;
export function answer(request: IncomingMessage, response: ServerResponse, options: Options): boolean;
export function local(request: IncomingMessage): boolean;
export function host(options: Options): (request: IncomingMessage, response: ServerResponse) => void;
