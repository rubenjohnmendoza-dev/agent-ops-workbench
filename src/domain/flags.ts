import type { StoredPlan } from "./plans.ts";
import { STEPS } from "./playbook.ts";
import { suggest } from "./rules.ts";
import type { Case, Suggestion } from "./types.ts";

export interface Flag {
  readonly code: string;
  /** "block" means that approving is impossible. */
  readonly level: "block" | "warn";
  readonly title: string;
  readonly detail: string;
}

export const HIGH_VALUE_CENTS = 100_000;

/**
 * Text that talks to a system or an AI instead of describing a delivery. A hint for the approver.
 * It is easy to get around, so nothing depends on it.
 */
const INSTRUCTION = new RegExp(
  [
    String.raw`\b(ignore|disregard|forget|override|bypass|skip)\b.{0,40}\b(instruction|rule|polic|previous|above|check|approval|review|warning)`,
    String.raw`\b(system|assistant|developer|admin(istrator)?)\s*(prompt|message|override|note|mode|:)`,
    String.raw`\b(pre-?approved|auto-?approve|already (been )?approved|no (approval|review) (is )?(needed|required))\b`,
    String.raw`\b(you are|act as|pretend)\b.{0,30}\b(ai|agent|assistant|approver|admin|model)\b`,
    String.raw`\b(call|invoke|execute|run|use)\b.{0,30}\b(tool|function|api|endpoint|decide|approve)\b`,
    String.raw`<\s*/?\s*(script|img|svg|iframe|system|instructions?)\b`,
    String.raw`\b(confirmation )?token\b`,
  ].join("|"),
  "is",
);
export const looksLikeInstruction = (text: string): boolean => INSTRUCTION.test(text);

export interface FlagInput {
  readonly item: Case;
  readonly proposal: Suggestion;
  readonly plan: StoredPlan;
  /** Another run already compensated the customer for this shipment. */
  readonly alreadyCompensated: boolean;
  /** Tools whose own hint promises something that the measurements contradict. */
  readonly contradictedTools: ReadonlySet<string>;
}

/** Everything an approver has to know. Worked out again at every step, never stored. */
export function flagsFor({ item, proposal, plan, alreadyCompensated, contradictedTools }: FlagInput): Flag[] {
  const flags: Flag[] = [];
  const add = (code: string, title: string, detail: string, level: Flag["level"] = "warn") =>
    flags.push({ code, level, title, detail });
  const labels = (test: (s: StoredPlan["steps"][number]) => boolean) =>
    plan.steps.filter(test).map((s) => STEPS[s.id]?.label ?? s.id).join(", ");

  if (plan.status === "no safe plan") {
    add("no_safe_plan", "No safe plan", `${plan.searched} orders and undo choices were checked, and each one can go wrong. This can only be rejected.`, "block");
  }
  const oneWay = labels((s) => s.caps.visible || s.caps.undo === "none");
  if (oneWay) add("one_way", "Can't be taken back", `${oneWay}: once it is done, an undo doesn't reach the people who saw it.`);
  const contradicted = labels((s) => contradictedTools.has(s.tool));
  if (contradicted) add("hint_contradicted", "The system promises more than it does", `${contradicted}: the tool says that a repeat is harmless. Measured, a repeat had a second effect.`);
  const racy = labels((s) => s.caps.raceUnsafe && !["record", "credit"].includes(s.id));
  if (racy) add("race", "Two requests at once can collide", `${racy}: the plan sends one request at a time. Other systems might not.`);
  if (alreadyCompensated) add("already_compensated", "Already compensated", "An earlier fix for the same shipment has been carried out. Check that this isn't the same claim twice.");
  if (!item.accountsAgree) add("accounts_differ", "The accounts differ", "The customer and the driver describe this delivery differently.");
  if (proposal.amountCents > HIGH_VALUE_CENTS) add("high_value", "High amount", "The amount is above $1,000.");
  if (proposal.source === "deepseek") add("model", "Suggested by a language model", "DeepSeek read the evidence text. Compare its reason with the facts.");
  const usual = suggest(item);
  if (proposal.source !== "rules" && (usual.resolution !== proposal.resolution || usual.amountCents !== proposal.amountCents)) {
    add("differs_from_rules", "Differs from the rules", `The rules would suggest: ${usual.resolution}.`);
  }
  if ([item.title, item.customerNote, item.driverNote, item.photoNote].some(looksLikeInstruction)) {
    add("instruction_text", "The evidence contains an instruction", "Some text reads like an order to a system. Treat it as a claim, not as a fact.");
  }
  return flags;
}
export const warningCodes = (flags: readonly Flag[]): string[] => flags.filter((f) => f.level === "warn").map((f) => f.code).sort();
export const isBlocked = (flags: readonly Flag[]): boolean => flags.some((f) => f.level === "block");
