export type Child = Node | string | number | null | undefined | false | readonly Child[];
type Props = Readonly<Record<string, string | number | boolean | null | undefined | ((event: Event) => unknown)>>;

/**
 * The only way in which this app makes elements. Text is always added as text, so evidence can't
 * become markup. The security policy makes the browser refuse the other ways.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === "function") element.addEventListener(name, value);
    else element.setAttribute(name, value === true ? "" : String(value));
  }
  append(element, children);
  return element;
}
function append(parent: Element, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(parent, child as readonly Child[]);
    else parent.append(child instanceof Node ? child : String(child));
  }
}

export function announce(text: string): void {
  document.getElementById("announce")!.textContent = text;
}

/** A labelled control. The label is tied to it, so a screen reader reads both. */
let ids = 0;
export function field(label: string, control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, hint?: string, wide = false): HTMLElement {
  control.id ||= `f${(ids += 1)}`;
  const note = hint ? h("small", { id: `${control.id}-hint`, class: "quiet" }, hint) : null;
  if (note) control.setAttribute("aria-describedby", note.id);
  return h("div", { class: wide ? "field wide" : "field" }, h("label", { for: control.id }, label), control, note);
}
export function select(name: string, options: readonly (readonly [string, string])[], value?: string): HTMLSelectElement {
  const control = h("select", { name }, options.map(([key, text]) => h("option", { value: key }, text)));
  if (value !== undefined) control.value = value;
  return control;
}

/** Runs an action once at a time, and shows a failure next to the button. */
export function action(label: string, run: () => Promise<unknown>, kind = ""): HTMLElement {
  const problem = h("div", { role: "alert" });
  const button = h("button", { type: "button", class: kind }, label);
  button.addEventListener("click", async () => {
    button.disabled = true;
    problem.replaceChildren();
    try {
      await run();
    } catch (error) {
      problem.replaceChildren(h("p", { class: "note stop" }, messageOf(error)));
    } finally {
      button.disabled = false;
    }
  });
  return h("div", { class: "act" }, button, problem);
}
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "Something went wrong. Try again.");
