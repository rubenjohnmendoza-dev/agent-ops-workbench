import { CARRIERS, PHOTOS, PROBLEMS, WANTS, WAREHOUSES, type Case } from "./types.ts";

export const MAX_NOTE = 600;
const REF = /^[A-Z]{2,4}-[0-9]{3,6}$/;
const MAX_CENTS = 10_000_000;

/** The character classes of Gatekeeper's note.ts, for longer text. Too long is refused, not cut. */
export function cleanText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string" || raw.length > max) return null;
  const text = raw
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
    .trim();
  return text === "" ? null : text;
}

export type Intake = Omit<Case, "id" | "tenantId" | "origin" | "status" | "approvalId" | "createdAt" | "fault">;

/** Null if any field is missing or not allowed. */
export function readIntake(input: Readonly<Record<string, unknown>>): Intake | null {
  const pick = <T extends string>(options: readonly T[], key: string) => options.find((o) => o === input[key]);
  const whole = (key: string, min: number, max: number) => {
    const value = input[key];
    return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;
  };
  const flag = (key: string) => (typeof input[key] === "boolean" ? input[key] : undefined);
  const ref = (key: string) => (typeof input[key] === "string" && REF.test(input[key]) ? input[key] : undefined);
  const text = (key: string, max: number) => cleanText(input[key], max) ?? undefined;

  const units = whole("units", 1, 10_000);
  const result = {
    title: text("title", 80),
    shipmentRef: ref("shipmentRef"),
    customerRef: ref("customerRef"),
    problem: pick(PROBLEMS, "problem"),
    wants: pick(WANTS, "wants"),
    inStock: flag("inStock"),
    accountsAgree: flag("accountsAgree"),
    units,
    damagedUnits: whole("damagedUnits", 0, units ?? 0),
    valueCents: whole("valueCents", 1, MAX_CENTS),
    freightCents: whole("freightCents", 0, MAX_CENTS),
    carrier: pick(CARRIERS, "carrier"),
    warehouse: pick(WAREHOUSES, "warehouse"),
    customerNote: text("customerNote", MAX_NOTE),
    driverNote: text("driverNote", MAX_NOTE),
    photo: pick(PHOTOS, "photo"),
    photoNote: text("photoNote", MAX_NOTE),
  };
  if (Object.values(result).some((value) => value === undefined)) return null;
  // A damaged shipment with no damaged units would give a refund of nothing.
  if (result.problem === "damaged" && result.damagedUnits === 0) return null;
  return result as Intake;
}
