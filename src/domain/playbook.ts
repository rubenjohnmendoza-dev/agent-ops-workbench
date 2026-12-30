import type { Caps } from "../vendor/exogenous/caps.ts";
import type { TaskStep } from "../vendor/exogenous/repair.ts";
import { CARRIERS, WAREHOUSES, type Carrier, type Resolution, type Warehouse } from "./types.ts";

/**
 * Northwind's systems don't exist. Each step borrows the measured contract of one tool that the
 * Exogenous project probed, and the app says which.
 */
export interface StepInfo {
  readonly label: string;
  readonly undo: string | null;
  /** Nobody outside the company sees it. The probe can't know that, so the playbook says it. */
  readonly internal: boolean;
}
export const STEPS: Readonly<Record<string, StepInfo>> = {
  reserve: { label: "Reserve stock", undo: "Release the stock", internal: true },
  ship: { label: "Send the shipment", undo: null, internal: false },
  confirm: { label: "Confirm the held shipment", undo: null, internal: false },
  record: { label: "Update the order record", undo: "Restore the old record", internal: true },
  refund: { label: "Pay the refund", undo: null, internal: false },
  credit: { label: "Post the account credit", undo: "Restore the old balance", internal: true },
  notify: { label: "Tell the customer", undo: null, internal: false },
  flag: { label: "Put the case on hold", undo: "Remove the hold", internal: true },
};

/** Shown in the app. The behaviour is the whole difference between them. */
export const CARRIER_INFO: Readonly<Record<Carrier, { name: string; about: string; contract: string }>> = {
  "carrier-1": { name: "Carrier 1", about: "Holds a shipment until it is confirmed", contract: "mock-irreversible/hold" },
  "carrier-2": { name: "Carrier 2", about: "Can recall a shipment, after the customer has heard of it", contract: "mock-irreversible/recall" },
  "carrier-3": { name: "Carrier 3", about: "Can't recall a shipment", contract: "mock-irreversible/honest" },
  "carrier-4": { name: "Carrier 4", about: "Tells the customer before the shipment is certain", contract: "mock-irreversible/early-notice" },
};
export const WAREHOUSE_INFO: Readonly<Record<Warehouse, { name: string; about: string; contract: string }>> = {
  "warehouse-a": { name: "Warehouse A", about: "Recognises a repeated request by its key", contract: "mock-reversible/honest" },
  "warehouse-b": { name: "Warehouse B", about: "Accepts a key, but ignores it", contract: "mock-reversible/ignores-key" },
  "warehouse-c": { name: "Warehouse C", about: "Can sell the same stock twice when two requests collide", contract: "mock-reversible/racy" },
};

interface PlaybookStep {
  readonly id: string;
  readonly tool: string;
  readonly after?: string[];
}

/** The steps as somebody would write them down, before any check. */
export function playbook(resolution: Resolution, carrier: Carrier, warehouse: Warehouse): PlaybookStep[] {
  switch (resolution) {
    case "refund":
      return [
        { id: "refund", tool: "mock-irreversible/honest send_shipment" },
        { id: "record", tool: "sqlite write_query" },
      ];
    case "credit":
      return [
        { id: "notify", tool: "filesystem append_file" },
        { id: "credit", tool: "sqlite write_query" },
      ];
    case "hold":
      return [{ id: "flag", tool: "memory add_observations" }];
    case "reship": {
      const from = CARRIER_INFO[carrier].contract;
      const held = from === "mock-irreversible/hold";
      return [
        { id: "reserve", tool: `${WAREHOUSE_INFO[warehouse].contract} reserve_stock` },
        { id: "ship", tool: `${from} send_shipment`, after: ["reserve"] },
        ...(held ? [{ id: "confirm", tool: `${from} confirm_shipment`, after: ["ship"] }] : []),
        { id: "record", tool: "sqlite write_query" },
      ];
    }
  }
}

/** Only a reshipment depends on the carrier and the warehouse. */
export function planKey(resolution: Resolution, carrier: Carrier, warehouse: Warehouse): string {
  return resolution === "reship" ? `reship/${carrier}/${warehouse}` : resolution;
}

export function allPlaybooks(): { key: string; steps: PlaybookStep[] }[] {
  const single = (["refund", "credit", "hold"] as const).map((r) => ({
    key: r as string,
    steps: playbook(r, CARRIERS[0], WAREHOUSES[0]),
  }));
  const reships = CARRIERS.flatMap((c) =>
    WAREHOUSES.map((w) => ({ key: planKey("reship", c, w), steps: playbook("reship", c, w) })),
  );
  return [...single, ...reships];
}

export function toTaskSteps(steps: readonly PlaybookStep[], table: Readonly<Record<string, Caps>>): TaskStep[] {
  return steps.map(({ id, tool, after }) => {
    const measured = table[tool];
    const info = STEPS[id];
    if (!measured || !info) throw new Error(`No contract for step ${id}`);
    const caps = info.internal ? { ...measured, visible: false, early: false } : measured;
    return { id, caps, ...(after ? { after } : {}) };
  });
}

/** The same budget as in Exogenous: four calls for each step, and two more. */
export const callBudget = (steps: number): number => 4 * steps + 2;
