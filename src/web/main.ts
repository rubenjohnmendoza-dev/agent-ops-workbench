import { api, ApiError, useCsrf, type SessionInfo } from "./api.ts";
import { action, announce, field, h, messageOf, select } from "./dom.ts";
import { ROLE } from "./words.ts";
import { auditPage } from "./pages/audit.ts";
import { casePage, casesPage, newCasePage } from "./pages/cases.ts";
import { catalogPage } from "./pages/catalog.ts";
import { inboxPage, reviewPage } from "./pages/approvals.ts";
import { plansPage } from "./pages/plans.ts";
import { whatIfPage } from "./pages/what-if.ts";

export interface App {
  readonly session: SessionInfo;
  go(path: string, message?: string): Promise<void>;
  /** Loads the current page again. */
  refresh(message?: string): Promise<void>;
  may(...roles: string[]): boolean;
}
type Page = (app: App, id: string) => Promise<HTMLElement[]>;

const PAGES: readonly (readonly [RegExp, string, Page])[] = [
  [/^\/(?:cases)?$/, "Cases", casesPage],
  [/^\/cases\/new$/, "Log a case", newCasePage],
  [/^\/cases\/([\w-]+)$/, "Case", casePage],
  [/^\/approvals$/, "Approvals", inboxPage],
  [/^\/approvals\/([\w-]+)$/, "Review", reviewPage],
  [/^\/contracts$/, "Contracts", catalogPage],
  [/^\/plans$/, "Plans", plansPage],
  [/^\/audit$/, "Audit log", auditPage],
  [/^\/what-if$/, "What if", whatIfPage],
];
const NAV = [["/cases", "Cases"], ["/approvals", "Approvals"], ["/plans", "Plans"], ["/contracts", "Contracts"], ["/audit", "Audit log"], ["/what-if", "What if"]] as const;
const root = document.getElementById("app")!;
let session: SessionInfo | null = null;
/** Counts page loads, so that a slow page can't replace a newer one. */
let turn = 0;

const app: App = {
  get session() { return session!; },
  may: (...roles) => roles.includes(session!.person.role),
  async go(path, message) {
    history.pushState(null, "", path);
    await show(message);
  },
  refresh: (message) => show(message),
};

function begin(info: SessionInfo): void {
  session = info;
  useCsrf(info.csrf);
}

async function show(message?: string): Promise<void> {
  if (!session) return signInPage();
  const mine = (turn += 1);
  const path = location.pathname;
  const found = PAGES.find(([pattern]) => pattern.test(path));
  const main = h("main", { id: "main" });
  try {
    const content = found ? await found[2](app, found[0].exec(path)?.[1] ?? "") : [h("h1", { tabindex: "-1" }, "There is no page here"), h("p", {}, h("a", { href: "/cases" }, "Go to the cases"))];
    if (mine !== turn) return;
    main.append(...(message ? [h("p", { class: "note clear" }, message)] : []), ...content);
  } catch (error) {
    if (mine !== turn) return;
    if (error instanceof ApiError && error.status === 401) {
      session = null;
      return signInPage("Your session has ended. Sign in again.");
    }
    main.append(h("h1", { tabindex: "-1" }, "This page didn't load"), h("p", { class: "note stop", role: "alert" }, messageOf(error)), action("Try again", () => show()));
  }
  const title = main.querySelector("h1")?.textContent ?? found?.[1] ?? "";
  document.title = `${title} | Agent Ops Workbench`;
  root.replaceChildren(h("div", { class: "shell" }, h("header", {}, h("p", { class: "banner" }, "Demo of a fictional company. All data is invented, and every run is simulated. No money or goods move."), side(path)), main));
  main.querySelector<HTMLElement>("h1")?.focus();
  scrollTo(0, 0);
  announce(message ?? "");
}

function side(path: string): HTMLElement {
  const { person, people } = session!;
  const who = select("person", people.map((p) => [p.userId, `${p.name}, ${p.role}`] as const), person.userId);
  const change = async () => {
    begin(await api<SessionInfo>("PUT", "session", { userId: who.value }));
    await show(`You are now ${session!.person.name}, ${session!.person.role}.`);
  };
  return h("div", { class: "side" },
    h("div", { class: "brand" }, "Agent Ops Workbench", h("small", {}, "Northwind Freight exception desk")),
    h("nav", { "aria-label": "Pages" }, h("ul", {}, NAV.map(([href, text]) => {
      const here = path === href || path.startsWith(`${href}/`) || (path === "/" && href === "/cases");
      return h("li", {}, h("a", { href, "aria-current": here ? "page" : null }, text));
    }))),
    h("div", { class: "who" },
      field("Acting as", who),
      // A button, because changing a list must not move somebody who uses the keyboard.
      action("Switch person", change),
      action("Sign out", async () => {
        await api("DELETE", "session");
        session = null;
        signInPage("You are signed out.");
      })));
}

const SIGN_IN_PEOPLE = [["demo-operator", "Theo Brandt", "operator"], ["demo-approver", "Ines Varga", "approver"], ["demo-admin", "Sam Okoro", "admin"], ["demo-viewer", "Mara Quill", "viewer"]] as const;

function signInPage(message?: string): void {
  const code = h("input", { type: "password", name: "code", required: true, autocomplete: "off" });
  const problem = h("div", { role: "alert" });
  const button = h("button", { class: "main" }, "Sign in");
  const form = h("form", { class: "panel" },
    h("h1", { tabindex: "-1" }, "Agent Ops Workbench"),
    h("p", {}, "An exception desk for a freight company. An agent proposes a fix, a person approves it, and the risk of carrying it out is on the screen before anybody decides."),
    h("p", { class: "quiet" }, "A demo. The company, the people and the data are invented."),
    message ? h("p", { class: "note", role: "status" }, message) : null,
    field("Access code", code, "Ask the person who shared this demo with you."),
    h("fieldset", {}, h("legend", {}, "Who do you want to be?"), SIGN_IN_PEOPLE.map(([id, name, role], i) =>
      h("label", { class: "choice" }, h("input", { type: "radio", name: "person", value: id, checked: i === 0 }), h("span", {}, h("strong", {}, name), h("br"), h("span", { class: "quiet" }, ROLE[role]))))),
    problem, button);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    try {
      begin(await api<SessionInfo>("POST", "session", { code: code.value, userId: new FormData(form).get("person") }));
      await show();
    } catch (error) {
      problem.replaceChildren(h("p", { class: "note stop" }, messageOf(error)));
      code.focus();
    } finally {
      button.disabled = false;
    }
  });
  document.title = "Sign in | Agent Ops Workbench";
  root.replaceChildren(h("main", { id: "main", class: "sign-in" }, form));
  form.querySelector("h1")!.focus();
}

document.addEventListener("click", (event) => {
  const anchor = event.target instanceof Element ? event.target.closest("a") : null;
  if (!anchor || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || anchor.origin !== location.origin || anchor.hash || anchor.hasAttribute("download")) return;
  event.preventDefault();
  void app.go(anchor.pathname);
});
addEventListener("popstate", () => void show());

try {
  begin(await api<SessionInfo>("GET", "session"));
  await show();
} catch (error) {
  signInPage(error instanceof ApiError && error.status === 401 ? undefined : messageOf(error));
}
