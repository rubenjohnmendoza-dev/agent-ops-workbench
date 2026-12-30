/** Everything the app calls things. Plain words for the codes that the API uses. */
import type { AuditAction, Outcome, Resolution, RunLine } from "../domain/types.ts";
import { STEPS } from "../domain/playbook.ts";

export const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
export const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));

export const STATUS: Record<string, string> = { new: "New", open: "Open", pending: "Waiting", approved: "Approved", done: "Done", needs_person: "Needs a person" };
export const PROBLEM: Record<string, string> = { damaged: "Damaged", lost: "Lost", late: "Late", address: "Wrong address", customs: "Customs", temperature: "Too warm" };
export const WANTS: Record<string, string> = { replacement: "A replacement", money: "Money back", nothing: "Nothing stated" };
export const FIX: Record<Resolution, string> = { refund: "Refund", reship: "Reship", credit: "Credit", hold: "Hold" };
export const SOURCE: Record<string, string> = { rules: "the rules agent", deepseek: "a language model (DeepSeek)", person: "a person" };
export const PHOTO: Record<string, string> = { crushed: "Crushed cartons", wet: "Wet cartons", doorstep: "A doorstep", chart: "A temperature chart", none: "No photo" };

export const PERSON: Record<string, string> = { "demo-viewer": "Mara Quill", "demo-operator": "Theo Brandt", "demo-approver": "Ines Varga", "demo-admin": "Sam Okoro" };
export const person = (id: string) => PERSON[id] ?? id;
export const ROLE: Record<string, string> = { viewer: "Viewer. Reads everything, changes nothing", operator: "Operator. Opens cases and proposes fixes", approver: "Approver. Decides, but can't propose", admin: "Admin. Does both, but never for the same case" };

export const EVENT: Record<AuditAction, string> = {
  session_started: "Signed in", session_ended: "Signed out", case_logged: "Logged a case", case_opened: "Opened the case", action_proposed: "Proposed a fix",
  confirmation_issued: "Reviewed it and got a token", action_approved: "Approved", action_rejected: "Rejected", run_step: "Simulated step",
  run_finished: "Simulated run ended", audit_exported: "Exported the audit log", demo_reset: "Reset the demo", request_refused: "Request refused",
};
export const OUTCOME: Record<Outcome, string> = {
  committed: "Finished. Every step was carried out once.",
  aborted: "Undone. A step was refused, and everything before it was taken back.",
  person: "Handed to a person. Nobody can tell whether a step happened, so nothing was sent again.",
};
export const HARM: Record<string, string> = {
  AtMostOnce: "Something happened twice", ApprovalFirst: "A step ran without approval", RightResult: "A result is wrong, although it was reported as fine",
  NoPhantom: "A step was undone after somebody outside had acted on it", NoFalseNotice: "Somebody was told about something that didn't happen",
  NothingLeft: "Something was left behind", Complete: "The plan finished, but something is missing", BudgetHolds: "Too many requests were sent",
};
const ACTION: Record<string, string> = {
  "Send: works": "sent, and it worked", "Send: works, answer lost": "it worked, but the answer was lost", "Send: refused": "the system refused",
  "Send: never arrives": "the request never arrived", "Send: only the notice goes out": "the customer was told, but nothing happened",
  "Send: another call collides, and the effect is lost": "another request collided with it, and the effect was lost",
  "Send again: works": "sent again, and it worked", "Send again with the same key: recognised": "sent again with the same key, and recognised as a repeat",
  "Send again: answers with an error, although it had worked": "sent again, and it answered with an error although the first one had worked",
  "Look: it is there": "looked it up: it had worked", "Somebody outside reacts": "somebody outside acts on it", "The agent repeats the step": "the agent sent it a second time",
  "Undo: works": "undone", "Nothing to undo here": "nothing to undo", "Hand over: nobody knows if it happened": "nobody knows if it happened. A person has to check",
  "Hand over: no calls left": "the limit of requests is reached. A person has to check", "Hand over: the undo is unclear": "nobody knows if the undo worked. A person has to check",
  Finish: "Finished", "Close the plan as undone": "Closed as undone",
};
export const stepName = (id: string | null) => (id ? (STEPS[id]?.label ?? id) : "");
export const sayLine = ({ step, action }: RunLine) => (step ? `${stepName(step)}: ${ACTION[action] ?? action}` : (ACTION[action] ?? action));

export const REPAIR: Record<string, string> = {
  "lookup-before-retry": "Look before sending again", "stable-key": "Send the same key every time", "recognise-repeats": "Recognise a repeat and don't send it",
  "one-at-a-time": "Send one request at a time", reorder: "Move it behind the steps that can still fail", "add-undo": "Undo it if a later step is refused",
  "save-old-value": "Save the old value first, so that the undo can restore it", "undo-once": "Send the undo only once", "ask-first": "Ask a person first",
  "ask-if-unclear": "Ask a person if the answer is missing", "limit-calls": "Stop at a fixed number of requests",
};
export const FAULT: Record<string, string> = {
  none: "Nothing goes wrong", lost: "It works, but the answer is lost", never: "The request never arrives", refused: "The system refuses",
  repeat: "The agent sends it twice", collide: "Another request collides with it", notice: "Only the notice to the customer goes out",
};
