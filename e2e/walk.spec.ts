// Walks the demo site as every person, on every page, tab and command help dialog, at a desktop and a phone
// width: no script errors, and no sideways scroll of the page (prototypes/hub/test_walk.py does the same).

import { expect, test, type Page } from "@playwright/test";

const PEOPLE = ["olena.k", "maksym.d", "daria.l", "taras.m", "oleh.b", "petro.v", "andrii.p", "sofiia.h", "iryna.s", "bohdan.r", "nazar.t"];
const FEATURES = ["tasks-issues", "bulk-order-export", "returns-portal", "order-notes-fix", "staff-permissions", "order-webhooks"];
const VIEWPORTS = [
  { name: "desktop", width: 1366, height: 820 },
  { name: "phone", width: 390, height: 800 },
];

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function ready(page: Page) {
  await page.waitForSelector("#main", { state: "attached" });
  await page.waitForFunction(() => !document.body.innerText.includes("Loading"));
}

for (const vp of VIEWPORTS) {
  test(`every role and page at ${vp.name} width`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
    const bad: string[] = [];
    const check = async (where: string) => {
      const o = await overflow(page);
      if (o > 0) bad.push(`${where}: ${o}px sideways`);
    };
    let dialogs = 0;
    let tasks = 0;
    const openHelp = async (where: string) => {
      // The folded commands too.
      await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>("#main details").forEach((d) => (d.open = true)));
      const n = await page.locator("#main [data-info]").count();
      for (let k = 0; k < n; k++) {
        await page.locator("#main [data-info]").nth(k).click();
        await expect(page.locator("#dlg .dlg")).toBeVisible();
        dialogs++;
        const inner = await page.evaluate(() => {
          const d = document.querySelector(".dlg")!;
          return d.scrollWidth - d.clientWidth;
        });
        if (inner > 1) bad.push(`${where} help ${k}: dialog scrolls sideways`);
        await check(`${where} help ${k}`);
        await page.keyboard.press("Escape");
        await expect(page.locator("#dlg")).toHaveCount(0);
      }
    };

    for (const person of PEOPLE) {
      await page.goto(`/?as=${person}`);
      await ready(page);
      await expect(page.locator("h1")).toHaveText("Home");
      await check(`${person} home`);

      // Every action opens as a task page over Home; its commands open help over it; Escape closes help, then the page.
      const actions = await page.locator("[data-task]").count();
      for (let k = 0; k < actions; k++) {
        await page.locator("[data-task]").nth(k).click();
        await expect(page.locator("#sheet .sheet")).toBeVisible();
        await page.waitForFunction(() => !document.querySelector("#sheet")!.textContent!.includes("Loading"));
        tasks++;
        const sw = await page.evaluate(() => {
          const s = document.querySelector(".sheet")!;
          return s.scrollWidth - s.clientWidth;
        });
        if (sw > 1) bad.push(`${person} task ${k}: the task page scrolls sideways (${sw}px)`);
        await check(`${person} task ${k}`);
        const infos = await page.locator("#sheet [data-info]").count();
        for (let j = 0; j < infos; j++) {
          await page.locator("#sheet [data-info]").nth(j).click();
          await expect(page.locator("#dlg .dlg")).toBeVisible();
          dialogs++;
          await page.keyboard.press("Escape");
          await expect(page.locator("#dlg")).toHaveCount(0);
          await expect(page.locator("#sheet .sheet")).toBeVisible();
        }
        await page.keyboard.press("Escape");
        await expect(page.locator("#sheet")).toHaveCount(0);
      }

      // On a phone the pages are behind the menu button.
      const nav = async (id: string) => {
        if (vp.name === "phone") await page.click("#menu-toggle");
        await page.click(`.nb[data-page="${id}"]`);
      };
      await nav("help");
      await expect(page.locator("h1")).toHaveText("Help");
      await check(`${person} help`);
      await page.click('a.door[href*="/guide"]');
      await expect(page.locator("h1")).toHaveText("Your guide");
      // Your tools fills in once the server has read the assistant: count the help buttons after that.
      await expect(page.locator('#your-tools [data-tool="assistant"]')).toBeAttached({ timeout: 20_000 });
      await check(`${person} guide`);
      await openHelp(`${person} guide`);

      // Team, and a setup script in both shells.
      await nav("people");
      await expect(page.locator("h1")).toHaveText("Team");
      await expect(page.locator("#people tbody tr")).toHaveCount(11);
      await check(`${person} people`);
      if (person === "nazar.t") {
        await page.click("#add-person");
        await expect(page.locator("#person-form")).toBeVisible();
        await check(`${person} people form`);
        await page.click("#person-form .btn:not(.pri)");
      } else await expect(page.locator("#add-person")).toBeDisabled();
      await page.locator('[data-script="iryna.s"]').click();
      await expect(page.locator("h1")).toHaveText("Setup script");
      await expect(page.locator("#sc-text")).toContainText('HUB_USER="iryna.s"');
      await check(`${person} script bash`);
      await page.click('[data-shell="powershell"]');
      await expect(page.locator("#sc-text")).toContainText('$HubUser      = "iryna.s"');
      await check(`${person} script powershell`);

      await nav("features");
      await expect(page.locator("h1")).toContainText("Features");
      // Import existing work, from Features: which source each role reads, mid-project.
      await page.click('#main a[href*="/adopt"]');
      await expect(page.locator("h1")).toHaveText("Import existing work");
      await check(`${person} import`);
      await nav("features");
      await expect(page.locator("h1")).toContainText("Features");
      await check(`${person} features`);
      await page.click('[data-fview="graph"]');
      await expect(page.locator("svg.fgraph")).toBeVisible();
      for (const f of ["mine", "progress", "released", "all"]) {
        await page.click(`[data-ffilter="${f}"]`);
        await check(`${person} graph ${f}`);
      }
      await page.click('[data-fview="list"]');

      for (const slug of FEATURES) {
        await page.goto(`/features/${slug}?as=${person}`);
        await ready(page);
        // The role-lane map on a desktop; on a phone, the list of steps.
        const steps = vp.name === "phone" ? ".flowlist [data-flow-item]" : "svg.flow [data-step]";
        await expect(page.locator(steps).first()).toBeVisible();
        await check(`${person} ${slug} flow`);
        // Every step opens its panel.
        expect(await page.locator(steps).count()).toBe(20);
        for (const k of [0, 4, 11, 16]) {
          await page.locator(steps).nth(k).click();
          await expect(page.locator("#steppanel h3")).toBeVisible();
        }
        await openHelp(`${person} ${slug} flow`);

        await page.click('.tab[data-ftab="documents"]');
        const docs = await page.locator("[data-doc]").count();
        for (let k = 0; k < docs; k++) {
          await page.locator("[data-doc]").nth(k).click();
          await page.waitForFunction(() => !document.querySelector("#main")!.textContent!.includes("Loading…"));
          await check(`${person} ${slug} doc ${k}`);
        }

        await page.click('.tab[data-ftab="tasks"]');
        await check(`${person} ${slug} tasks`);
        const teams = await page.locator("[data-team]").count();
        for (let k = 0; k < teams; k++) {
          await page.locator("[data-team]").nth(k).click();
          await check(`${person} ${slug} tasks team ${k}`);
        }

        await page.click('.tab[data-ftab="qa"]');
        await expect(page.locator("#matrix")).toBeVisible();
        await check(`${person} ${slug} qa`);
        await page.click('.tab[data-ftab="release"]');
        await expect(page.locator("#release .rstep")).toHaveCount(7);
        // Every step opens, also the ones that are not on now.
        await page.evaluate(() => document.querySelectorAll<HTMLElement>('.rhead[aria-expanded="false"]').forEach((b) => b.click()));
        await check(`${person} ${slug} release`);
        await page.click('.tab[data-ftab="costs"]');
        await expect(page.locator("#costs")).toBeVisible();
        await page.waitForFunction(() => !document.querySelector("#main")!.textContent!.includes("Loading costs"));
        await check(`${person} ${slug} costs`);
      }
    }
    console.log(`${vp.name}: ${PEOPLE.length} people, ${tasks} task pages, ${dialogs} help dialogs, ${errors.length} errors, ${bad.length} overflows`);
    expect(tasks).toBeGreaterThan(8);
    expect(errors, errors.slice(0, 5).join("\n")).toEqual([]);
    expect(bad, bad.slice(0, 12).join("\n")).toEqual([]);
    await page.close();
  });
}

