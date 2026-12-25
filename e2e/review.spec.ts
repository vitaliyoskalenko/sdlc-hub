// The owner's review of phase 1a, as checks: does each role see from Home what is expected of them, does the Now
// strip agree with the map, does the graph show where each feature is and who holds it, are waits between teams
// visible beyond the Tasks screen, and are steps skipped by route or by `ui: false` shown as skipped, not missed.

import { expect, test, type Page } from "@playwright/test";

const DEMO = "http://127.0.0.1:4198";
const FEATURES = ["tasks-issues", "bulk-order-export", "returns-portal", "order-notes-fix", "staff-permissions", "order-webhooks"];
const LABEL_TO_STATUS: Record<string, string> = {
  Done: "done", Running: "running", "Waiting for sign-off": "signoff", Returned: "returned", Blocked: "blocked",
  "Ready to start": "ready", "Not started": "todo", "Skipped on this route": "skipped", Missed: "missed",
};

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.waitForSelector("#main h1");
  await page.waitForFunction(() => !document.body.innerText.includes("Loading"));
}

const actions = (page: Page) => page.locator("[data-task]").allInnerTexts();

test.describe("Home tells each role what is expected", () => {
  test("QA sees first that the bug of the returned feature is fixed and waits for the retest", async ({ page }) => {
    await open(page, `${DEMO}/?as=iryna.s`);
    expect((await actions(page))[0]).toMatch(/Retest BUG-0012\nTasks & issues/);
  });

  test("the PM sees that client teams wait for backend", async ({ page }) => {
    await open(page, `${DEMO}/?as=maksym.d`);
    const a = (await actions(page)).join("\n");
    expect(a).toMatch(/Bulk order export/);
    expect(a).toMatch(/Web, Android and iOS wait for Backend T2/);
  });

  test("the backend lead sees that three teams wait for his task, and the sign-off he owes", async ({ page }) => {
    await open(page, `${DEMO}/?as=taras.m`);
    const a = await actions(page);
    expect(a[0]).toMatch(/Finish T2\nBulk order export · Web, Android and iOS wait for it/);
    expect(a.join("\n")).toMatch(/Sign off Tech design\nWebhooks for order status/);
    expect(a.join("\n")).not.toMatch(/\.\./);
  });

  test("a client lead sees which of his tasks waits for backend", async ({ page }) => {
    await open(page, `${DEMO}/?as=petro.v`);
    expect((await actions(page)).join("\n")).toMatch(/T3 waits for Backend T2/);
  });

  test("an admin who is the PM too sees the PM's work, and chooses which role Home is about", async ({ page }) => {
    await open(page, `${DEMO}/?as=nazar.t`);
    await expect(page.locator("#workas option")).toHaveText(["Admin", "Project manager"]);
    expect((await actions(page)).join("\n")).toMatch(/Web, Android and iOS wait for Backend T2/);
    await page.selectOption("#workas", "pm");
    await expect(page.locator("#main")).toContainText("at epic or sprint");
  });

  test("project statistics count the teams blocked by another team", async ({ page }) => {
    await open(page, `${DEMO}/?as=maksym.d`);
    const kpi = page.locator(".kpi", { hasText: "Wait for another team" });
    await page.click("#whole-project summary");
    await expect(kpi.locator("b")).toHaveText("3");
    await kpi.click();
    await expect(page.locator("h1")).toContainText("Features");
    await expect(page.locator("tbody tr")).toHaveCount(1);
  });
});

