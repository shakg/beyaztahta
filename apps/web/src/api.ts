import type { Role } from "./live";

export type LinkRole = "none" | "viewer" | "editor";

export interface User {
  id: string;
  email: string;
  name: string;
}
export interface BoardInfo {
  id: string;
  name: string;
  owner: string;
  role: Role;
  linkRole?: LinkRole;
  members?: { email: string; name: string; role: "viewer" | "editor" }[];
}
export interface Session {
  user: User | null;
  boards?: BoardInfo[];
  /** The board they had open last. */
  last?: string;
  google: boolean;
  dev: boolean;
  /** Whether /about, /privacy and /terms exist. */
  pages: boolean;
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Can’t reach the server. Check your connection.");
  }
  const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) throw new Error(data?.error ?? "The server had a problem. Try again.");
  return data as T;
}