test("the page shows what the files say", async ({ page }) => {
  await page.goto("/features/tasks-issues?as=iryna.s");
  await ready(page);
  await expect(page.locator(".now")).toContainText("16 Check");
  await expect(page.locator(".now")).toContainText("Returned");
  await expect(page.locator("#now-act")).toContainText("Retest BUG-0012");
  await page.goto("/features/order-webhooks?as=taras.m");
  await ready(page);
  await expect(page.locator('svg.flow [data-step="ux-flows"]')).toHaveClass(/st-skipped/);
  await expect(page.locator('svg.flow [data-step="screens"]')).toHaveClass(/st-skipped/);
  // Lead time from the stage events the plugin recorded.
  await page.goto("/features/order-notes-fix?as=petro.v&step=implement");
  await ready(page);
  await expect(page.locator("#leadtime")).toContainText("Lead time");
  await expect(page.locator('#leadtime [data-step-time="implement"]')).toContainText("30 h");
  await expect(page.locator('[data-time="implement"]')).toContainText("30 h, 2026-10-02 to 2026-10-03");
  // The days the web team waited for the backend team, from the waits hub-report keeps.
  await page.goto("/features/bulk-order-export?as=maksym.d");
  await ready(page);
  await expect(page.locator("#waited")).toContainText(/Waited for Backend.*Web \d+(\.\d)? days, still waiting/);
  await page.goto("/features/bulk-order-export/tasks?as=maksym.d");
  await ready(page);
  await expect(page.locator(".note.bad")).toContainText("wait for another team");
  await expect(page.locator(".srcnote")).toContainText("From your local copy: Android");
});

test("each feature's buttons open its own Jira issue, Confluence page, Figma file and staging address", async ({ page }) => {
  const links = async (slug: string) => {
    await page.goto(`/features/${slug}?as=maksym.d`);
    await ready(page);
    return page.locator(".ph a.btn[target=_blank]").evaluateAll((as) => as.map((a) => [a.textContent!.replace(" ↗", "").trim(), (a as HTMLAnchorElement).href, a.getAttribute("title")]));
  };
  const bulk = await links("bulk-order-export");
  const notes = await links("order-notes-fix");
  expect(bulk.map(([label]) => label)).toEqual(["SHOP-431", "Confluence", "Figma", "Staging"]);
  expect(bulk[0]).toEqual(["SHOP-431", "https://jira.example.com/browse/SHOP-431", "https://jira.example.com/browse/SHOP-431"]);
  for (const i of [0, 1, 2, 3]) expect(bulk[i]![1]).not.toEqual(notes[i]![1]);
  // No user interface, no Figma file.
  expect((await links("order-webhooks")).map(([label]) => label)).toEqual(["SHOP-445", "Confluence", "Staging"]);
});

test("The Team page marks a person who is not in the group, for the admin", async ({ page }) => {
  await page.goto("/people?as=nazar.t");
  await ready(page);
  await expect(page.locator('#people tr[data-user="sofiia.h"]')).toContainText("not in the group");
  await expect(page.locator('#people tr[data-user="olena.k"]')).not.toContainText("not in the group");
  await page.goto("/people?as=olena.k");
  await ready(page);
  await expect(page.locator("#people")).not.toContainText("not in the group");
});

test("Releases shows Ops every feature from staging on, and leaves out one whose watch is over", async ({ page }) => {
  await page.goto("/releases?as=bohdan.r");
  await ready(page);
  await expect(page.locator('#releases tr[data-release="tasks-issues"]')).toBeVisible();
  await expect(page.locator('#releases tr[data-release="staff-permissions"]')).toHaveCount(0);
  await page.locator('#releases tr[data-release="tasks-issues"] a').click();
  await expect(page.locator("#release")).toBeVisible();
});