test("the Now strip agrees with the map on every feature", async ({ page }) => {
  for (const slug of FEATURES) {
    await open(page, `${DEMO}/features/${slug}?as=olena.k`);
    const now = await page.locator(".now").innerText();
    if (/Released/.test(now)) {
      await expect(page.locator('svg.flow [data-step="release"]')).toHaveClass(/st-done/);
      continue;
    }
    const step = (await page.locator(".now").getAttribute("data-now-step"))!;
    const place = /(\d+) \w+.*, then \d+/.exec(now)!;
    expect(place, slug).not.toBeNull();
    const label = await page.locator(".now .pill").first().innerText();
    const status = LABEL_TO_STATUS[label.trim()];
    const node = page.locator(`svg.flow [data-step="${step}"]`);
    await expect(node, slug).toHaveClass(new RegExp(`st-${status}`));
    // The step's place on the map is the number in the strip.
    const ids = await page.locator("svg.flow [data-step]").evaluateAll((els) => els.map((e) => e.getAttribute("data-step")));
    expect(ids.indexOf(step) + 1, slug).toBe(Number(place[1]));
    // The step panel opens on the same step with the same status.
    await expect(page.locator("#steppanel h3")).toBeVisible();
    await expect(page.locator("#steppanel .pill").first()).toHaveText(label.trim());
  }
});

test.describe("waits between teams are visible beyond the Tasks screen", () => {
  test("in the Features list", async ({ page }) => {
    await open(page, `${DEMO}/features?as=maksym.d`);
    const row = page.locator("tr", { hasText: "bulk-order-export" });
    await expect(row).toContainText("Web, Android and iOS wait for Backend T2");
    await expect(page.locator("tr", { hasText: "returns-portal" }).locator(".waitline")).toHaveCount(0);
  });

  test("in the Now strip", async ({ page }) => {
    await open(page, `${DEMO}/features/bulk-order-export?as=maksym.d`);
    await expect(page.locator(".now")).toContainText("Web, Android and iOS wait for Backend T2");
  });

  test("on the graph, with who holds each feature", async ({ page }) => {
    await open(page, `${DEMO}/features?view=graph&as=maksym.d`);
    const head = (slug: string) => page.locator(`.fhd[data-slug="${slug}"]`);
    await expect(head("bulk-order-export")).toContainText("waits for Backend");
    await expect(page.locator('.fm.waits[data-slug="bulk-order-export"]')).toHaveCount(1);
    await expect(page.locator('.fm.waits[data-slug="bulk-order-export"] text.waitcount')).toHaveText("⧗3");
    await expect(head("returns-portal")).toContainText("Olena K.");
    await expect(head("order-webhooks")).toContainText("Taras M.");
    await expect(head("tasks-issues")).toContainText("Iryna S.");
    await expect(head("staff-permissions")).toContainText("released");
  });
});

test.describe("skipped, not missed", () => {
  test("quick-route: the steps the quick route skips", async ({ page }) => {
    await open(page, "http://127.0.0.1:4195/features/order-notes-fix?as=nazar.t");
    for (const id of ["clarify", "ux-flows", "data-model", "api", "screens"])
      await expect(page.locator(`svg.flow [data-step="${id}"]`), id).toHaveClass(/st-skipped/);
    await expect(page.locator("svg.flow .st-missed")).toHaveCount(0);
  });

  test("no-user-interface: ux-flows and screens with ui: false, on the full route", async ({ page }) => {
    await open(page, "http://127.0.0.1:4194/features/api-only?as=nazar.t");
    for (const id of ["ux-flows", "screens"]) await expect(page.locator(`svg.flow [data-step="${id}"]`), id).toHaveClass(/st-skipped/);
    await expect(page.locator("svg.flow .st-missed")).toHaveCount(0);
    await expect(page.locator(".sub")).toContainText("no user interface");
  });

  test("no-user-interface: without ui: false the hub says what to set", async ({ page }) => {
    await open(page, "http://127.0.0.1:4194/features/api-unmarked?as=nazar.t");
    await expect(page.locator('svg.flow [data-step="ux-flows"]')).toHaveClass(/st-missed/);
    const notes = page.locator("details.notes");
    await notes.locator("summary").click();
    await expect(notes).toContainText("set ui: false in feature.yaml");
  });
});

