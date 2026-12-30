import { TENANT, type Person } from "../domain/types.ts";
import type { AccessGate } from "../vendor/gatekeeper/access-gate.ts";
import { sha256Hex } from "../vendor/gatekeeper/audit.ts";

/** Four invented people. IDs are opaque because they are written to the audit log. */
export const PEOPLE: readonly Person[] = [
  { userId: "demo-viewer", name: "Mara Quill", role: "viewer", tenantId: TENANT },
  { userId: "demo-operator", name: "Theo Brandt", role: "operator", tenantId: TENANT },
  { userId: "demo-approver", name: "Ines Varga", role: "approver", tenantId: TENANT },
  { userId: "demo-admin", name: "Sam Okoro", role: "admin", tenantId: TENANT },
];

const COOKIE = "__Host-aow-session";
export const SESSION_SECONDS = 60 * 60;

export interface Session {
  readonly id: string;
  readonly person: Person;
}

export const sessionCookie = (id: string, seconds: number) => `${COOKIE}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;

function readCookie(request: Request): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key === COOKIE && value && /^[0-9a-f]{64}$/.test(value)) return value;
  }
  return null;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Only the hash of an ID is stored, so reading the database gives no usable session. */
export class Sessions {
  readonly #db: D1Database;
  readonly #gate: AccessGate;

  constructor(db: D1Database, gate: AccessGate) {
    this.#db = db;
    this.#gate = gate;
  }

  async start(person: Person): Promise<Session> {
    const id = hex(crypto.getRandomValues(new Uint8Array(32)));
    await this.#db.batch([
      this.#db.prepare(`DELETE FROM sessions WHERE expires_at <= ?1`).bind(Date.now()),
      this.#db.prepare(`INSERT INTO sessions (id_hash, user_id, code_mark, expires_at) VALUES (?1, ?2, ?3, ?4)`)
        .bind(await sha256Hex(id), person.userId, await this.#gate.grantMark(), Date.now() + SESSION_SECONDS * 1000),
    ]);
    return { id, person };
  }

  async read(request: Request): Promise<Session | null> {
    const id = readCookie(request);
    if (!id) return null;
    const row = await this.#db.prepare(`SELECT user_id AS userId, code_mark AS codeMark, expires_at AS expiresAt FROM sessions WHERE id_hash = ?1`)
      .bind(await sha256Hex(id)).first<{ userId: string; codeMark: string; expiresAt: number }>();
    if (!row || row.expiresAt <= Date.now() || !(await this.#gate.isGrantMark(row.codeMark))) return null;
    const person = PEOPLE.find((p) => p.userId === row.userId);
    return person ? { id, person } : null;
  }

  async end({ id }: Session): Promise<void> {
    await this.#db.prepare(`DELETE FROM sessions WHERE id_hash = ?1`).bind(await sha256Hex(id)).run();
  }
}

const csrfKey = (session: Session) =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(session.id), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const CSRF_MESSAGE = new TextEncoder().encode("aow-csrf");

/** Made from the session, so it needs no storage and ends with it. */
export async function csrfToken(session: Session): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", await csrfKey(session), CSRF_MESSAGE)));
}
export async function isCsrfToken(session: Session, given: string | null): Promise<boolean> {
  if (!given || !/^[0-9a-f]{64}$/.test(given)) return false;
  const mac = Uint8Array.from(given.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  // verify() compares in constant time.
  return crypto.subtle.verify("HMAC", await csrfKey(session), mac, CSRF_MESSAGE);
}