test("Settings shows the admin what install set up on the host, and what to do", async ({ page }) => {
  await page.goto("/settings?tab=host&as=nazar.t");
  await ready(page);
  await expect(page.locator('#set-host [data-check="warn"]')).toContainText("renew it");
  await page.goto("/settings?as=olena.k");
  await ready(page);
  await expect(page.locator("#set-host")).toHaveCount(0);
});

test("Help lists the guides by who needs them and each role's work, and opens the guides", async ({ page }) => {
  await page.goto("/?as=iryna.s");
  await ready(page);
  await page.click('.nb[data-page="help"]');
  await expect(page.locator("h1")).toHaveText("Help");
  // A search over everything Help holds.
  await page.fill("#help-find", "refused");
  await expect(page.locator("#help-found .hit").first()).toContainText("My save was refused");
  await page.fill("#help-find", "");
  await page.click('a.door[href*="show=setup"]');
  await page.click('#help-everyone a[href*="/guides/people"]');
  await expect(page.locator("#guide h1")).toHaveText("Add people and set up their machines");
  await expect(page.locator(".crumb")).toContainText("Help");
});

test("Help's links open the guide at their section, as the same person", async ({ page }) => {
  for (const [link, heading] of [["Set up your machine", "the-person-runs-the-script"], ["Every day", "every-day"]] as const) {
    await page.goto("/help?as=iryna.s&show=setup");
    await ready(page);
    await page.locator("#help-everyone a", { hasText: link }).click();
    await expect(page.locator("#guide h1")).toHaveText("Add people and set up their machines");
    await expect(page.locator(`#guide [id="${heading}"]`)).toBeInViewport();
    await expect(page.locator("#persona")).toHaveValue("iryna.s");
  }
});

test("Your guide opens the guide of any role", async ({ page }) => {
  await page.goto("/guide?as=olena.k");
  await ready(page);
  await expect(page.locator("h1")).toHaveText("Your guide");
  await page.selectOption("#guide-role", "qa");
  await expect(page.locator("h1")).toHaveText("Guide for QA");
  await expect(page.locator("#main")).toContainText("/hub:verify");
  await page.selectOption("#guide-role", "po");
  await expect(page.locator("h1")).toHaveText("Your guide");
});

test("Help shows the flow, every command, the statuses, the words and what to do when something goes wrong", async ({ page }) => {
  await page.goto("/help?as=taras.m&show=lookup");
  await ready(page);
  await page.locator('#help-commands [data-command="signoff"] button').click();
  await expect(page.locator("dialog[open], .dialog, [role=dialog]").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.click('[data-htab="flow"]');
  await expect(page.locator("#help-flow [data-flow-step]")).toHaveCount(20);
  await expect(page.locator('#help-flow [data-flow-step="clarify"]')).toContainText("PO");
  await page.click('[data-htab="statuses"]');
  await expect(page.locator("#help-statuses")).toContainText("Waiting for sign-off");
  await page.click('[data-htab="words"]');
  await expect(page.locator("#words")).toContainText("hub-guard");
  await page.goto("/help?as=taras.m&show=wrong");
  await ready(page);
  await page.locator("#help-trouble summary", { hasText: "My save was refused" }).click();
  await expect(page.locator("#help-trouble")).toContainText("the rule it broke");
});

test("the guides open from Help, with the tokens and permissions, and link to each other", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/help?as=nazar.t&show=setup");
  await ready(page);
  await page.click('#help-admin a[href*="/guides/github"]');
  await expect(page.locator("#guide h1")).toHaveText("Install SDLC Hub on GitHub");
  await expect(page.locator("#guide")).toContainText("Secrets");
  await expect(page.locator("#guide [id=\"2-create-your-fine-grained-token\"]")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#guide a[href="/guides/settings"]').first().click();
  await expect(page.locator("#guide h1")).toHaveText("Settings");
  await page.goto("/guides/gitlab?as=maksym.d");
  await ready(page);
  await expect(page.locator("#guide")).toContainText("HUB_GUARD_TOKEN");
});

test("a feature whose step moved since you last looked is marked, until you open it", async ({ page }) => {
  await page.goto("/?as=maksym.d");
  await ready(page);
  // The first visit takes everything as seen.
  await expect(page.locator("[data-changed]")).toHaveCount(0);
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("hub.seen.") && k.endsWith(".maksym.d"))!;
    const seen = JSON.parse(localStorage.getItem(key)!);
    seen["order-notes-fix"] = "implement|running";
    delete seen["returns-portal"];
    localStorage.setItem(key, JSON.stringify(seen));
  });
  // Home marks the person's own features; the Features page marks every one.
  await page.goto("/features?as=maksym.d");
  await ready(page);
  await expect(page.locator('[data-changed="order-notes-fix"]')).toHaveText("moved to review");
  await expect(page.locator('[data-changed="returns-portal"]')).toHaveText("new");
  await expect(page.locator("#changedbar")).toContainText("2 changed");
  await page.locator("a", { hasText: "Order notes lose line breaks" }).first().click();
  await expect(page.locator("h1")).toHaveText("Order notes lose line breaks");
  await page.click('.nb[data-page="features"]');
  await expect(page.locator('[data-changed="order-notes-fix"]')).toHaveCount(0);
  await page.click("#mark-seen");
  await expect(page.locator("#changedbar")).toHaveCount(0);
});