test.describe("the task page opens over Home", () => {
  test("for the backend lead: the tasks that wait for his T2, and the way to the Tasks screen", async ({ page }) => {
    await open(page, `${DEMO}/?as=taras.m`);
    await page.locator("[data-task]").first().click();
    const sheet = page.locator("#sheet .sheet");
    await expect(sheet.locator("h1")).toHaveText("Web, Android and iOS wait for your T2");
    await expect(sheet).toContainText("Tasks of other teams that wait for yours");
    await expect(sheet).toContainText("switch to the staging API");
    // The title says who waits; the feature's line does not say it again.
    await expect(sheet.locator(".waitmark")).toHaveCount(0);
    await expect(sheet.locator(".cmd code").first()).toHaveText("/hub:next bulk-order-export");
    // The page behind is inert while the task page is open.
    await expect(page.locator(".app")).toHaveAttribute("inert", "");
    await sheet.locator('[data-go="/features/bulk-order-export/tasks"]').click();
    await expect(page.locator("#sheet")).toHaveCount(0);
    await expect(page.locator('.tab[data-ftab="tasks"]')).toHaveAttribute("aria-selected", "true");
  });

  test("for QA: the open bugs and the latest test runs, local runs labelled", async ({ page }) => {
    await open(page, `${DEMO}/?as=iryna.s`);
    await page.locator("[data-task]").first().click();
    const sheet = page.locator("#sheet .sheet");
    await expect(sheet).toContainText("Task visible after access to the order was revoked");
    await expect(sheet).toContainText("Task form has no state for a 403 response");
    await expect(sheet).not.toContainText("Due date picker opens one day early");
    await expect(sheet).toContainText("pipeline #8841");
    await expect(sheet).toContainText("local run by andrii.p");
    await expect(sheet.locator(".cmd code").first()).toHaveText("/hub:verify tasks-issues");
  });

  test("for the PO: what to do in order, what each answer does, and the way to the step at the top", async ({ page }) => {
    await open(page, `${DEMO}/?as=olena.k`);
    await page.locator("[data-task]").first().click();
    const sheet = page.locator("#sheet .sheet");
    // The ways to the step and the feature come first, right under the task.
    await expect(sheet.locator("#sheet-go [data-go]")).toHaveText("Open the step");
    await expect(sheet.locator("#sheet-feature")).toContainText("Returns portal for customers · size L · route full");
    // 1: run the stage; 2: approve or send back, each answer said in words.
    await expect(sheet.locator("#todo-run")).toContainText("Run clarify in your assistant");
    await expect(sheet.locator("#todo-run .cmd code")).toHaveText("/hub:next returns-portal");
    await expect(sheet.locator("#todo-run")).toContainText("Prompt the hub passes");
    await expect(sheet.locator("#signoff-choices")).toContainText("Sign off: approve it. The spec is ready");
    await expect(sheet.locator("#signoff-choices")).toContainText("Then epic can start.");
    await expect(sheet.locator("#signoff-choices")).toContainText("Return: it is not ready. It goes back to clarify (PO / Analyst)");
    // Nothing twice: one command, no second step panel, no "waiting on" yourself.
    await expect(sheet.locator(".cmd")).toHaveCount(1);
    await expect(sheet.locator("#steph")).toHaveCount(0);
    await expect(sheet).not.toContainText("Waiting on");
    await sheet.locator('[data-go="/features/returns-portal"]').click();
    await expect(page.locator("#steppanel h3")).toHaveText("2. Closing ambiguities");
  });

  test("a hint does not open by itself when the task page appears under the resting pointer", async ({ page }) => {
    await open(page, `${DEMO}/?as=iryna.s`);
    const row = page.locator("[data-task]").filter({ hasText: "Recheck" }).first();
    await row.click();
    const hint = page.locator("#sheet .recheck .infobtn").first();
    const box = (await hint.boundingBox())!;
    await page.keyboard.press("Escape");
    await expect(page.locator("#sheet")).toHaveCount(0);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await row.press("Enter");
    await expect(hint).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.locator(".infotip")).toHaveCount(0);
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 1);
    await expect(page.locator(".infotip")).toBeVisible();
  });

  test("Escape gives the focus back to the action", async ({ page }) => {
    await open(page, `${DEMO}/?as=taras.m`);
    const first = page.locator("[data-task]").first();
    await first.click();
    await expect(page.locator("#sheet-x")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(first).toBeFocused();
  });
});
