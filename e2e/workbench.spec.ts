import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { call, localCode, makeCase, makeFinished, makeProposal, signIn } from "./helpers.ts";

// Each test has its own address, because only 10 access code attempts a minute are allowed. This
// works only on a local server: Cloudflare replaces the header.
test.beforeEach(({ page }) => page.setExtraHTTPHeaders({ "CF-Connecting-IP": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 250)).join(".")}` }));

/** Moves with the Tab key until the wanted control has the focus. */
async function tabTo(page: Page, role: "button" | "link" | "textbox" | "checkbox" | "combobox", name: string | RegExp): Promise<void> {
  const target = page.getByRole(role, { name, exact: typeof name === "string" }).first();
  await target.waitFor();
  for (let i = 0; i < 80; i += 1) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`The keyboard doesn't reach ${name}`);
}
async function press(page: Page, role: "button" | "link", name: string | RegExp): Promise<void> {
  await tabTo(page, role, name);
  await page.keyboard.press("Enter");
}
async function become(page: Page, person: string): Promise<void> {
  await tabTo(page, "combobox", "Acting as");
  await page.keyboard.type(person);
  await press(page, "button", "Switch person");
  await expect(page.getByText(`You are now ${person}`).first()).toBeVisible();
}

test("AT-27 the full workflow works with the keyboard only", async ({ page }) => {
  await signIn(page, "operator");
  const id = await makeCase(page, { title: "Keyboard case", wants: "replacement", warehouse: "warehouse-b" });
  await call(page, "DELETE", "session");
  await page.goto(`/cases/${id}`);
  await page.getByLabel("Access code").waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.type(localCode());
  await page.keyboard.press("Enter");

  await press(page, "button", "Open the case");
  await expect(page.getByRole("heading", { name: "What the rules agent suggests" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await press(page, "button", "Send for approval");
  await expect(page.getByText("Waiting for somebody else to decide")).toBeVisible();

  await become(page, "Ines Varga");
  await press(page, "link", "Review this proposal");
  await press(page, "button", "Approve");
  await expect(page.getByRole("alert").getByText("Acknowledge every current warning first.")).toBeVisible();
  for (const box of await page.getByRole("checkbox").all()) {
    for (let i = 0; i < 80 && !(await box.evaluate((e) => e === document.activeElement)); i += 1) await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
  }
  await press(page, "button", "Approve");
  await expect(page.getByRole("heading", { name: "Confirm the approval" })).toBeFocused();
  await tabTo(page, "textbox", "Reason");
  await page.keyboard.type("The evidence fits");
  await press(page, "button", "Confirm the approval");
  await expect(page.getByText("An operator can now run the simulation").first()).toBeVisible();

  await become(page, "Theo Brandt");
  await press(page, "button", "Run the simulation");
  await expect(page.getByText("Finished. Every step was carried out once.")).toBeVisible();
  await expect(page.getByText("Simulated. Nothing was sent to any system.")).toBeVisible();
  await press(page, "link", "Audit log");
  await press(page, "button", "Verify the chain");
  await expect(page.getByText("The chain is intact.")).toBeVisible();
});

test("AT-11 a proposal without a safe plan can only be rejected on the screen", async ({ page }) => {
  await signIn(page, "operator");
  const { id, approval } = await makeProposal(page, { wants: "replacement", carrier: "carrier-4" });
  await call(page, "PUT", "session", { userId: "demo-approver" });
  await page.goto(`/approvals/${approval}`);
  await expect(page.getByText("There is no safe order.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await page.getByRole("button", { name: "Reject" }).click();
  await page.getByLabel("Reason").fill("The carrier tells the customer too early");
  await page.getByRole("button", { name: "Confirm the rejection" }).click();
  await expect(page.getByText("The case is open again").first()).toBeVisible();
  expect((await call(page, "GET", `cases/${id}`)).item.status).toBe("open");
});

test("AT-10 an admin sees no decision buttons for their own proposal", async ({ page }) => {
  await signIn(page, "admin");
  const { approval } = await makeProposal(page);
  await page.goto(`/approvals/${approval}`);
  await expect(page.getByText("so somebody else has to decide it")).toBeVisible();
  await expect(page.getByRole("button", { name: /Approve|Reject/ })).toHaveCount(0);
});

test("AT-19 script in evidence is shown as text and doesn't run", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); void d.dismiss(); });
  await signIn(page, "operator");
  const attack = `<img src=x onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">x</a>`;
  const id = await makeCase(page, { title: "<b onmouseover=alert(4)>bold</b>", customerNote: attack, driverNote: attack, photoNote: attack });
  await page.goto(`/cases/${id}`);
  await expect(page.locator("blockquote").first()).toHaveText(attack);
  await expect(page.locator("blockquote *")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("<b onmouseover=alert(4)>bold</b>");
  // Even a bug in the app couldn't add markup, because the browser refuses it.
  const refused = await page.evaluate(() => { try { document.body.insertAdjacentHTML("beforeend", "<i>x</i>"); return "added"; } catch (e) { return (e as Error).name; } });
  expect(refused).toBe("TypeError");
  expect(dialogs).toEqual([]);
});

test("AT-30 the what-if panel sends no request that changes data", async ({ page }) => {
  await signIn(page, "operator");
  const id = await makeFinished(page, { title: "What-if case" });
  await page.goto("/what-if");
  await page.getByLabel("Start from this case").selectOption(id);
  const sent: string[] = [];
  page.on("request", (r) => r.method() !== "GET" && sent.push(r.url()));
  await page.getByLabel("At this step").selectOption("refund");
  await page.getByLabel("This happens").selectOption("lost");
  await expect(page.getByText("Something happened twice (pay the refund).")).toBeVisible();
  await expect(page.locator(".panel", { hasText: "With the workbench's plan" }).getByText("No harm.")).toBeVisible();
  await page.getByLabel("The decision").selectOption("reship");
  await page.getByLabel("Carrier").selectOption("carrier-4");
  await expect(page.getByText("There is no safe plan, so nobody can approve it.")).toBeVisible();
  await page.getByLabel("The decision").selectOption("reject");
  await expect(page.getByText("Nothing runs, and the case goes back")).toBeVisible();
  expect(sent).toEqual([]);
  expect((await call(page, "GET", `cases/${id}`)).item.status).toBe("done");
});

test("a case can be logged with the form, and a wrong code is explained", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Access code").fill("not-the-right-code");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That access code is not right.");
  await signIn(page, "operator");
  await page.goto("/cases/new");
  for (const [label, text] of [["Short title", "Form case"], ["Shipment", "SHP-7001"], ["Customer's note", "A dent."], ["Driver's note", "It fell."], ["What the photo shows", "A dent."]] as const) await page.getByLabel(label, { exact: true }).fill(text);
  await page.getByLabel("Customer", { exact: true }).fill("Jane");
  await page.getByRole("button", { name: "Log the case" }).click();
  await expect(page.locator("form [role=alert]")).toContainText("Check the shipment and customer numbers");
  await page.getByLabel("Customer", { exact: true }).fill("CUS-700");
  await page.getByRole("button", { name: "Log the case" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Form case" })).toBeVisible();
});

/** Opens each page, unfolds everything, and returns what axe-core finds at any level. */
async function scan(page: Page, paths: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const path of paths) {
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).waitFor();
    for (const d of await page.locator("details").all()) await d.evaluate((e) => { (e as HTMLDetailsElement).open = true; });
    found.push(...(await axe(page, path)));
    // No sideways scrolling of the page on a narrow phone.
    await page.setViewportSize({ width: 320, height: 700 });
    expect([path, await page.evaluate(() => document.documentElement.scrollWidth)]).toEqual([path, 320]);
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  return found;
}
async function axe(page: Page, name: string): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map((v) => `${name}: ${v.impact} ${v.id} (${v.nodes.map((n) => n.target).join(" ")})`);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`AT-28 axe-core finds nothing, ${colorScheme}`, () => {
    test.beforeEach(({ page }) => page.emulateMedia({ colorScheme, reducedMotion: "reduce" }));

    test("signing in and working on cases", async ({ page }) => {
      await page.goto("/");
      await page.getByLabel("Access code").waitFor();
      expect(await axe(page, "sign in")).toEqual([]);
      await signIn(page, "operator");
      const open = await makeCase(page);
      await call(page, "POST", `cases/${open}/open`);
      expect(await scan(page, ["/cases", "/cases/new", `/cases/${open}`, "/plans"])).toEqual([]);
    });

    test("finished cases, contracts, audit log and what if", async ({ page }) => {
      await signIn(page, "operator");
      const done = await makeFinished(page, { wants: "replacement" });
      expect(await scan(page, [`/cases/${done}`, "/contracts", "/audit", "/what-if"])).toEqual([]);
    });

    test("deciding", async ({ page }) => {
      await signIn(page, "operator");
      const blocked = await makeProposal(page, { wants: "replacement", carrier: "carrier-4", warehouse: "warehouse-c" });
      const normal = await makeProposal(page);
      await call(page, "PUT", "session", { userId: "demo-approver" });
      expect(await scan(page, ["/approvals", `/approvals/${blocked.approval}`, `/approvals/${normal.approval}`])).toEqual([]);
      for (const box of await page.getByRole("checkbox").all()) await box.check();
      await page.getByRole("button", { name: "Approve" }).click();
      await page.getByRole("heading", { name: "Confirm the approval" }).waitFor();
      expect(await axe(page, "confirm")).toEqual([]);
    });
  });
}