test("keyboard shortcuts open the pages, the search and the help", async ({ page }) => {
  await page.goto("/?as=iryna.s");
  await ready(page);
  await page.keyboard.press("g");
  await page.keyboard.press("f");
  await expect(page.locator("h1")).toHaveText("Features");
  await page.keyboard.press("g");
  await page.keyboard.press("r");
  await expect(page.locator("h1")).toHaveText("Releases");
  await page.keyboard.press("/");
  await expect(page.locator("#fsearch")).toBeFocused();
  // Typing in a field is not a shortcut.
  await page.keyboard.type("gh");
  await expect(page.locator("h1")).toHaveText("Features");
  await expect(page.locator("#fsearch")).toHaveValue("gh");
  await page.locator("#fsearch").blur();
  await page.keyboard.press("?");
  await expect(page.locator("h1")).toHaveText("Look it up");
  await expect(page.locator("#help-keys")).toContainText("Find a feature");
});

test("a copy button says what it copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/guide?as=taras.m");
  await ready(page);
  await page.locator(".cmd .copy").first().click();
  await expect(page.locator("#toast")).toContainText("Copied: /hub:next");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("/hub:next <slug>");
});

test("the notifications bell is in the top bar of every page, and says why when the browser blocks it", async ({ page }) => {
  // Headless Chromium denies notifications.
  await page.goto("/features?as=iryna.s");
  await ready(page);
  const bell = page.locator("header #notify");
  await expect(bell).toHaveClass(/blocked/);
  await expect(bell).toHaveAttribute("aria-label", "Notifications are blocked in the browser's settings");
  await bell.click();
  await expect(page.locator("#toast")).toContainText("blocked for this site in the browser's settings");
});

test("on a phone, the flow is a list of steps that opens each one", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/features/tasks-issues?as=iryna.s");
  await ready(page);
  await expect(page.locator("svg.flow")).toBeHidden();
  await expect(page.locator(".flowlist [data-flow-item]")).toHaveCount(20);
  await expect(page.locator('.flowlist [data-flow-item="verify"]')).toHaveAttribute("aria-current", "step");
  await page.click('.flowlist [data-flow-item="specify"]');
  await expect(page.locator("#steppanel")).toContainText("1. Spec from an interview");
});

test("a released feature's checklist is a record and no longer changes", async ({ page }) => {
  await page.goto("/features/staff-permissions/release?as=bohdan.r");
  await ready(page);
  await page.click('[data-step="prod"] .rhead');
  await expect(page.locator("#checklist-locked")).toBeVisible();
  await expect(page.locator("#checklist input").first()).toBeDisabled();
  await expect(page.locator("#new-item")).toHaveCount(0);
});

test("another site cannot use the server", async ({ request }) => {
  const r = await request.get("/api/features", { headers: { origin: "https://evil.example" } });
  expect(r.status()).toBe(403);
});

test("rules read as plain words, and a step's command shows only to its role", async ({ page }) => {
  await page.goto("/guide?as=olena.k");
  await ready(page);
  const rule = page.locator(".rule").first();
  await expect(rule).toHaveAttribute("title", /.+/);
  await expect(page.locator(".rule", { hasText: "docs/features/*/" })).toHaveCount(0);
  await page.goto("/features/order-notes-fix?as=olena.k&step=implement");
  await ready(page);
  await expect(page.locator("#not-your-step")).toContainText("runs this step in their assistant");
  await page.goto("/features/order-notes-fix?as=petro.v&step=implement");
  await ready(page);
  await expect(page.locator("#not-your-step")).toHaveCount(0);
});

test("the flow map shows status colours by default, can show roles or the path instead, and marks the step in progress", async ({ page }) => {
  await page.goto("/features/bulk-order-export?as=maksym.d");
  await ready(page);
  await expect(page.locator("svg.flow")).toHaveClass(/look-status/);
  await expect(page.locator('svg.flow .node.here[data-step="implement"]')).toHaveCount(1);
  await expect(page.locator("#flow-now")).toContainText("now");
  // The legend names only the marks on this diagram.
  await expect(page.locator("#flow-legend")).toContainText("Running");
  await expect(page.locator("#flow-legend")).not.toContainText("Waits for a team");
  await expect(page.locator("#flow-legend")).not.toContainText("Blocked");
  await page.click('[data-flowlook="roles"]');
  await expect(page.locator("svg.flow")).toHaveClass(/look-roles/);
  // Kept in this browser.
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-flowlook="roles"]')).toHaveAttribute("aria-pressed", "true");
  await page.click('[data-flowlook="path"]');
  await expect(page.locator("svg.flow")).toHaveClass(/look-path/);
  expect(await page.locator("svg.flow .wire.done").count()).toBeGreaterThan(5);
});

test("several teams at one step each have a row, and the diagram tells who builds and who waits", async ({ page }) => {
  await page.goto("/features/bulk-order-export?as=maksym.d");
  await ready(page);
  const row = page.locator("svg.flow [data-team-row]");
  await expect(row).toHaveCount(4);
  const marks = page.locator('svg.flow [data-step="implement"] [data-team-mark]');
  // Each client has a task that waits for the backend, and others it can go on with: it is at work.
  expect(await marks.evaluateAll((els) => els.map((e) => e.getAttribute("data-team-mark")))).toEqual(["backend:running", "web:running", "android:running", "ios:running"]);
  await expect(page.locator("#flow-teams")).toContainText("4 teams work at the same time");
  // The step's panel says the same in words.
  await page.click('svg.flow [data-step="implement"]');
  await expect(page.locator('#each-team [data-team-at="web"]')).toContainText("T3 waits for backend T2");
  await expect(page.locator("#each-team li")).toHaveCount(4);
  // A step before the teams split has one mark.
  await expect(page.locator('svg.flow [data-step="specify"] [data-team-mark]')).toHaveCount(0);
});

test("the Activity tab tells who did what, by kind and by person", async ({ page }) => {
  await page.goto("/features/tasks-issues?as=daria.l");
  await ready(page);
  await page.click('[data-ftab="activity"]');
  const lines = page.locator("#activity li");
  await expect(lines.first()).toBeVisible();
  await expect(page.locator("#activity")).toContainText("Iryna S. returned Final check");
  await expect(page.locator("#activity")).toContainText("BUG-0012 reproduces on all three clients");
  await page.click('[data-akind="test"]');
  await expect(page.locator('#activity li:not([data-activity="test"])')).toHaveCount(0);
  await expect(lines.first()).toBeVisible();
  await page.click('[data-akind="all"]');
  await page.selectOption("#activity-who", "maksym.d");
  await expect(lines.first()).toContainText("Maksym D.");
  await expect(lines.filter({ hasNotText: "Maksym D." })).toHaveCount(0);
});

