/** A small API client for the scripts. It keeps the session in memory and prints no secret. */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { patientFetch } from "./patient-fetch.mjs";

export const isLocal = (base: string) => ["localhost", "127.0.0.1"].includes(new URL(base).hostname);

/** The code for a local server, or the one saved outside the repository for the live one. */
export function accessCode(base: string): string {
  if (isLocal(base)) return /DEMO_ACCESS_CODE="([^"]+)"/.exec(readFileSync(".dev.vars", "utf8"))![1]!;
  const saved = path.join(homedir(), ".agent-ops-workbench", "demo-access-code.txt");
  if (!existsSync(saved)) throw new Error("There is no saved access code on this computer");
  return readFileSync(saved, "utf8").trim();
}

export interface Answer { status: number; body: any; headers: Headers }
export class ApiClient {
  readonly base: string;
  cookie = "";
  csrf = "";
  /** Only a local server believes this. Cloudflare replaces it. */
  ip: string | null = null;
  constructor(base: string) {
    this.base = new URL(base).origin;
  }

  async send(method: string, route: string, body?: unknown, more: Record<string, string | null> = {}): Promise<Answer> {
    for (;;) {
      const headers: Record<string, string> = {};
      if (this.cookie) headers["Cookie"] = this.cookie;
      if (this.ip) headers["CF-Connecting-IP"] = this.ip;
      if (method !== "GET") Object.assign(headers, { Origin: this.base, "Content-Type": "application/json", "X-CSRF-Token": this.csrf });
      for (const [key, value] of Object.entries(more)) value === null ? delete headers[key] : (headers[key] = value);
      const response: Response = await patientFetch(`${this.base}/api/${route}`, { method, headers, ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }) });
      const wait = Number(response.headers.get("Retry-After") ?? 0);
      // The general limit is approximate, so a script waits. The one for access codes is a result.
      if (response.status === 429 && route !== "session") {
        await new Promise((resolve) => setTimeout(resolve, (wait + 1) * 1000));
        continue;
      }
      const cookie = response.headers.get("Set-Cookie");
      if (cookie) this.cookie = cookie.split(";")[0]!;
      const data = (await response.json().catch(() => null)) as any;
      if (data?.csrf) this.csrf = data.csrf;
      return { status: response.status, body: data, headers: response.headers };
    }
  }
  get = (route: string) => this.send("GET", route);
  post = (route: string, body?: unknown, more?: Record<string, string | null>) => this.send("POST", route, body, more);

  async signIn(role: string): Promise<this> {
    const { status } = await this.post("session", { code: accessCode(this.base), userId: `demo-${role}` });
    if (status !== 200) throw new Error(`Signing in as ${role} answered ${status}`);
    return this;
  }
  /** Reviews with every current warning, and returns the one-time token. */
  async review(caseId: string, approval: string, decision: "approve" | "reject"): Promise<Answer> {
    const { body } = await this.get(`cases/${caseId}`);
    const acknowledged = decision === "approve" ? body.approvals[0].flags.filter((f: any) => f.level === "warn").map((f: any) => f.code) : [];
    return this.post(`approvals/${approval}/review`, { decision, acknowledged });
  }
}
