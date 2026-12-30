import type { Facts, Resolution, Suggestion } from "./types.ts";

/** Late deliveries get back this share of the freight charge. Invented policy. */
const LATE_SHARE = 0.25;

/**
 * The rules agent. It takes only the structured facts, so text in the evidence can't reach it.
 * The first rule that fits wins.
 */
export function suggest(facts: Facts): Suggestion {
  const make = (rule: string, resolution: Resolution, amountCents: number, reason: string): Suggestion => ({
    resolution, amountCents, reason, source: "rules", rule,
  });
  const damagedShare = facts.problem === "damaged" ? facts.damagedUnits / facts.units : 1;

  if (!facts.accountsAgree) {
    return make("R1", "hold", 0, "The customer and the driver describe it differently. Find out first.");
  }
  if (facts.problem === "customs" || facts.problem === "address") {
    return make("R2", "hold", 0, "The shipment can't move until the missing details are confirmed.");
  }
  if (facts.problem === "late") {
    const amount = Math.max(1, Math.round(facts.freightCents * LATE_SHARE));
    return make("R3", "credit", Math.min(amount, facts.valueCents), "It arrived late but complete. Credit a quarter of the freight charge.");
  }
  if (facts.wants === "replacement" && facts.inStock) {
    return make("R4", "reship", 0, "The customer wants a replacement and it is in stock.");
  }
  return make("R5", "refund", Math.max(1, Math.round(facts.valueCents * damagedShare)), "No replacement is wanted or possible. Refund the affected goods.");
}

/** Holds for every proposal, whoever made it. */
export function amountFits(resolution: Resolution, amountCents: number, facts: Pick<Facts, "valueCents">): boolean {
  if (!Number.isSafeInteger(amountCents)) return false;
  if (resolution === "reship" || resolution === "hold") return amountCents === 0;
  return amountCents >= 1 && amountCents <= facts.valueCents;
}