test("the test report lists each test for everyone; a case shows its test's result", async ({ page }) => {
  await page.goto("/features/tasks-issues/qa?as=daria.l");
  await ready(page);
  await page.click("#fold-runs > summary");
  await page.click("#fold-cases > summary");
  const web = page.locator('[data-report="web:ci"]');
  await expect(web).toContainText("31 passed");
  await web.locator("summary").click();
  await expect(web.locator('[data-test="passed"]').first()).toContainText("TC-0001");
  await expect(page.locator('[data-case="TC-0001"]')).toContainText("Autotest passed");
  // A designer reads the report; QA and developers run the tests.
  await expect(page.locator("#run-here")).toHaveCount(0);
  await page.goto("/features/tasks-issues/qa?as=iryna.s");
  await ready(page);
  await page.click("#fold-runs > summary");
  await page.click("#run-here");
  await expect(page.locator("#run-dialog")).toContainText("No test command yet");
});

test("open bugs draw the way back from Check to the team that fixes them", async ({ page }) => {
  await page.goto("/features/tasks-issues?as=iryna.s");
  await ready(page);
  // BUG-0012 is fixed and waits for QA: only the web team still has one.
  await expect(page.locator("#flow-fix")).toContainText("1 bug to fix");
  await expect(page.locator("#flow-fix [data-fix-team]")).toHaveCount(1);
  await expect(page.locator('#flow-fix [data-fix-team="web"]')).toHaveCount(1);
  await page.goto("/features/bulk-order-export?as=iryna.s");
  await ready(page);
  await expect(page.locator("#flow-fix")).toHaveCount(0);
});

test("a lane's role is explained when pointed at", async ({ page }) => {
  await page.goto("/features/bulk-order-export?as=maksym.d");
  await ready(page);
  await page.hover('svg.flow .lanehd[data-lane="po"]');
  await expect(page.locator("#lane-tip")).toContainText("PO / Analyst");
  await expect(page.locator("#lane-tip")).toContainText("Steps: specify, clarify, accept");
  await page.mouse.move(0, 0);
  await expect(page.locator("#lane-tip")).toHaveCount(0);
  await page.click('[data-flowlook="roles"]');
  await expect(page.locator("#flow-legend")).not.toContainText("Engineering");
});

test("a step, a tab or a document of the same page keeps the scroll; another page opens at its top", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto("/features/bulk-order-export?as=maksym.d");
  await ready(page);
  await page.evaluate(() => scrollTo(0, 220));
  const y = () => page.evaluate(() => Math.round(scrollY));
  await page.click('svg.flow [data-step="tasks"]');
  await expect(page.locator("#steph")).toHaveText(/./);
  expect(await y()).toBe(220);
  await page.click('[data-ftab="documents"]');
  await expect(page.locator(".docbtn").first()).toBeVisible();
  expect(await y()).toBe(220);
  await page.locator(".docbtn").nth(1).click();
  expect(await y()).toBe(220);
  await page.click('nav a[href*="/releases"], a[href^="/releases"]');
  await expect(page.locator("h1")).toHaveText("Releases");
  expect(await y()).toBe(0);
});

test("after the spec changed, each owner of a step built on it is told: on Home, the feature, the map and the documents", async ({ page }) => {
  // The web lead: an action on Home, and the task page with the command and No change needed.
  await page.goto("/?as=petro.v");
  await ready(page);
  await expect(page.locator("#stats-attention")).toContainText("To recheck");
  const act = page.locator("[data-task]", { hasText: "Recheck Web's tasks" });
  await expect(act).toContainText("Bulk order export");
  await act.click();
  await expect(page.locator("#sheet")).toContainText("AC-04 changed in spec.md on 2026-10-06 by Olena K. Run the step again");
  await expect(page.locator("#recheck-tasks-web")).toContainText("/hub:run tasks bulk-order-export");
  await expect(page.locator('#recheck-tasks-web [data-confirm="tasks"]')).toBeVisible();
  // The map marks every step built on the old spec, and the step's panel shows the lead their own team's.
  await page.goto("/features/bulk-order-export?as=petro.v&step=tasks");
  await ready(page);
  for (const s of ["api", "screens", "tasks", "plan-tests"]) await expect(page.locator(`svg.flow [data-step="${s}"]`)).toHaveClass(/recheck/);
  await expect(page.locator('svg.flow [data-step="ux-flows"]')).not.toHaveClass(/recheck/);
  await expect(page.locator("#recheck-others")).toContainText("Backend's tasks");
  await expect(page.locator("#now-recheck")).toContainText("the tasks of 4 teams");
  // The designer's move, though the current step is engineering's.
  await page.goto("/features/bulk-order-export?as=daria.l");
  await ready(page);
  await expect(page.locator("#now-act")).toHaveText("Recheck screens.md");
  await page.click("#now-open");
  await expect(page.locator("#sheet")).toContainText("AC-04 changed in spec.md");
  await page.goto("/features/bulk-order-export/documents?as=olena.k");
  await ready(page);
  await expect(page.locator("#validate")).toContainText("The spec changed after 7 documents were built on it");
  // The PO reads what the criterion said and says before choosing Only the wording changed.
  const ac = page.locator('#validate .specdiff [data-change="AC-04"]');
  await expect(ac.locator(".sd-was")).toContainText("The download link works for 24 hours.");
  await expect(ac.locator(".sd-now")).toContainText("works for 7 days, and the staff member can renew it.");
  await expect(page.locator('.docbtn[data-doc="screens.md"]')).toContainText("needs validation");
  // Someone who neither validates nor owns a step built on it sees no validation card.
  await page.goto("/features/bulk-order-export/documents?as=bohdan.r");
  await ready(page);
  await expect(page.locator("#validate")).toHaveCount(0);
});

