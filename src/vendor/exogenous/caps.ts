// Only the interface of Exogenous's src/plan/caps.ts. The rest of that file reads raw probe data,
// which scripts/vendor.mjs does before deployment. The result is in data/caps.json.
export interface Caps {
  /** Same key, one effect, also after a restart and also for refusals. */
  key: boolean;
  lookup: boolean;
  undo: "none" | "plain" | "snapshot";
  undoRepeatSafe: boolean;
  /** Sending again without a key can do harm: at once, or later, after somebody else's change. */
  dup: boolean;
  /** A repeat may answer with an error although the first call worked. */
  retryError: boolean;
  /** Two calls at once from two processes can go wrong. */
  raceUnsafe: boolean;
  /** People outside can see the effect. */
  visible: boolean;
  /** They can see it before it has happened. */
  early: boolean;
}
