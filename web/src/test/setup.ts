// Tests have no worker with the storage. They answer its questions by a `fetch` and a `WebSocket` of their own.
import { vi } from "vitest";

vi.mock("@/lib/backend", () => ({
  backend: (path: string, init?: RequestInit) => fetch(path, init),
  connect: (path: string) => new WebSocket(path),
  replaced: () => false,
  references: { loading: () => [], subscribe: () => () => undefined },
}));