test("the guide on rechecks opens from Help and from a recheck, with its diagrams drawn", async ({ page }) => {
  await page.goto("/help?as=petro.v&show=setup");
  await ready(page);
  await page.click('#help-everyone a[href*="/guides/changes"]');
  await expect(page.locator("#guide h1")).toHaveText("When something changes under your step");
  await expect(page.locator("#guide figure.diagram svg")).toHaveCount(5);
  await expect(page.locator("#guide pre code.language-mermaid")).toHaveCount(0);
  await page.goto("/features/bulk-order-export?as=daria.l&step=screens");
  await ready(page);
  await page.click('#recheck-screens a[href*="/guides/changes"]');
  await expect(page.locator("#guide h1")).toHaveText("When something changes under your step");
});

test("open questions are a tab of the feature, counted on its label, not a card above the tabs", async ({ page }) => {
  await page.goto("/features/returns-portal?as=olena.k");
  await ready(page);
  await expect(page.locator("#open-questions")).toHaveCount(0);
  await expect(page.locator('.tab[data-ftab="questions"] .cnt')).toHaveText("2");
  await expect(page.locator('.tab[data-ftab="questions"] .cnt')).not.toHaveClass(/bad/);
  await page.click('.tab[data-ftab="questions"]');
  await expect(page).toHaveURL(/\/features\/returns-portal\/questions/);
  await expect(page.locator("#open-questions")).toContainText("2 open");
  await expect(page.locator('[data-question="spec:1"]')).toContainText("Who pays for return shipping");
  // A feature with none says so, and its tab has no count.
  await page.goto("/features/staff-permissions/questions?as=olena.k");
  await ready(page);
  await expect(page.locator('.tab[data-ftab="questions"] .cnt')).toHaveCount(0);
});

test("a team's developer settles an open item of its design from the Questions tab; others only read it", async ({ page }) => {
  await page.goto("/features/order-webhooks/questions?as=petro.v");
  await ready(page);
  const group = page.locator('[data-qsource="backend"]');
  await expect(group).toContainText("Webhook signing key");
  await expect(group).toContainText("Nobody here is told about it: Security Lead is not a person in roles.yaml");
  await expect(group.locator("[data-settle]")).toHaveCount(0);
  await page.goto("/features/order-webhooks/questions?as=taras.m");
  await ready(page);
  await group.locator("[data-settle]").click();
  const send = group.locator("[data-send-settle]");
  await expect(send).toBeDisabled();
  await group.locator("textarea").fill("The Security Lead holds the key; partners get a new one by email a week ahead");
  await expect(send).toBeEnabled();
  await expect(group).toContainText("Pushed to feat/order-webhooks in your name");
  // The demo has no clone of the backend repository with a remote: the save says so, and nothing changes.
  await send.click();
  await expect(group.locator('[role="alert"]')).toContainText(/backend/);
  await expect(group.locator("[data-settled]")).toHaveCount(0);
});

/** The demo's order-webhooks as the server gives it, with some of its state changed. */
async function withState(page: Page, change: (state: any) => void) {
  await page.route("**/api/features/order-webhooks*", async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    if (body.state) change(body.state);
    await route.fulfill({ response: r, json: body });
  });
}

test("once the tasks are split, settling an item asks whether it needs a task", async ({ page }) => {
  await withState(page, (s) => (s.teams.find((t: any) => t.id === "backend").snapshot.tasks = [{ id: "T1", title: "x", layer: "app", deps: [], acs: [] }]));
  await page.goto("/features/order-webhooks/questions?as=taras.m");
  await ready(page);
  const group = page.locator('[data-qsource="backend"]');
  await group.locator("[data-settle]").click();
  await group.locator("textarea").fill("Partners rotate the key themselves");
  const send = group.locator("[data-send-settle]");
  await expect(send).toBeDisabled();
  await expect(group).toContainText("Say whether it asks for work.");
  await group.locator('[data-work="yes"]').check();
  await expect(send).toBeEnabled();
  // The row stays: the task is written from it.
  await expect(group.getByLabel("Remove the row: it no longer applies")).toBeDisabled();
  const sent = page.waitForRequest("**/api/actions/settle*");
  await send.click();
  expect((await sent).postDataJSON()).toMatchObject({ team: "backend", work: true });
});

test("a team with older shared files is told on the step's panel, with the way to them", async ({ page }) => {
  await withState(page, (s) => (s.sharedBehind = [{ team: "backend", files: ["spec.md"], lead: "taras.m" }]));
  await page.goto("/features/order-webhooks?as=taras.m");
  await ready(page);
  await expect(page.locator("#shared-behind")).toContainText("Newer in product-specs: spec.md");
  await expect(page.locator("#shared-behind a")).toHaveAttribute("href", /hub%2Ffanout/);
  await page.goto("/features/order-webhooks?as=petro.v");
  await ready(page);
  await expect(page.locator("#shared-behind")).toHaveCount(0);
});

test("before a step starts, its panel warns about the open questions due before it, and links to them", async ({ page }) => {
  await page.goto("/features/order-webhooks?as=taras.m&step=api");
  await ready(page);
  const warn = page.locator('[data-due="api"]');
  await expect(warn).toContainText("1 open question was to be settled before api");
  await expect(warn).toContainText("settle it first, or go on knowingly");
  await expect(page.locator("#open-questions")).toContainText("Webhook signing key");
  await warn.locator("button", { hasText: "Open the questions" }).click();
  await expect(page).toHaveURL(/\/features\/order-webhooks\/questions/);
  // A step with none due before it has no warning.
  await page.goto("/features/returns-portal?as=olena.k&step=clarify");
  await ready(page);
  await expect(page.locator("[data-due]")).toHaveCount(0);
});

