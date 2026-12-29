// Saving from the site, on a demo project of its own: the PO signs off clarify and the backend lead returns the
// technical design. Each save is pending until the demo's stand-in for GitLab runs hub-guard and merges it.

import { expect, test, type Page } from "@playwright/test";

const DEMO = "http://127.0.0.1:4190";

async function step(page: Page, who: string, slug: string, id: string) {
  await page.goto(`${DEMO}/features/${slug}?as=${who}&step=${id}`);
  await page.waitForSelector("#steph");
}

/** Headless Chromium denies notifications whatever is granted: a stand-in for the browser's API, and a hidden tab. */
async function fakeNotifications(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { shown: string[]; Notification: unknown };
    w.shown = [];
    let permission = "default";
    w.Notification = class {
      onclick: (() => void) | null = null;
      static get permission() {
        return permission;
      }
      static async requestPermission() {
        permission = "granted";
        return permission;
      }
      constructor(title: string) {
        w.shown.push(title);
      }
      close() {}
    };
    Object.defineProperty(document, "hidden", { get: () => true });
  });
}

test.describe.serial("saves from the site", () => {
  test("the PO signs off clarify: pending, then merged, and the step is done; the PM's background tab notifies", async ({ page, context }) => {
    const pm = await context.newPage();
    await fakeNotifications(pm);
    await pm.goto(`${DEMO}/?as=maksym.d`);
    await pm.click("#notify");
    await expect(pm.locator("#notify")).toHaveAttribute("aria-pressed", "true");
    await expect(pm.locator("#notify")).toHaveClass(/\bon\b/);
    await step(page, "olena.k", "returns-portal", "clarify");
    await page.click("#signoff");
    // A review first: what the sign-off approves, and the documents to read; Escape or Cancel saves nothing.
    const review = page.locator("#signoff-review");
    await expect(review).toContainText("Sign off clarify of");
    await expect(review).toContainText("You approve: The spec is ready");
    await expect(review.locator('[data-review-doc="spec.md"]')).toContainText("Read it");
    await review.locator("button", { hasText: "Cancel" }).click();
    await expect(review).toHaveCount(0);
    await expect(page.locator('[data-save="pending"]')).toHaveCount(0);
    await page.click("#signoff");
    await page.click("#signoff-confirm");
    await expect(page.locator('[data-save="pending"]')).toContainText("waiting to merge");
    // While it merges, the Now strip no longer asks her to sign off.
    await expect(page.locator("#now-sent")).toContainText("Your sign-off is waiting to merge");
    await expect(page.locator(".now")).not.toContainText("Sign off");
    await expect(page.locator(".sd")).toContainText("Done", { timeout: 20_000 });
    await expect(page.locator("#signoff")).toHaveCount(0);
    await expect(page.locator(".kv")).toContainText("Olena K.");
    // The step moved to epic, the PM's: a new action, so the PM's tab in the background shows a notification.
    await expect.poll(() => pm.evaluate(() => (window as unknown as { shown: string[] }).shown), { timeout: 20_000 }).toContain("epic is ready for you");
    await pm.close();
  });

  test("the PO answers an open question of the spec from Home; it merges, the question closes, and clarify stays done", async ({ page }) => {
    await page.goto(`${DEMO}/?as=olena.k`);
    await page.locator("[data-task]", { hasText: "Answer 2 questions" }).click();
    const sheet = page.locator("#sheet .sheet");
    await expect(sheet.locator('[data-question="spec:1"]')).toContainText("Who pays for return shipping");
    await expect(sheet.locator('[data-question="spec:1"]')).toContainText("before tech-design");
    await sheet.locator('[data-answer="1"]').click();
    await expect(sheet.locator('[data-send-answer="1"]')).toBeDisabled();
    await sheet.locator("#answer-1").fill("The shop pays, as for a fault");
    await sheet.locator('[data-send-answer="1"]').click();
    await expect(sheet.locator('[data-question="spec:1"]')).toContainText("waiting to merge");
    await page.goto(`${DEMO}/features/returns-portal/questions?as=olena.k`);
    await expect(page.locator("#open-questions")).toContainText("1 open", { timeout: 20_000 });
    await expect(page.locator("#open-questions")).toContainText("1 answered");
    await expect(page.locator('.tab[data-ftab="questions"] .cnt')).toHaveText("1");
    await page.goto(`${DEMO}/features/returns-portal?as=olena.k&step=clarify`);
    await expect(page.locator(".sd")).toContainText("Done");
  });

  test("the PM's epic task: name the teams first, then sign off; the sign-off is not listed twice", async ({ page }) => {
    // returns-portal is at epic now: the test above signed off clarify.
    await page.goto(`${DEMO}/?as=maksym.d`);
    await page.locator("[data-task]", { hasText: "Start Size" }).first().click();
    const sheet = page.locator("#sheet .sheet");
    await expect(sheet.locator("#todo-run")).toHaveCount(0);
    await expect(sheet.locator("#todo-teams")).toContainText("No team is named yet.");
    await expect(sheet.locator("#signoff")).toBeDisabled();
    await expect(sheet.locator("#todo-sign")).toContainText("Name the teams and their leads first");
    await sheet.locator("#todo-teams-edit").click();
    await expect(page.locator("#sheet")).toHaveCount(0);
    await expect(page.locator("#details-form #df-teams")).toBeVisible();
    // The step's panel says the same: no team yet, Sign off waits, and the assistant's command is the other way to it.
    await page.goto(`${DEMO}/features/returns-portal?as=maksym.d&step=epic`);
    await expect(page.locator("#epic-teams")).toContainText("None named yet");
    // Two people are PMs: either one's sign-off is enough, and the panel says so.
    await expect(page.locator("#waiting-on")).toContainText(" or ");
    await expect(page.locator("#waiting-on")).toContainText("(one of them is enough)");
    await expect(page.locator("#signoff")).toBeDisabled();
    await expect(page.locator("#step-assistant")).toContainText("Or in your assistant");
    await expect(page.locator("#step-assistant")).toContainText("one of the two is enough");
    await page.locator("#epic-teams-edit").click();
    await expect(page.locator("#details-form #df-teams")).toBeVisible();
  });

  test("a lead returns a task a developer did, the developer asks for the check again, and the lead accepts it", async ({ page }) => {
    // Oleh sees the tasks Taras gave him.
    await page.goto(`${DEMO}/?as=oleh.b`);
    await expect(page.locator("[data-task]", { hasText: "Build T2" })).toBeVisible();
    // Taras: T1 waits for his check. He returns it with the reason.
    await page.goto(`${DEMO}/?as=taras.m`);
    await page.locator("[data-task]", { hasText: "Check T1" }).click();
    const sheet = page.locator("#sheet .sheet");
    await sheet.locator('[data-return="backend:T1"]').click();
    await expect(sheet.locator('[data-send-return="backend:T1"]')).toBeDisabled();
    await sheet.locator("textarea").fill("Add a test for an empty export");
    await sheet.locator('[data-send-return="backend:T1"]').click();
    await expect(sheet.locator('[data-check="backend:T1"], [data-task-row="backend:T1"]').first()).toContainText("waiting to merge");
    // Once it merges, Oleh's Home says it came back, with the reason; he fixed it and asks for the check again.
    await page.goto(`${DEMO}/features/bulk-order-export/tasks?as=oleh.b`);
    await expect(page.locator('[data-check="backend:T1"]')).toContainText("Add a test for an empty export", { timeout: 20_000 });
    await page.goto(`${DEMO}/?as=oleh.b`);
    await expect(page.locator("[data-task]", { hasText: "Fix T1" })).toBeVisible();
    await page.goto(`${DEMO}/features/bulk-order-export/tasks?as=oleh.b`);
    await page.locator('[data-ready="backend:T1"]').click();
    // Taras accepts it.
    await page.goto(`${DEMO}/features/bulk-order-export/tasks?as=taras.m`);
    await page.locator('[data-accept="backend:T1"]').click({ timeout: 20_000 });
    await expect(page.locator('[data-check="backend:T1"]')).toContainText("accepted", { timeout: 20_000 });
    // Oleh is not the lead: he has no Accept.
    await page.goto(`${DEMO}/features/bulk-order-export/tasks?as=oleh.b`);
    await expect(page.locator("[data-accept]")).toHaveCount(0);
  });

  test("the lead gives a task to a developer on the Tasks screen; it merges and the developer sees it", async ({ page }) => {
    await page.goto(`${DEMO}/features/bulk-order-export/tasks?as=taras.m`);
    const pick = page.locator('[data-assign="backend:T3"]');
    await expect(pick).toHaveValue("");
    await pick.selectOption("oleh.b");
    await expect(page.locator('[data-owner="backend:T3"]')).toContainText("waiting to merge");
    await expect(page.locator('[data-owner="backend:T3"]')).toContainText("tracker: taras.m", { timeout: 20_000 });
    await expect(pick).toHaveValue("oleh.b");
    // Only the lead picks: Oleh reads the name.
    await page.goto(`${DEMO}/features/bulk-order-export/tasks?as=oleh.b`);
    await expect(page.locator("[data-assign]")).toHaveCount(0);
    await expect(page.locator('[data-owner="backend:T3"]')).toContainText("Oleh B.");
    await page.goto(`${DEMO}/?as=oleh.b`);
    await expect(page.locator("[data-task]", { hasText: "Build T2 and T3" })).toBeVisible();
  });

  test("the lead gives tech-design to a developer of the team on the step's panel; the developer runs it", async ({ page }) => {
    await page.goto(`${DEMO}/features/order-webhooks?as=taras.m&step=data-model`);
    const pick = page.locator('[data-assign-step="data-model:backend"]');
    await expect(pick).toHaveValue("");
    await pick.selectOption("oleh.b");
    await expect(page.locator("#step-runner")).toContainText("waiting to merge");
    await expect(pick).toHaveValue("oleh.b", { timeout: 20_000 });
    await expect(page.locator("#step-runner")).not.toContainText("waiting to merge", { timeout: 20_000 });
    // The lead gets no command for it: it is Oleh's to run.
    await expect(page.locator("#step-assistant")).toContainText("You gave data-model to Oleh B.: they run it.");
    // Oleh reads it; he does not pick.
    await page.goto(`${DEMO}/features/order-webhooks?as=oleh.b&step=data-model`);
    await expect(page.locator("#step-runner")).toContainText("Oleh B.");
    await expect(page.locator("[data-assign-step]")).toHaveCount(0);
  });

  test("someone whose gate it is not sees no Sign off", async ({ page }) => {
    await step(page, "maksym.d", "order-webhooks", "tech-design");
    await expect(page.locator("#signoff")).toHaveCount(0);
  });

  test("the backend lead returns the technical design with a reason, on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await step(page, "taras.m", "order-webhooks", "tech-design");
    await page.click("#return");
    await expect(page.locator("#send-return")).toBeDisabled();
    await page.fill("#reason", "The retry policy needs an upper bound");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.click("#send-return");
    await expect(page.locator('[data-save="pending"]')).toBeVisible();
    await expect(page.locator(".sd")).toContainText("Returned", { timeout: 20_000 });
    // The gate waits again, and Home lists nothing unfinished.
    await expect(page.locator("#signoff")).toBeVisible();
    await page.goto(`${DEMO}/?as=taras.m`);
    await page.waitForSelector("#main h1");
    await expect(page.locator('[data-save="pending"], [data-save="refused"]')).toHaveCount(0);
  });

  test("whoever reworks a returned step answers that nothing had to change; the gate asks again, with the answer", async ({ page }) => {
    // tech-design of order-webhooks came back to Taras above: its runner, as the backend lead.
    await step(page, "taras.m", "order-webhooks", "tech-design");
    await page.click("#reply-open");
    await expect(page.locator("#reply-send")).toBeDisabled();
    await page.fill("#reply-why", "The upper bound is in §4.2 of sad.md: 24 hours, as the spec asks");
    await page.click("#reply-send");
    await expect(page.locator(".sd")).toContainText("Waiting for sign-off", { timeout: 20_000 });
    await expect(page.locator("#decide-why")).toContainText('Answered the return ("The retry policy needs an upper bound"): The upper bound is in §4.2 of sad.md');
  });

  test("the admin adds a person on the Team page; it merges and the person gets a script", async ({ page }) => {
    await page.goto(`${DEMO}/people?as=nazar.t`);
    await page.waitForSelector("#people");
    await page.click("#add-person");
    await expect(page.locator("#pf-save")).toBeDisabled();
    await page.fill("#pf-user", "anna.b");
    await page.fill("#pf-name", "Anna B.");
    await page.click('[data-role="dev"]'); // off: dev was the default
    await page.click('[data-role="qa"]');
    await page.selectOption("#pf-os", "windows");
    await page.click("#pf-save");
    await expect(page.locator("#people-saves")).toContainText("Add anna.b on the Team page");
    await expect(page.locator('#people tr[data-user="anna.b"]')).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-script="anna.b"]').click();
    await expect(page.locator('[data-shell="powershell"]')).toHaveAttribute("aria-pressed", "true"); // her system
    await expect(page.locator("#sc-text")).toContainText('$HubRoles     = "qa"');
  });

  test("someone who is not the admin cannot change people", async ({ page }) => {
    await page.goto(`${DEMO}/people?as=maksym.d`);
    await page.waitForSelector("#people");
    await expect(page.locator("#add-person")).toBeDisabled();
    await expect(page.locator("[data-edit], [data-remove]")).toHaveCount(0);
    await expect(page.locator(".note.warn")).toContainText("Only the admin changes people");
  });

  test("only the admin changes Settings; the others read them, with the reason", async ({ page }) => {
    await page.goto(`${DEMO}/settings?tab=checks&as=maksym.d`);
    await page.waitForSelector("#set-guard");
    await expect(page.locator("#main .note")).toContainText("Only the admin changes Settings");
    await expect(page.locator("#set-mode-advisory")).toBeDisabled();
    await expect(page.locator("#set-save")).toHaveCount(0);
  });

  test("the admin sets hub-guard to advisory and turns a check off; it merges and Settings shows it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${DEMO}/settings?tab=checks&as=nazar.t`);
    await page.waitForSelector("#set-guard");
    await expect(page.locator("#set-guard")).toContainText("enforce");
    await expect(page.locator("#set-save")).toHaveCount(0);
    await page.check("#set-mode-advisory");
    await page.uncheck("#set-check-pushers");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.click("#set-save");
    await expect(page.locator('[data-save="pending"]')).toContainText("Change Settings");
    await expect(page.locator("#set-guard .pill")).toHaveText("advisory", { timeout: 20_000 });
    await expect(page.locator("#set-guard")).toContainText("off: everyone who pushed");
    await expect(page.locator("#set-save")).toHaveCount(0);
  });

  test("the designer confirms the screens still hold after the spec changed: it merges and the mark goes", async ({ page }) => {
    await step(page, "daria.l", "bulk-order-export", "screens");
    await expect(page.locator('svg.flow [data-step="screens"]')).toHaveClass(/recheck/);
    await expect(page.locator("#recheck-screens")).toContainText("AC-04 changed in spec.md");
    await page.click('[data-confirm="screens"]');
    await expect(page.locator('svg.flow [data-step="screens"]')).not.toHaveClass(/recheck/, { timeout: 20_000 });
    await expect(page.locator("#recheck-screens")).toHaveCount(0);
    // The others are still to recheck: only the screens were confirmed.
    await expect(page.locator('svg.flow [data-step="plan-tests"]')).toHaveClass(/recheck/);
  });

  test("the PO says only the wording of the spec changed: every mark it caused goes", async ({ page }) => {
    await page.goto(`${DEMO}/features/bulk-order-export/documents?as=olena.k`);
    await page.waitForSelector("#validate");
    await expect(page.locator('.docbtn[data-doc="test-plan.md"]')).toContainText("needs validation");
    await page.click("#validate-wording");
    await expect(page.locator("#validate")).not.toHaveClass(/recheck/, { timeout: 20_000 });
    await expect(page.locator('.docbtn[data-doc="test-plan.md"]')).not.toContainText("needs validation");
    await page.goto(`${DEMO}/features/bulk-order-export?as=olena.k`);
    await page.waitForSelector("#steph");
    await expect(page.locator("svg.flow .node.recheck")).toHaveCount(0);
  });

  test("the PM changes a feature's title and adds a link; it merges and the page shows them", async ({ page }) => {
    await page.goto(`${DEMO}/features/returns-portal?as=maksym.d`);
    await page.waitForSelector("#steph");
    await page.click("#edit-details");
    await expect(page.locator("#df-save")).toBeDisabled();
    await page.fill("#df-title", "Returns portal for buyers");
    await page.fill("#df-figma", "https://figma.com/file/returns");
    // The issue key is enough: the hub makes it a link on the project's Jira.
    await page.fill("#df-jira", "SHOP-499");
    await page.click("#df-save");
    await expect(page.locator("h1")).toHaveText("Returns portal for buyers", { timeout: 20_000 });
    await expect(page.locator('a.btn[href="https://figma.com/file/returns"]')).toBeVisible();
    await expect(page.locator('a.btn[href="https://jira.example.com/browse/SHOP-499"]')).toHaveText("SHOP-499 ↗");
  });

  test("the PM names the teams and leads and the user interface at epic; it merges and the form shows them", async ({ page }) => {
    await page.goto(`${DEMO}/features/order-webhooks?as=maksym.d`);
    await page.waitForSelector("#steph");
    await page.click("#edit-details");
    await expect(page.locator('#df-teams [data-team="backend"]')).toBeChecked();
    await expect(page.locator("#df-ui")).not.toBeChecked();
    await page.check('#df-teams [data-team="web"]');
    await expect(page.locator('#df-teams [data-lead="web"]')).toHaveValue("petro.v");
    await page.check("#df-ui");
    await page.click("#df-save");
    await expect(page.locator("#details-form")).toHaveCount(0, { timeout: 5_000 });
    // Merged: feature.yaml on main has the teams and the user interface.
    const merged = () => page.evaluate(() => fetch("/api/features/order-webhooks").then((r) => r.json()).then((d: { feature: { teams: object; ui: boolean } }) => d.feature));
    await expect.poll(merged, { timeout: 20_000 }).toEqual(expect.objectContaining({ teams: { backend: { lead: "taras.m" }, web: { lead: "petro.v" } }, ui: true }));
    await page.reload();
    await page.waitForSelector("#steph");
    await page.click("#edit-details");
    await expect(page.locator('#df-teams [data-team="web"]')).toBeChecked();
    await expect(page.locator("#df-ui")).toBeChecked();
  });

  test("someone other than the PM or the admin sees no Edit details", async ({ page }) => {
    await page.goto(`${DEMO}/features/returns-portal?as=daria.l`);
    await page.waitForSelector("#steph");
    await expect(page.locator("#edit-details")).toHaveCount(0);
  });

  test("the admin adds a team on Settings; it merges and the next step is named", async ({ page }) => {
    await page.goto(`${DEMO}/settings?tab=teams&as=nazar.t`);
    await page.waitForSelector("#set-project");
    await page.click("#add-team");
    await page.fill("#tf-name", "Desktop");
    await page.fill("#tf-repo", "desktop-app");
    await page.selectOption("#tf-kind", "desktop");
    await page.click("#tf-save");
    await expect(page.locator("#team-next")).toContainText("node hub/cli.js connect-teams");
    await expect(page.locator("#set-project")).toContainText("shop/desktop-app", { timeout: 20_000 });
  });

  test("a person with two roles chooses the one to work in, for Home and Your guide", async ({ page }) => {
    await page.goto(`${DEMO}/people?as=nazar.t`);
    await page.waitForSelector("#people");
    await page.click("#add-person");
    await page.fill("#pf-user", "ivan.r");
    await page.fill("#pf-name", "Ivan R.");
    await page.click('[data-role="dev"]'); // off: dev was the default
    await page.click('[data-role="pm"]');
    await page.click('[data-role="qa"]');
    await page.click("#pf-save");
    await expect(page.locator('#people tr[data-user="ivan.r"]')).toBeVisible({ timeout: 20_000 });
    await page.goto(`${DEMO}/?as=ivan.r`);
    await page.waitForSelector("#workas");
    await expect(page.locator("#workas option")).toHaveText(["Project manager", "QA"]);
    await page.selectOption("#workas", "qa");
    await expect(page.locator("#main")).toContainText("in a second QA cycle");
    await page.click('.nb[data-page="help"]');
    await page.click('a.door[href*="/guide"]');
    // The guide of the other role they have: they work as it from then on.
    await expect(page.locator("#guide-role option", { hasText: ", you" })).toHaveCount(2);
    await page.selectOption("#guide-role", "pm");
    await expect(page.locator("#workas")).toHaveValue("pm");
  });

  test("the admin overrides a model's price on Settings; it merges and shows as an override", async ({ page }) => {
    await page.goto(`${DEMO}/settings?tab=prices&as=nazar.t`);
    await page.waitForSelector("#set-prices");
    const row = page.locator('#set-prices tr[data-model="claude-opus-5-5"]');
    await row.locator("[data-edit-price]").click();
    await row.locator('input[aria-label="claude-opus-5-5 output"]').fill("18");
    await row.locator("[data-save-price]").click();
    await expect(row).toContainText("override", { timeout: 20_000 });
    await expect(row).toContainText("$18");
  });

  test("the admin edits a team on Settings, and cannot remove one people are still in", async ({ page }) => {
    await page.goto(`${DEMO}/settings?tab=teams&as=nazar.t`);
    await page.waitForSelector("#teams");
    const web = page.locator('#teams tr[data-team-row="web"]');
    await web.locator("[data-edit-team]").click();
    await web.locator('input[aria-label="Test command"]').fill("npm run test:web");
    await web.locator("[data-save-team]").click();
    await expect(web).toContainText("npm run test:web", { timeout: 20_000 });
    // Petro is in the web team: removing it is refused, with the reason, before anything is pushed.
    await web.locator("[data-remove-team]").click();
    await web.locator("[data-confirm-remove]").click();
    await expect(page.locator("#set-project .problem")).toContainText("petro.v is in team web");
  });

  test("the designer sets the feature's Figma page, the one field of feature.yaml theirs; it merges and the header links to it", async ({ page }) => {
    await page.goto(`${DEMO}/features/returns-portal?as=daria.l`);
    await page.waitForSelector("#steph");
    await expect(page.locator("#edit-details")).toHaveCount(0);
    await page.click("#edit-figma");
    await page.fill("#ff-figma", "https://example.com/not-figma");
    await expect(page.locator("#figma-form .reason")).toContainText("not a Figma link");
    await expect(page.locator("#ff-save")).toBeDisabled();
    await expect(page.locator("#figma-form .note code").first()).toContainText("returns-portal — ");
    await page.fill("#ff-figma", "https://www.figma.com/design/SHOPa7Kq/Marketplace?node-id=40-0");
    await page.click("#ff-save");
    await expect(page.locator('.fhead a.btn[href*="node-id=40-0"]')).toHaveText("Figma ↗", { timeout: 20_000 });
  });

  test("the admin moves the project from Jira to TaskMe on Settings; the PM then links a feature to its TaskMe list", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${DEMO}/settings?as=nazar.t`);
    await expect(page.locator("#set-tracker-type")).toHaveValue("jira");
    await page.locator('[data-tool-kind="tracker-type"] summary').click();
    await page.fill("#set-jira-key", "");
    await expect(page.locator("#set-save")).toBeDisabled();
    await expect(page.locator(".reason", { hasText: "Jira needs an address and a project key" })).toBeVisible();
    await page.selectOption("#set-tracker-type", "taskme");
    await page.check("#set-copy-tasks");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.click("#set-save");
    await expect(page.locator("#set-bar")).toHaveCount(0, { timeout: 20_000 });
    // The choice gave the assistants TaskMe's server too, for the roles that use it.
    await page.reload();
    await expect(page.locator("#set-tracker-type")).toHaveValue("taskme");
    await expect(page.locator('[data-tool-kind="tracker-type"] .pill')).toHaveText("On for the project");
    await expect(page.locator('[data-mcp-role="taskme:qa"]')).toBeChecked();

    await page.goto(`${DEMO}/guide?as=nazar.t&role=pm`);
    await expect(page.locator("#main")).toContainText("/hub:copy <slug>");

    await page.goto(`${DEMO}/features/bulk-order-export?as=nazar.t`);
    await page.click("#edit-details");
    await page.fill("#df-taskme", "https://app.taskme.pro/list?id=l-7");
    await page.click("#df-save");
    await expect(page.locator('a.btn[href="https://app.taskme.pro/list?id=l-7"]')).toHaveText("TaskMe ↗", { timeout: 20_000 });
  });

  test("restrictions: a lead adds one for the team and cannot touch the project's; the admin picks a preset", async ({ page }) => {
    await page.goto(`${DEMO}/settings?tab=limits&as=petro.v`);
    // A lead starts at their own team.
    await expect(page.locator("#limit-scope")).toHaveValue("web");
    await expect(page.locator("#limits-project [data-drop]")).toHaveCount(0);
    await page.fill("#try-text", "npm run deploy -- --prod");
    await expect(page.locator("#try-answer")).toContainText("No restriction");
    await page.click("#limit-add");
    await expect(page.locator("#lm-add")).toBeDisabled();
    await page.fill("#lm-which", "npm run deploy");
    await page.fill("#lm-why", "Only the pipeline deploys");
    await page.click("#lm-add");
    await expect(page.locator("#try-answer")).toContainText("Only the pipeline deploys");
    await page.click("#limit-save");
    await expect(page.locator("#limit-bar")).toHaveCount(0, { timeout: 20_000 });
    await page.reload();
    await expect(page.locator("#limits")).toContainText("npm run deploy");
    await page.selectOption("#limit-scope", "project");
    await expect(page.locator("#limits h2")).toHaveText("What no assistant may do");
    await expect(page.locator("#limit-add")).toHaveCount(0);

    await page.goto(`${DEMO}/settings?tab=limits&as=nazar.t`);
    await expect(page.locator("#limit-preset")).toHaveValue("own");
    await page.selectOption("#limit-preset", "careful");
    await expect(page.locator('[data-limit="Commands"]')).toContainText("npm publish");
    await page.click("#limit-save");
    await expect(page.locator("#limit-bar")).toHaveCount(0, { timeout: 20_000 });
    await page.reload();
    await expect(page.locator("#limit-preset")).toHaveValue("careful");
  });

  test("servers: QA holds one for a feature and its holder frees it; the admin adds one; a developer gives QA a build", async ({ page }) => {
    await page.goto(`${DEMO}/releases?tab=servers&as=iryna.s`);
    await expect(page.locator("#servers-free")).toHaveText("2 of 3 free");
    await page.click('[data-hold="dev-1"]');
    await expect(page.locator("#hd-save")).toBeDisabled();
    await page.selectOption("#hd-feature", "bulk-order-export");
    await page.click("#hd-save");
    const dev1 = page.locator('[data-server="dev-1"]');
    await expect(dev1).toHaveAttribute("data-state", "held", { timeout: 20_000 });
    // Another team's developer cannot free it, and takes a place in the line.
    await page.goto(`${DEMO}/releases?tab=servers&as=andrii.p`);
    await expect(dev1.locator("[data-free]")).toHaveCount(0);
    await page.click('[data-wait="dev-1"]');
    await expect(page.locator('#hd-feature option[value="bulk-order-export"]')).toHaveCount(0);
    await page.selectOption("#hd-feature", "tasks-issues");
    await page.click("#hd-save");
    await expect(dev1.locator('[data-next="tasks-issues"]')).toContainText("Next: Tasks & issues in the Marketplace admin, you", { timeout: 20_000 });
    await page.click('[data-leave="tasks-issues"]');
    await expect(dev1.locator("[data-next]")).toHaveCount(0, { timeout: 20_000 });
    await page.goto(`${DEMO}/releases?tab=servers&as=iryna.s`);
    await page.click('[data-free="dev-1"]');
    await expect(dev1).toHaveAttribute("data-state", "free", { timeout: 20_000 });

    await page.goto(`${DEMO}/settings?tab=servers&as=nazar.t`);
    await page.click('[data-edit-server="dev-2"]');
    await expect(page.locator("#sv-remove")).toBeDisabled();
    await page.click("#server-dialog [data-close]");
    await page.click("#server-add");
    await page.fill("#sv-id", "dev-3");
    await page.fill("#sv-url", "https://me:pw@dev-3.shop.example");
    await expect(page.locator("#sv-save")).toBeDisabled();
    await page.fill("#sv-url", "https://dev-3.shop.example");
    await page.selectOption("#sv-team", "web");
    await page.click("#sv-save");
    await expect(page.locator('[data-server-row="dev-3"]')).toContainText("Web", { timeout: 20_000 });

    await page.goto(`${DEMO}/features/tasks-issues/qa?as=sofiia.h`);
    await expect(page.locator('[data-where="dev-2"]')).toContainText("held for this feature");
    await page.click("#wt-build");
    await page.fill("#bd-url", "https://testflight.apple.com/join/shopadmin2");
    await page.fill("#bd-version", "2.31.0 (520)");
    await page.click("#bd-save");
    await expect(page.locator('[data-where="build-ios"]')).toContainText("2.31.0 (520)", { timeout: 20_000 });
  });

  test("releases by team: Ops ships a fix with its notes, a mobile lead prepares an app, and the feature shows each team", async ({ page }) => {
    await page.goto(`${DEMO}/releases?as=bohdan.r`);
    // The web release is going out already, so the waiting fix starts a new one.
    await page.click('[data-waiting="staff-permissions/BUG-0005"] button');
    await expect(page.locator('[data-pick="staff-permissions/BUG-0005"]')).toBeChecked();
    await page.fill("#rn-version", "v2.31.2");
    await page.click("#rn-save");
    await expect(page.locator('[data-team-release="web-v2-31-2"]')).toContainText("1 fix", { timeout: 20_000 });
    await expect(page.locator("#release-waiting")).toHaveCount(0);
    await page.click('[data-team-release="web-v2-31-2"] a');
    await expect(page.locator("#tr-text")).toHaveValue("Fixed:\n• The search forgets the filter");
    await page.fill("#tr-text", "Search now remembers your filter.");
    await page.click("#tr-save");
    await expect(page.locator("#tr-save")).toBeDisabled({ timeout: 20_000 });
    await expect(page.locator('#tr-stages [data-stage="10"]')).toBeEnabled({ timeout: 20_000 });
    await page.click('#tr-stages [data-stage="10"]');
    await expect(page.locator("#tr-items")).toContainText("already going out", { timeout: 20_000 });
    await page.reload();
    await expect(page.locator("#tr-text")).toHaveValue("Search now remembers your filter.");
    await expect(page.locator("[data-out]")).toHaveCount(0);

    // The lead of Android releases the app; Ops only reads.
    await page.goto(`${DEMO}/releases?as=andrii.p`);
    await page.click("#release-new");
    await expect(page.locator("#rn-team option")).toHaveText(["Android"]);
    await page.fill("#rn-version", "2.32.0");
    await page.check('[data-pick="tasks-issues"]');
    await page.click("#rn-save");
    await page.click('[data-team-release="android-2-32-0"] a', { timeout: 20_000 });
    await expect(page.locator('#tr-stages [data-stage="10"]')).toBeDisabled();
    await expect(page.locator("#tr-out")).toContainText("not ready");
    await page.goto(`${DEMO}/features/tasks-issues/release?as=bohdan.r`);
    await page.locator('[data-step="out"] .rhead').click();
    await expect(page.locator('[data-feature-team="android"]')).toContainText("2.32.0");
    await expect(page.locator('[data-feature-team="ios"]')).toContainText("in no release yet");
    await expect(page.locator("#rollout")).toHaveCount(0);
    // One line for the feature: how many of its teams are live, not the percent of the slowest.
    await page.goto(`${DEMO}/releases?as=bohdan.r`);
    await expect(page.locator('#releases tr[data-release="tasks-issues"]')).toContainText(/0 of \d teams live/);
    await expect(page.locator('#releases tr[data-release="tasks-issues"]')).toContainText("Android 2.32.0");
    await page.goto(`${DEMO}/releases/android-2-32-0?as=bohdan.r`);
    await expect(page.locator("#tr-text")).toHaveAttribute("readonly", "");
    await page.goto(`${DEMO}/releases/android-2-32-0?as=andrii.p`);
    await page.click("text=Remove this release");
    await page.click("#tr-remove");
    await expect(page).toHaveURL(/\/releases\?/, { timeout: 20_000 });
  });

  test("QA fails a criterion: the check and its new bug are saved together, and a pass closes the bug that was fixed", async ({ page }) => {
    await page.goto(`${DEMO}/features/tasks-issues/qa?as=iryna.s`);
    await page.click('[data-cell="AC-02|web"] [data-verdict="fail"]');
    await expect(page.locator("#qa-bar")).toContainText("Write what you saw for AC-02");
    await expect(page.locator("#vf-save")).toBeDisabled();
    await page.selectOption('[data-fail="AC-02|web"] [data-verdict-bug]', "new");
    await page.fill('[data-fail="AC-02|web"] [data-seen]', "The due date is lost");
    await expect(page.locator("#qa-bar")).toContainText("Files a bug too");
    await page.click("#vf-save");
    const filed = page.locator("[data-strip]", { hasText: "The due date is lost" });
    await expect(filed).toContainText("Web fixes it", { timeout: 20_000 });
    await expect(page.locator('[data-cell="AC-02|web"] [data-verdict="fail"]')).toHaveAttribute("aria-pressed", "true");
    const id = (await filed.getAttribute("data-strip"))!;
    // The team fixed it; QA passes the row and the bug closes with it.
    await page.click("#fold-bugs > summary");
    const status = page.locator("#bugs tr", { hasText: id }).locator("select");
    await status.selectOption("retest");
    await expect(filed).toContainText("Pass closes it", { timeout: 20_000 });
    await page.click('[data-cell="AC-02|web"] [data-verdict="pass"]');
    await page.click("#vf-save");
    await expect(filed).toHaveCount(0, { timeout: 20_000 });
    await expect(status).toHaveValue("closed", { timeout: 20_000 });
  });

  test("QA adds a test case, changes it and removes it; the admin adds a QA group with its own repository", async ({ page }) => {
    await page.goto(`${DEMO}/features/tasks-issues/qa?as=iryna.s`);
    await page.click("#fold-cases > summary");
    await expect(page.locator("#cases-bare")).toContainText("AC-03");
    await page.click("#cases-ask");
    await expect(page.locator("#cases-command")).toContainText("/hub:cases tasks-issues");
    await page.click("#case-add");
    await page.fill("#tc-title", "Assign the same person twice");
    await expect(page.locator("#tc-save")).toBeDisabled();
    await page.fill("#tc-expect", "One notification");
    await page.selectOption("#tc-ac", "AC-03");
    await page.selectOption("#tc-run", "autotest");
    await page.click("#tc-save");
    const added = page.locator('[data-case="TC-0003"]');
    await expect(added).toContainText("To write", { timeout: 20_000 });
    await expect(page.locator("#cases-bare")).not.toContainText("AC-03");
    await added.locator("button").click();
    await page.fill("#tc-test", "e2e/assign.spec.ts");
    await page.click("#tc-save");
    await expect(added.locator(".pill")).toHaveText("Autotest", { timeout: 20_000 });
    await added.locator("button").click();
    await page.click("#tc-remove");
    await expect(added).toHaveCount(0, { timeout: 20_000 });
    // A developer reads a case and changes nothing.
    await page.goto(`${DEMO}/features/tasks-issues/qa?as=petro.v`);
    await page.click("#fold-cases > summary");
    await expect(page.locator("#case-add")).toHaveCount(0);
    await page.locator('[data-case="TC-0001"] button').click();
    await expect(page.locator("#tc-title")).toBeDisabled();

    await page.goto(`${DEMO}/settings?tab=teams&as=nazar.t`);
    await page.click("#qa-add");
    await page.fill("#qg-name", "API");
    await page.check('[data-member="iryna.s"]');
    await page.check('[data-checks="backend"]');
    await page.selectOption("#qg-where", "own");
    await page.fill("#qg-repo", "qa-api");
    await page.click("#qg-save");
    await expect(page.locator("#qa-next")).toContainText("connect-teams");
    await expect(page.locator('[data-qa-group="qa-api"]')).toContainText("shop/qa-api", { timeout: 20_000 });
    // The group that checks the backend gives it a column, and its repository a line among the runs.
    await page.goto(`${DEMO}/features/tasks-issues/qa?as=iryna.s`);
    await expect(page.locator("#matrix th").last()).toHaveText("Backend");
    await expect(page.locator("#qa")).toContainText("QA API");
    await page.goto(`${DEMO}/settings?tab=teams&as=nazar.t`);
    // A server names the group: its tests run after a deploy, by lines the page gives the team.
    await page.goto(`${DEMO}/settings?tab=servers&as=nazar.t`);
    await page.click('[data-edit-server="api-dev-1"]');
    await expect(page.locator("#sv-tests")).not.toContainText("Clients");
    await page.check('[data-sv-tests="qa-api"]');
    await page.click("#sv-save");
    await expect(page.locator('[data-server-row="api-dev-1"]')).toContainText("QA API", { timeout: 20_000 });
    await page.click("#deploy-lines summary");
    await page.selectOption("#dl-server", "api-dev-1");
    await expect(page.locator("#deploy-lines pre")).toContainText("qa-api-on-api-dev-1:");
    await expect(page.locator("#deploy-lines pre")).toContainText("/qa-api, branch: $CI_COMMIT_REF_NAME }");
    // A group that goes takes its tests off the server.
    await page.goto(`${DEMO}/settings?tab=teams&as=nazar.t`);
    await page.click('[data-edit-qa="qa-api"]');
    await page.click("#qg-remove");
    await expect(page.locator('[data-qa-group="qa-api"]')).toHaveCount(0, { timeout: 20_000 });
    await page.goto(`${DEMO}/settings?tab=assistants&as=nazar.t`);
    await expect(page.locator('[data-way="sdd"]')).toHaveAttribute("data-state", "used");
    await expect(page.locator('#ways [data-state="later"]')).toHaveCount(4);
  });

  test("the admin moves the messages to Discord: the page names the variable, asks for no address, and saves", async ({ page }) => {
    await page.goto(`${DEMO}/settings?as=nazar.t`);
    const row = page.locator('[data-tool-kind="notify"]');
    await expect(row.locator(".pill").first()).toHaveText("Connected");
    await row.locator("#set-notify").selectOption("discord");
    await expect(row.locator(".set-steps code")).toHaveText("HUB_DISCORD_WEBHOOK");
    await page.fill("#set-channel", "https://discord.com/api/webhooks/1/x");
    await expect(page.locator("#set-save")).toBeDisabled();
    await page.fill("#set-channel", "#releases");
    await page.check("#set-quiet");
    await page.fill("#set-quiet-from", "19:00");
    await page.selectOption("#set-remind", "2");
    await expect(page.locator("#set-weekends")).toBeChecked();
    await page.selectOption("#set-send", "releases");
    await page.click("#set-save");
    await expect(page.locator("#set-bar")).toHaveCount(0, { timeout: 20_000 });
    await page.reload();
    await expect(row.locator("#set-notify")).toHaveValue("discord");
    await expect(page.locator("#set-quiet-from")).toHaveValue("19:00");
    await expect(row.locator(".pill").first()).toHaveText("Needs its address");
  });

  test("the admin turns a tool off for the assistants on Settings; it merges", async ({ page }) => {
    await page.goto(`${DEMO}/settings?as=nazar.t`);
    const pw = page.locator('[data-tool-kind="browser"]');
    await expect(pw.locator("select")).toHaveValue("playwright");
    await pw.locator("select").selectOption("none");
    await expect(page.locator("#set-bar")).toContainText("1 change");
    await page.click("#set-save");
    await expect(page.locator("#set-bar")).toHaveCount(0, { timeout: 20_000 });
    await page.goto(`${DEMO}/settings?as=maksym.d`);
    await expect(pw.locator("select")).toHaveValue("none");
    await expect(pw.locator("select")).toBeDisabled();
  });
});

test("opening or reloading a page asks the server to pull what others merged", async ({ page }) => {
  const pulled = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/actions/pull");
  await page.goto(`${DEMO}/?as=olena.k`);
  expect((await (await pulled).response())?.status()).toBe(200);
  const again = page.waitForRequest((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/actions/pull");
  await page.reload();
  await again;
});
