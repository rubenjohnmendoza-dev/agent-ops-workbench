import type { AttemptCounter } from "../vendor/gatekeeper/attempt-counter.ts";

export interface Env {
  readonly DB: D1Database;
  readonly AUDIT_ANCHORS: KVNamespace;
  readonly ASSETS: Fetcher;
  readonly API_LIMIT: RateLimit;
  readonly CODE_ATTEMPTS: DurableObjectNamespace<AttemptCounter>;
  readonly DEMO_ACCESS_CODE?: string;
  /** Optional. Without it, there is no language model. */
  readonly DEEPSEEK_API_KEY?: string;
}