test("the guide on usage, keys and hub-state opens from Help, with its diagrams drawn", async ({ page }) => {
  await page.goto("/help?as=nazar.t&show=setup");
  await ready(page);
  await page.click('#help-everyone a[href*="/guides/keys"]');
  await expect(page.locator("#guide h1")).toHaveText("Usage, keys and hub-state");
  await expect(page.locator("#guide figure.diagram svg")).toHaveCount(5);
  await expect(page.locator("#guide pre code.language-mermaid")).toHaveCount(0);
  await expect(page.locator("#guide")).toContainText("hub usage rekey");
});

/** The demo server's console sessions are shared by the tests: each console test starts with none. */
async function noConsoles(page: Page) {
  const { sessions } = (await (await page.request.get("/api/console")).json()) as { sessions: { id: string }[] };
  for (const s of sessions) await page.request.post(`/api/console/${s.id}/close`, { data: {} });
}

test("a command runs in the console: the assistant gets it, takes input, minimizes to the top bar, lights up when it waits, and closes", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await page.goto("/features/returns-portal?as=olena.k");
  await ready(page);
  await noConsoles(page);
  await page.reload();
  await ready(page);
  const term = page.locator("#console .xterm-rows");
  // The stand-in assistant in e2e/bin says what it was asked, in a terminal of the window's size.
  await page.locator('.runbtn[data-run="/hub:next returns-portal"]').first().click();
  await expect(term).toContainText("asked: /hub:next returns-portal");
  await expect(term).toContainText(/terminal \d+x\d+/);
  await page.locator("#console .xterm-helper-textarea").focus();
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");
  await expect(term).toContainText("you said: hello");
  // Full size and back.
  await page.click("#console-full");
  await expect(page.locator("#console")).toHaveClass(/full/);
  await page.click("#console-full");
  // Minimized, it is an icon in the top bar that lights up once the assistant goes quiet and waits.
  await page.click("#console-min");
  await expect(page.locator("#console")).toHaveCount(0);
  const icon = page.locator("header #consolebtn");
  await expect(icon).toContainText("1");
  await expect(icon).toHaveClass(/attention/, { timeout: 10_000 });
  // Open again, on another page: what it printed is still there.
  await page.goto("/?as=olena.k");
  await ready(page);
  await page.click("header #consolebtn");
  await expect(term).toContainText("you said: hello");
  await expect(icon).not.toHaveClass(/attention/);
  // It ends; Continue opens its last conversation in a new tab.
  await page.locator("#console .xterm-helper-textarea").focus();
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  await expect(page.locator("#console-ended")).toContainText("Claude Code ended");
  await page.click("#console-continue");
  await expect(page.locator("#console .cw-tab.on")).toContainText("continued");
  await expect(term).toContainText("asked: --continue");
  // Closing each session stops it; with none left, the icon goes.
  await page.click("#console-close");
  await page.click("#console-close");
  await expect(page.locator("header #consolebtn")).toHaveCount(0);
});

test("the task page's first step runs in the assistant with one labelled button", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await page.goto("/?as=olena.k");
  await ready(page);
  await noConsoles(page);
  await page.reload();
  await ready(page);
  await page.locator("[data-task]").first().click();
  const run = page.locator("#todo-run .runlabel");
  await expect(run).toHaveText("Run in Claude Code");
  await expect(page.locator("#todo-run .runbtn")).toHaveCount(0);
  await run.click();
  await expect(page.locator("#console .xterm-rows")).toContainText("asked: /hub:next returns-portal");
  await page.click("#console-close");
  await expect(page.locator("header #consolebtn")).toHaveCount(0);
});

test("only the hub's own commands for the chosen assistant have the console button", async ({ page }) => {
  await page.goto("/features/returns-portal?as=olena.k&asst=claude");
  await ready(page);
  await expect(page.locator('.runbtn[data-run="/hub:next returns-portal"]').first()).toBeVisible();
  // A command with something to fill in (the reason) is for copying only.
  await expect(page.locator('.runbtn[data-run*="<reason>"]')).toHaveCount(0);
});

test("the PO starts a feature by its short name, in the console", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await page.goto("/features?as=olena.k");
  await ready(page);
  await noConsoles(page);
  await page.reload();
  await ready(page);
  await page.click("#new-feature summary");
  await page.fill("#new-slug", "Gift Cards");
  await expect(page.locator("#new-feature .reason")).toContainText("Lower case letters");
  await page.fill("#new-slug", "returns-portal");
  await expect(page.locator("#new-feature .reason")).toContainText("There is a feature returns-portal already");
  await page.fill("#new-slug", "low-stock-alerts");
  await expect(page.locator("#new-feature .cmd code")).toHaveText("/hub:new low-stock-alerts");
  await page.click("#new-feature .runlabel");
  await expect(page.locator("#console .xterm-rows")).toContainText("asked: /hub:new low-stock-alerts");
  await page.click("#console-close");
  // Not the PO's: no form.
  await page.goto("/features?as=taras.m");
  await ready(page);
  await expect(page.locator("#new-feature")).toHaveCount(0);
});

test("a developer whose team ran the step, but whose sign-off the gate does not need, gets no sign-off command", async ({ page }) => {
  // tech-design of order-webhooks waits for the other teams' lead (Taras M.), not for Petro V.
  await page.goto("/features/order-webhooks?as=petro.v&step=tech-design");
  await ready(page);
  await expect(page.locator("#step-assistant")).toContainText("Your part");
  await expect(page.locator("#step-assistant")).toContainText("tech-design waits for the sign-off of");
  await expect(page.locator("#step-assistant")).not.toContainText("/hub:signoff");
  await expect(page.locator("#signoff")).toHaveCount(0);
});

test("a step's files in a team repository link to the host, on the feature's branch, for whoever reviews it", async ({ page }) => {
  await page.goto("/features/order-webhooks?as=taras.m&step=tech-design");
  await ready(page);
  await expect(page.locator('[data-team-file="backend:sad.md"]')).toHaveAttribute("href", "https://gitlab.example.com/shop/backend/-/blob/feat/order-webhooks/docs/features/order-webhooks/sad.md");
  await expect(page.locator('[data-team-file="backend:adr/*"]')).toHaveAttribute("href", "https://gitlab.example.com/shop/backend/-/tree/feat/order-webhooks/docs/features/order-webhooks/adr");
});

