/** An invented case that the rules agent answers with a refund. */
export const INTAKE = {
  title: "Test case", shipmentRef: "SHP-1000", customerRef: "CUS-100", problem: "damaged", wants: "money", inStock: true,
  accountsAgree: true, units: 4, damagedUnits: 1, valueCents: 40_000, freightCents: 5_000, carrier: "carrier-3",
  warehouse: "warehouse-a", customerNote: "One box is broken.", driverNote: "One box fell.", photo: "crushed", photoNote: "A broken box.",
};
let next = 1000;
export const freshRef = () => `SHP-${(next += 1)}`;
