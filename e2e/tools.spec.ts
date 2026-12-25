// The person's assistant and its tools on Your guide, the console's buttons when something is missing, and the Adopt
// page. The demo server on 4198 runs the stand-in assistant in e2e/bin, which answers the hub's checks.

import { expect, test, type Page } from "@playwright/test";

async function ready(page: Page) {
  await page.waitForSelector("#main", { state: "attached" });
  await page.waitForFunction(() => !document.body.innerText.includes("Loading"));
}

test("Your guide shows QA's tools: the assistant, the engine, a server waiting for a sign-in, and one the hub adds", async ({ page }) => {
  await page.goto("/guide?as=iryna.s");
  await ready(page);
  const tools = page.locator("#your-tools");
  await expect(tools.locator('[data-tool="assistant"]')).toContainText("Claude Code 2.1.301", { timeout: 20_000 });
  await expect(tools.locator('[data-tool="engine"]')).toHaveAttribute("data-state", "ok");
  const figma = tools.locator('[data-tool="mcp:figma"]');
  await expect(figma).toContainText("waits for you to sign in");
  await expect(figma.locator(".cmd code").first()).toContainText("type /mcp, choose figma");
  // The browser for staging is not added yet: the hub adds it with the person's own CLI, then reads again.
  const pw = tools.locator('[data-tool="mcp:playwright"]');
  await expect(pw).toHaveAttribute("data-state", "todo");
  await pw.locator("[data-fix]").click();
  await expect(pw).toHaveAttribute("data-state", "ok", { timeout: 20_000 });
  await expect(pw).toContainText("Playwright works in Claude Code");
  // The designer's guide lists Figma and not QA's browser.
  await page.goto("/guide?as=daria.l");
  await ready(page);
  await expect(page.locator('#your-tools [data-tool="mcp:figma"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#your-tools [data-tool="mcp:playwright"]')).toHaveCount(0);
});

test("the page Import existing work tells each role which source to read, and why not for the others", async ({ page }) => {
  await page.goto("/adopt?as=daria.l");
  await ready(page);
  await expect(page.locator('#adopt-sources [data-source="figma"] code')).toHaveText("/hub:adopt figma");
  await expect(page.locator('#adopt-sources [data-source="jira"] .reason')).toContainText("For PO / Analyst or Project manager");
  await expect(page.locator("#adopt-none")).toContainText("No source was read yet");
  await page.goto("/adopt?as=petro.v");
  await ready(page);
  await expect(page.locator('#adopt-sources [data-source="repos"] code')).toHaveText("/hub:adopt repos");
});

test("help explains /hub:connect and /hub:adopt", async ({ page }) => {
  await page.goto("/guide?as=daria.l");
  await ready(page);
  // The command is in the tools list, and in the guide when Figma waits for a sign-in: either opens the same help.
  await page.evaluate(() => document.querySelectorAll("#main details").forEach((d) => ((d as HTMLDetailsElement).open = true)));
  await page.locator('#main [data-info="/hub:connect figma"]').first().click();
  await expect(page.locator("[role=dialog]")).toContainText("Set up the tools of your role");
});