test("the review before a sign-off links a team step's files and every change of the feature's branch", async ({ page }) => {
  await page.goto("/features/order-webhooks?as=taras.m&step=tech-design");
  await ready(page);
  await page.click("#signoff");
  const review = page.locator("#signoff-review");
  await expect(review).toContainText("You approve: Architecture review by the other teams' leads.");
  await expect(review.locator('[data-review-doc="sad.md"] a')).toHaveAttribute("href", "https://gitlab.example.com/shop/backend/-/blob/feat/order-webhooks/docs/features/order-webhooks/sad.md");
  await expect(review.locator('[data-review-compare="backend"]')).toHaveAttribute("href", "https://gitlab.example.com/shop/backend/-/compare/main...feat/order-webhooks");
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
});

test("a designer is asked to connect Figma where she works, and one button adds it and opens the console with /hub:connect", async ({ page }) => {
  // The machine's own assistant decides what readiness says; here it is fixed: Figma, turned on for designers, not added.
  const figma = { id: "mcp:figma", kind: "mcp", label: "Figma", ok: false, text: "Figma is not added to Claude Code", blocks: "none", fix: "Add Figma", purpose: "Frames, components and variables of the product's Figma file", connect: "/hub:connect figma" };
  await page.route("**/api/readiness?*", (r) => r.fulfill({ json: { readiness: { assistant: "claude", name: "Claude Code", checks: [figma], at: new Date().toISOString() } } }));
  const added: string[] = [];
  await page.route("**/api/readiness/fix*", (r) => {
    added.push((r.request().postDataJSON() as { id: string }).id);
    return r.fulfill({ json: { ok: true, text: "Added Figma to Claude Code." } });
  });
  await page.goto("/?as=daria.l");
  await ready(page);
  await noConsoles(page);
  // One line on Home; the tools are in a dialog.
  await expect(page.locator("#connect-tools")).toContainText("Connect 1 tool");
  await page.click("#connect-open");
  const card = page.locator("#connect-dialog");
  await expect(card.getByRole("button", { name: "Connect Figma" })).toBeVisible();
  // What it is for and what happens unfold; the button is always in sight.
  await card.locator("summary").click();
  await expect(card).not.toContainText("verify");
  await expect(card).toContainText("type /mcp, choose Figma, and sign in");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  // The same card on the panel of her step that uses it, and none on a step that does not.
  await page.goto("/features/returns-portal?as=daria.l&step=screens");
  await ready(page);
  // Her own steps only, not QA's or a developer's.
  await expect(page.locator("#connect-screens")).toContainText("used at Flows and Screens");
  await page.goto("/features/returns-portal?as=daria.l&step=epic");
  await ready(page);
  await expect(page.locator("#connect-epic")).toHaveCount(0);
  // A role the server is not turned on for sees nothing.
  await page.goto("/?as=olena.k");
  await ready(page);
  await expect(page.locator("#connect-tools")).toHaveCount(0);
  // The button adds Figma first, then starts a session that has it.
  await page.goto("/features/returns-portal?as=daria.l&step=screens");
  await ready(page);
  page.on("dialog", (d) => void d.accept());
  await page.locator('#connect-screens [data-connect-run="figma"]').click();
  await expect(page.locator("#console .xterm-rows")).toContainText("asked: /hub:connect figma");
  expect(added).toEqual(["mcp:figma"]);
  await page.click("#console-close");
  await expect(page.locator("header #consolebtn")).toHaveCount(0);
});

test("a developer sends the fix of a bug from the site; it moves to retest when it merges", async ({ page }) => {
  // The demo has no clone of the team's repository: the server's answers are played here.
  const files = [{ path: "src/form.js", isNew: false }, { path: "notes.txt", isNew: true }];
  let sent: Record<string, unknown> | undefined;
  await page.route("**/api/fix?*", (r) => r.fulfill({ json: { repo: "web-admin", files: sent ? [] : files, commits: sent ? ["x"] : [], newer: false, ...(sent ? { sent } : {}) } }));
  let body: Record<string, unknown> = {};
  await page.route("**/api/actions/fix*", (r) => {
    body = r.request().postDataJSON() as Record<string, unknown>;
    sent = { bugs: ["BUG-0014"], title: "t", at: "2026-10-08T10:00:00Z", merge: true, mr: { iid: 7, url: "https://gitlab.example.com/shop/web-admin/-/merge_requests/7" }, state: "pending" };
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto("/features/tasks-issues/qa?as=petro.v");
  await ready(page);
  const card = page.locator("[data-send-fix]");
  await expect(card).toContainText("2 changed files in web-admin");
  await card.locator("[data-fix-open]").click();
  const dialog = page.locator("#fix-dialog");
  await expect(dialog.locator("#fix-message")).toHaveValue("fix: Task form has no state for a 403 response (BUG-0014)");
  await expect(dialog.locator('[data-fix-file="src/form.js"]')).toBeChecked();
  // A new file is never sent unless the person ticks it.
  await expect(dialog.locator('[data-fix-file="notes.txt"]')).not.toBeChecked();
  await dialog.locator("#fix-send").click();
  await expect(dialog).toHaveCount(0);
  expect(body).toMatchObject({ slug: "tasks-issues", files: ["src/form.js"], bugs: ["BUG-0014"], merge: true });
  await expect(card).toHaveAttribute("data-send-fix", "pending");
  await expect(card.locator("[data-fix-sent]")).toHaveAttribute("data-fix-sent", "tests");
  await expect(card.locator(".fixsteps li")).toHaveText([/Sent/, /Tests running/, /Merge/, /Retest/]);
  await expect(card.locator("a")).toContainText("!7");
  // QA has nothing to send.
  await page.goto("/features/tasks-issues/qa?as=iryna.s");
  await ready(page);
  await page.click("#fold-bugs > summary");
  await expect(page.locator("#bugs")).toBeVisible();
  await expect(page.locator("[data-send-fix]")).toHaveCount(0);
});
