// Light edits of a feature's documents, on a demo project of its own: who may edit which document, the editor's
// tools, the check as it is typed, and a save that merges through the demo's stand-in for GitLab.

import { expect, test, type Page } from "@playwright/test";

const DEMO = "http://127.0.0.1:4193";

async function doc(page: Page, who: string, slug: string, path: string) {
  await page.goto(`${DEMO}/features/${slug}/documents?as=${who}&doc=${encodeURIComponent(path)}`);
  await page.waitForSelector(`[data-doc="${path}"][aria-pressed="true"]`);
}

test.describe.serial("light edits of documents", () => {
  test("a document someone else keeps is read only, with the reason", async ({ page }) => {
    await doc(page, "daria.l", "returns-portal", "spec.md");
    await expect(page.locator("#doc-edit")).toHaveCount(0);
    await expect(page.locator("#doc-edit-why")).toContainText("the PO keeps this document");
    await doc(page, "olena.k", "returns-portal", ".size");
    await expect(page.locator("#doc-edit-why")).toContainText("classify-size");
  });

  test("the toolbar formats the selection and lists continue on Enter", async ({ page }) => {
    await doc(page, "olena.k", "returns-portal", "spec.md");
    await page.click("#doc-edit");
    const ta = page.locator("#doc-text");
    const before = await ta.inputValue();
    // Select "Customers" and make it bold.
    await ta.evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf("Customers");
      el.focus();
      el.setSelectionRange(at, at + "Customers".length);
    });
    await page.click('[data-tool="bold"]');
    await expect(ta).toHaveValue(before.replace("Customers ask", "**Customers** ask"));
    await page.click('[data-tool="undo"]');
    await expect(ta).toHaveValue(before);
    // Enter at the end of a criterion starts the next list item.
    await ta.evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf("confirms the items.") + "confirms the items.".length;
      el.focus();
      el.setSelectionRange(at, at);
    });
    await page.keyboard.press("Enter");
    expect(await ta.inputValue()).toContain("confirms the items.\n- ");
    await page.click('[data-tool="undo"]');
    await expect(ta).toHaveValue(before);
    page.once("dialog", (d) => void d.accept());
    await page.click("#doc-cancel");
    await expect(page.locator("#doc-editor")).toHaveCount(0);
  });

  test("the PO's new criterion is refused; a rewording saves once she says only the wording changed", async ({ page }) => {
    await doc(page, "olena.k", "returns-portal", "spec.md");
    await page.click("#doc-edit");
    const ta = page.locator("#doc-text");
    const base = await ta.inputValue();
    await ta.fill(base.replace("\n\n## 8. Open questions", "\n- **AC-06** The label is valid for 30 days.\n\n## 8. Open questions"));
    await expect(page.locator('[data-edit="blocked"]')).toContainText("AC-06 is new");
    await expect(page.locator("#doc-save")).toBeDisabled();

    await ta.fill(base.replace("within 14 days of delivery", "within 14 days after delivery"));
    await expect(page.locator('[data-edit="clean"]')).toBeVisible();
    await expect(page.locator("#edit-ids")).toContainText("14 days after delivery");
    await expect(page.locator(".meaning")).toContainText("/hub:run clarify returns-portal");
    await expect(page.locator("#doc-save")).toBeDisabled();
    await page.click("#doc-view-changes");
    await expect(page.locator("#doc-diff .dl.add")).toContainText("14 days after delivery");
    await page.check("#doc-wording input");
    await expect(page.locator("#doc-save")).toBeEnabled();
    await page.click("#doc-save");
    await expect(page.locator("#doc-editor")).toHaveCount(0);
    // The demo's stand-in host merges it once hub-guard passes; the document then shows the new words.
    await expect(page.locator(".md")).toContainText("within 14 days after delivery", { timeout: 30_000 });
  });

  test("the designer's edit of the flows says the screens will need validation", async ({ page }) => {
    await doc(page, "daria.l", "tasks-issues", "ux-flows.md");
    await page.click("#doc-edit");
    const ta = page.locator("#doc-text");
    await ta.fill((await ta.inputValue()).replace("Covers AC-01 and AC-04.", "Covers AC-01, AC-04 and AC-09."));
    await expect(page.locator('[data-edit="warnings"]')).toContainText("AC-09 is named here, but the spec does not define it");
    await expect(page.locator('[data-effect="mark:screens"]')).toContainText('screens.md will show "needs validation"');
    await page.check("#doc-wording input");
    await expect(page.locator('[data-effect="mark:screens"]')).toContainText("no validation needed");
  });
});
