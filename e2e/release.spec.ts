// Phase 3 is done when a feature goes from staging to released with the site as the only tracker. On a demo of
// its own (fixture release-walk: one shipped web feature, green in CI, no watch period), each person does their part
// on the site; every save is a merge request that the demo's stand-in for GitLab judges with hub-guard and merges.

import { expect, test, type Page } from "@playwright/test";

const DEMO = "http://127.0.0.1:4189";
const SLUG = "gift-cards";

async function open(page: Page, who: string, tab: "qa" | "release" | "") {
  await page.goto(`${DEMO}/features/${SLUG}${tab ? `/${tab}` : ""}?as=${who}`);
  await page.waitForSelector(tab ? `#${tab}` : "svg.flow");
}
/** Waits until the save is made and then merged: it shows as waiting to merge, then no longer. */
async function merged(page: Page) {
  await expect(page.locator('[data-save="pending"]').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-save="pending"]')).toHaveCount(0, { timeout: 20_000 });
}
const now = (page: Page) => page.locator(".now");
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`);
/** Opens a step of the way that is not on now. */
const openStep = (page: Page, id: string) => step(page, id).locator(".rhead").click();

test("a feature goes from staging to released on the site", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, "bohdan.r", "");
  await expect(now(page)).toHaveAttribute("data-now-step", "staging");

  // Ops: the smoke check passed on staging.
  await open(page, "bohdan.r", "release");
  await page.click('[data-smoke="passed"]');
  await merged(page);
  await expect(step(page, "staging")).toHaveAttribute("data-state", "done");
  await expect(step(page, "qa")).toHaveAttribute("data-state", "now");

  // QA: a verdict for every criterion, then the sign-off of verify.
  await open(page, "iryna.s", "qa");
  await expect(page.locator("#signoff")).toBeDisabled();
  await expect(page.locator("#qa-bar")).toContainText("to sign off");
  // Every row is marked first and saved once, in one merge request.
  await expect(page.locator("#vf-save")).toHaveCount(0);
  for (const b of await page.locator('#matrix [data-verdict="pass"]').all()) await b.click();
  await page.click("#vf-save");
  await merged(page);
  await expect(page.locator('[data-cell="AC-01|web"] [data-verdict="pass"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#qa-bar")).toContainText("Everything passes");
  await page.click("#signoff");
  await page.click("#signoff-confirm");
  await merged(page);

  // QA: autotests are green in CI, so the final check is QA's: pass to release.
  await expect(page.locator("#decide-pass")).toBeVisible({ timeout: 20_000 });
  await page.click("#decide-pass");
  await merged(page);
  await expect(page.locator("#qa-bar")).toContainText("Passed to release");
  await expect(page.locator("#qa .history")).toContainText("passed");

  // PO accepts, then the PM gives the go.
  await open(page, "olena.k", "release");
  await page.click("#signoff");
  await page.click("#signoff-confirm");
  await merged(page);
  await open(page, "maksym.d", "release");
  await page.click('[data-go="go"]');
  await merged(page);
  await expect(step(page, "go")).toContainText("PM said go");

  // Ops: the checklist, then the rollout to 100%, which starts (and, with no watch period, ends) the watch.
  await open(page, "bohdan.r", "release");
  const items = await page.locator("[data-item]").count();
  expect(items).toBe(4);
  await expect(page.locator("#release-save")).toHaveCount(0);
  for (let k = 0; k < items; k++) await page.locator("[data-item]").nth(k).check();
  await page.click("#more-item");
  await page.fill("#new-item", "Tell the support team");
  await page.click("#add-item");
  await page.locator('[data-item="Tell the support team"]').check();
  // The version each team shipped, saved together with the checklist: one merge request.
  const web = page.locator('#versions label[data-team="web"]');
  await web.locator("input").fill("admin build 870");
  await expect(page.locator("#release-save")).toHaveText("Save 6 changes");
  await page.click("#release-save");
  await merged(page);
  // The step is done and folds; it opens again to read.
  await expect(step(page, "prod")).toHaveAttribute("data-state", "done");
  await openStep(page, "prod");
  await expect(web.locator("input")).toHaveValue("admin build 870");
  await expect(page.locator("[data-item]:checked")).toHaveCount(5);
  await expect(page.locator("#release-save")).toHaveCount(0);
  await page.click('[data-stage="100"]');
  await merged(page);
  await expect(step(page, "out")).toHaveAttribute("data-state", "done");
  await openStep(page, "watch");
  await expect(page.locator("#watch")).toContainText("watch period over");

  await open(page, "bohdan.r", "");
  await expect(now(page)).toContainText("Released");
});

test("each role sees only its own controls on the release, with the reason", async ({ page }) => {
  await open(page, "iryna.s", "release");
  for (const id of ["staging", "go"]) if (!(await page.locator(`#${id}`).count())) await openStep(page, id);
  await expect(page.locator('[data-go="go"]')).toBeDisabled();
  await expect(page.locator("#go")).toContainText("Only the PM gives the go or the no-go.");
  await expect(page.locator('[data-smoke="passed"]')).toBeDisabled();
  await expect(page.locator("#staging")).toContainText("Only Ops changes this.");
});
