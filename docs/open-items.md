# Open items

State on 16 October 2026, revision 73 of the specification, after the full feature cycle on the local GitLab (`e2e/cycle/`). Items already fixed are not listed. Decisions that closed earlier items are in `docs/decisions.md`.

## Specification

- "Setup" means three things: the first-install site, the per-person `hub setup` command and the setup script. ("Step" now means one of the twenty, named by its step id; "engine stage" means an SDD stage.)
- The two diagrams (architecture; QA and release) still say GitLab only, were not redrawn, and do not show team snapshots as the source of steps 5 to 14.
- The JSON schema of a team snapshot (`hub-state/features/<slug>/teams/<team>.json`) is described by its fields only. It is defined in `packages/core` during phase 1a and then copied into the specification.
- `/hub:copy` to Jira was not run against a real Jira yet; it also rests on searching by label through the Atlassian server, not checked. To TaskMe it was run on 2026-12-24 against the real service (15 items, then again after a change: one updated, no duplicates). Not tried there: setting assignees, and a feature with no list yet.

## Found in the full feature cycle, still open

One feature (`order-notes`, size M, standard route, a backend and a web team) went from `/hub:new` to release on the local GitLab with the real SDD 2.3.0 in Claude Code: 32 engine runs, $30.68 at API prices on the subscription, about 1.5 hours of engine time. The fixes it led to are in `docs/decisions.md` (14 October 2026). These are open:

- **The test plan sees only the contract team's design.** `plan-tests` runs in product-specs, where `sad.md` is the contract team's (`backend-service`), so it planned no UI test levels; a client team's `sad.md` stays in its repository. Options: the hub's prompt for plan-tests names every team's surfaces from the snapshots, or the client teams' `sad.md` is copied to product-specs as `sad-<team>.md`.
- **A release's change to `.hub/` is the admin's to make.** `hub upgrade` keeps `.hub/` as the admin wrote it, so a new adapter rule (`finished:`, `client_stages`) reaches an existing project only when the admin edits `.hub/engines/sdd.yaml` after the upgrade merged. The release note must say so; `hub upgrade` could list where the admin's `.hub/` differs from the new defaults.
- **Bugs are not fanned out.** The team that fixes a bug reads it in product-specs (`hub/bugs/BUG-NNNN.md`); `/sdd:fix` in the team repository got its text from the person. Fan-out could copy the owning team's open bugs.
- **A live check between teams before ship.** The web team's task "check against the real API" needed the backend running before ship, which comes before staging. In the cycle the web lead ran the backend's branch locally (8 of 8 contract checks passed). The flow has no place for a shared test environment before staging.
- **SDD's review without a person never says PASS on its own.** Every round found new stage-2 findings and took "fix now"; the team lead's rule "defer new stage-2 findings, fix stage-1" ended it after four rounds. With a person this is the person's call, so nothing to change in the hub, but the hub could show the rounds (`review-<date>-rN.md`) on the Tasks screen.
- **Upgrading from a hub with the old pusher rule.** The guard on main judges an upgrade with the old code. If `sdlc-hub/install` was once refused and deleted, the old guard counts the deletion as a push and refuses the install merge request for ever. Close it and run `hub upgrade`, which proposes on a fresh branch (seen on the local GitLab's `shop`).
- **GitHub: a waiting install pull request that conflicts with main.** On GitLab, setup run again rebuilds such a merge request from main; the GitHub install still builds on the old branch.
- **Merge requests left failed by the old recheck.** A merge request whose pipeline failed before the recheck fix (no hub-guard job, a configuration error) merges only after its author runs its pipeline again. The site's saves could offer that.
- **GitHub: ship's evidence.** The GitHub report workflow sets no `CI_OPEN_MERGE_REQUESTS`, so a team snapshot on GitHub carries no pull request and ship has no evidence there. Not exercised in the cycle, which ran on GitLab.
- **The person's confirmation in the chat.** Sign-offs, verdicts and release records went through the hub's MCP tools directly (what the assistant does once the person said yes): a one-turn headless run cannot answer the skill's question.

## Notifications (revision 100)

- **No real channel was written to yet.** The bodies follow the vendors' documentation and are tested against a stand-in; the first real Slack, Discord and Rocket.Chat channels are to check, and so is `hub-notify` on github.com. On a real GitLab (CE 19.4.1) it ran in the pipeline and wrote to a stand-in for Slack (25 December 2026).
- **Team pipelines are told late.** What changes only in `hub-state` waits for the next merge into product-specs, or for a pipeline schedule the admin adds by hand.
- **Not built:** mentions, choosing single events.

## Restrictions for the assistants (revision 101)

- **Not run against the assistants yet.** The rule syntax is from the documentation of Claude Code and Codex read on 25 December 2026; a real session of each that meets a rule is to check. Codex marks its rules experimental.
- **Cursor.** Its CLI reads `.cursor/cli.json`; whether deny wins over allow, and whether the file replaces a person's own list, is to check first.
- **Projects that never open the page have no restrictions.** Setup does not offer them yet.

## Test cases, QA groups and ways of working (revision 104)

- **A QA group's repository** reports from a real GitLab since 26 December 2026: a red run with its list of tests stopped the autotests step. It did not run on GitHub.
- **The test report on GitHub** is not read: `hub-report` runs in a workflow of its own there and does not download the artifacts of the tests. Only passed or failed shows.
- **`/hub:cases`** ran in Claude Code on 25 December 2026: five cases proposed, confirmed and saved as one merge request. Codex and Cursor did not run it.
- **One sign-off for all QA groups.** A group names its people since revision 105, but any QA fills any column and gives the final check. A sign-off for each group is not built.
- **Adapters for Spec Kit, OpenSpec, BMAD Method and Superpowers** are not written. What each covers is a short description, to check against its documentation first.

## Releases per team (revision 103)

- **Many people signing one step at once go in one after another.** Each sign-off waits for the pipeline of the one before: about two minutes each on a busy local GitLab, and none is lost. Grouping them into one merge request is not built.
- **Not built:** release notes in several languages, a feature switch that turns a part on for all teams at once, a rule that the backend goes out before the apps, and a reason for a lower percent.
- **`/hub:release` in the assistant** reads a feature that is in team releases, but the releases themselves are edited on the site only.

## Test servers and builds (revision 102)

- **`hub server-check`** ran in a real GitLab pipeline on 25 December 2026: it refused the deploy of a feature while another held the server, and let the holder's through. On GitHub it did not run yet.
- **Team repositories set up before this version** got the job when setup ran again on the local GitLab.
- **Not built:** a build link sent by the pipeline.

## The console

- **Windows is not exercised.** The ▸ opens Windows Terminal (`wt.exe -d <checkout> <assistant> "<command>"`), or `cmd /c start` without it; neither ran on a Windows machine yet.
- **Real assistants in the console.** Claude Code 2.1 drew its interface in the console's pseudo-terminal on macOS (the folder trust question, at the window's width); the stage commands themselves, Codex and Cursor CLI (`cursor-agent`, the binary name assumed) were not run there yet. The Linux pseudo-terminal was checked in a `node:22` container.
- **"Waits for you" needs the new hooks.** The hub's hooks (Claude Code's UserPromptSubmit, Stop and Notification; Codex's UserPromptSubmit and Stop; Cursor's beforeSubmitPrompt and stop) say when a console session works and waits. A checkout whose hub is older than revision 72 sends nothing until `hub upgrade`, and its console guesses from 4 seconds of quiet output. Cursor's `stop` hook is used on its documentation's word; it was not run.

## The assistant's tools (revision 73)

Checked on this machine with Claude Code 2.1.301 and Cursor CLI 2026.10.14: `claude plugin list --json` lists a local-scope plugin with its `projectPath` (and lists it from other folders too, so the hub matches the path); `claude mcp get <name>` exits 1 for a missing server and prints `Status: ! Needs authentication` for one not signed in to (about 2.7 s, as it checks the server); `claude mcp add --scope local` writes the server under the project in `~/.claude.json`; `claude auth status` prints JSON with `loggedIn`; `cursor-agent status` prints `Not logged in`; Cursor's CLI has `mcp login`, `list`, `enable` and no `add`. Still open:

- **Codex was not installed here.** `codex mcp add <name> --url`, `codex mcp login`, `codex login status` and the `[mcp_servers.<name>]` table are from its documentation. Where `install.sh codex` and `install.sh cursor` put SDD's skills is assumed to be a `sdd-specify` folder under `.agents/skills`, `.codex/skills` or `.cursor/skills`, in the checkout or the home folder.
- **Figma's write tool.** `use_figma` on Figma's remote MCP server is in beta and may become paid; whether it can make a page, and on which plans and seats the server answers, is not verified. Without it the designer makes the page and pastes the link, which works today.
- **Atlassian's address.** Several are published (`/v1/mcp`, `/v1/mcp/authv2`, `/v1/sse`); the hub suggests `https://mcp.atlassian.com/v1/mcp`. The admin can change it in Settings.
- **A server added during a session.** `/hub:connect` says a new server loads in a new session; whether Claude Code, Codex or Cursor pick it up without a restart was not tried.
- **/hub:adopt was not run against a real Figma file, Jira or Confluence.** The prompt and the item format are tested; what a real assistant proposes from a real file is not.
- **Readiness on Windows.** The checks find programs through `PATHEXT` like the console, and were not run on Windows.
- **The demo reads this machine's assistant.** Your guide on the demo shows the real CLIs of the machine it runs on, for the demo's people.

## Documents built on an older spec

- **Teams installed before revision 72 have no `GIT_DEPTH` for hub-report.** GitLab's default shallow clone may not reach a feature's last change of `tasks.json`; the snapshot then carries no `tasks_changed_at` and the hub dates the tasks by the events. Setup run again proposes the new job to each team repository.
- **Meaning or wording stays the PO's call.** The hub shows each changed criterion before and after, and `/hub:validate` gives its reading, but the site never clears a mark on the assistant's word alone: the PO or the owner confirms.

## Claims to verify

"Blocks" names the first phase that cannot finish without the claim.

| # | Claim | Blocks | How to verify | Status |
|---|---|---|---|---|
| 1 | GitLab: a merge request set to merge automatically uses the rights of the person who set it (the design therefore allows merge for Developers on protected `main`) | 2 | Set auto-merge as a Developer on a protected branch of a test project | **Verified** (GitLab CE 19.4.1 Free; `node e2e/gitlab/claims.mjs`, 8 October 2026): with main protected (push: No one, merge: Developers and Maintainers) and "Pipelines must succeed", a Developer's direct push is refused, and the merge request they set to merge when the pipeline succeeds merges, by them, once the pipeline passes. The real guard confirmed it again (`npm run test:gitlab`): the PO's change to a spec merged by itself in her name, her change to `.hub/config.yaml` failed `hub-guard` and stayed open, and a change pushed with `[skip ci]` got a skipped pipeline and did not merge. |
| 2 | GitLab: how pipelines run for merge requests from forks | 2 | Test project with forking on; phase 1b only reads `forking_access_level` | **Settled by forking off** (GitLab CE 19.4.1 Free; `node e2e/gitlab/claims.mjs`, 8 October 2026): with `forking_access_level` disabled, a member's fork of product-specs is refused, so no pipeline can come from a fork. |
| 3 | GitLab: group and project access tokens on self-managed Free | 1b | As a group Owner who is not an instance admin, create a project access token through the API (Developer role, `write_repository`), store it as a masked group variable, push to `hub-state` from a team repository's CI. Record the version and the expiry limit | **Verified** (GitLab CE 19.4.1, self-managed, Free, in Docker; `npm run test:gitlab`, 8 October 2026): a non-admin group Owner creates a project access token through the API (Developer, `read_repository` + `write_repository`, expiry up to 365 days) and stores it as a masked group variable; hub-report pushes to `hub-state` with it. **Not on gitlab.com Free:** there project access tokens need Premium or Ultimate (GitLab docs). |
| 4 | GitLab: the MCP server on Free from 19.2 | 2 | Instance version and the GitLab docs for it | Open |
| 5 | GitHub: required check tied to GitHub Actions as its source; auto-merge; plan limits for private repositories | 5 | GitHub docs and a test organization (public repositories give a Free organization rulesets and auto-merge) | **Verified on github.com** (Free organization, public repositories; `npm run test:github`, 9 October 2026). Setup's checks pass for an organization owner, and install runs twice with the second run changing nothing. The ruleset with `hub-guard` required from GitHub Actions (app 15368) is accepted and refuses a direct push to `main` by an owner. Install's own pull request and saves from the site merge by themselves through auto-merge once `hub-guard` passes, in the person's name. The activity API names the pushers; the first push to a new branch is recorded as `branch_creation`. hub-report runs on `workflow_run` after the team's CI and pushes the snapshot to `hub-state` with the deploy key. Found: a new organization can have deploy keys turned off (`deploy_keys_enabled_for_repositories`), so setup checks it. A second member's change to `.hub/config.yaml`, outside the PO role, failed `hub-guard`: the refusal was recorded in `hub-state` with the workflow's own token, and the branch was deleted. Later the same day: advisory mode merged a change outside the role with warnings and still refused `.hub/`. Refused pull requests are now closed. Setup merges its own pull request, and the site nudges a save that auto-merge left open: auto-merge was slow or stuck twice. All 8 tests passed. Open: private repositories on GitHub Team (per the docs, Free does not cover them) |
| 6 | Claude Code: whether one plugin can declare another as a dependency; exact hook payloads; headless JSON fields | 2 | Current Claude Code docs and a test plugin | **Verified** with Claude Code 2.1.292 (headless runs on the demo, 8 October 2026). (1) An installed plugin is a cached copy and may not reach outside its folder, so `.mcp.json` runs `node ${CLAUDE_PROJECT_DIR}/hub/cli.js mcp`; it works. (2) The plugin's tools are named `mcp__plugin_hub_hub__<tool>`. (3) Hook payloads all carry `session_id`, `transcript_path` and `cwd`. A `/hub:x` the person types arrives in `UserPromptSubmit` as `prompt`, and no `PostToolUse` for `Skill` follows. An MCP call arrives in `PostToolUse` with `tool_name`, `tool_input` and `mcp_server`. `Stop` has `last_assistant_message`. (4) SessionStart output reaches the session. (5) The marketplace must be registered on each machine (`claude plugin marketplace add <folder> --scope local`, then `install`): a relative `directory` path in the shared settings does not install. (6) In auto permission mode no permission prompt appears, so the skills ask for confirmation in the chat. Plugin `dependencies` are not used: the shared settings enable `sdd@sdd` beside the hub. |
| 7 | Codex and Cursor: skill invocation syntax (`$hub-name`, `/hub-name`), hooks, where usage can be read | 5 | Current docs, and SDD's `install.sh codex` and `install.sh cursor` in a scratch repository. Command help in phase 1a shows the forms marked as unverified until then | **Docs read** (9 October 2026; neither CLI installed here). Codex: skills in `.agents/skills`, invoked `$hub-x`; MCP and hooks in `.codex/` load only in a trusted project, and each changed hook needs approval again; session files under `~/.codex/sessions` with `token_count` events, a format documented only in the source. Cursor: skills in `.agents/skills` or `.cursor/skills`, invoked `/hub-x`; `.cursor/mcp.json` with `${workspaceFolder}`; `.cursor/hooks.json` (version 1) in a trusted workspace; no token counts on the machine (only the Admin API). Open: running the same step of one feature from all three assistants, the phase 5 exit check |
| 8 | SDD 2.3: the files each stage writes, their names and formats | 1a | Read the skill files at tag v2.3.0, then run one feature from `specify` to `tasks` in a scratch repository and copy the output into the fixtures | **Run** (SDD v2.3.0 with Claude Code, `specify` to `tasks`, size L, full route, $16.27, 9 October 2026; output in `packages/core/test/fixtures/sdd-2.3.0`). Confirmed: the file names and places, `.size` and `.route`, `tasks.json` (exactly `slug` and `tasks`), the surfaces in `sad.md`, `CONTEXT.md` at the root and per feature. Different, now read: criteria are headings (`### AC-01 (US-01) — happy path`) with Given/When/Then, clarify adds ids like `AC-02b`, and the tracker links each id (`[T05](./t05-….md)`); task ids are `T01`, not `T1`. Found: `sequences` writes no file of its own (it edits `sad.md` §6 and leaves `_sequences-log.md`), so `tech-design` shows done once `design` finishes. Not reached: `plan-tests`, `implement`, `review` (the review record's name and verdict are still assumed) |
| 9 | GitLab: sign-in through the browser on a self-managed instance needs an OAuth application registered on it | 1b | Ask the GitLab admin whether one exists. Fallbacks: a token pasted once, or `glab auth` | **Replaced:** setup takes a pasted personal access token (owner decision, 8 October 2026), so no OAuth application is needed. |
| 10 | The system keychain can be used through `git credential approve` and `fill`, with no native modules | 1b | Test with osxkeychain on macOS, libsecret on Linux and Git Credential Manager on Windows | **Verified on macOS** (osxkeychain: approve, fill, reject). Linux (libsecret) and Windows (Git Credential Manager) still to test. Without a helper the token stays in memory for the setup run, and the page says so. |
| 11 | The checks before install work for a group Owner who is not an instance admin | 1b | Call `GET /version`, group membership (access level 50), project or group runners, and group variables as such a user | **Verified** (GitLab CE 19.4.1, self-managed, Free, in Docker; `npm run test:gitlab`, 8 October 2026): version, Owner membership, the project's runners (instance runner seen) and group variables, as a non-admin Owner. |
| 12 | A team repository's CI can fetch the `hub-report` code from product-specs | 1b | Test `include: project:` across projects and a files-API read of `hub/cli.js` with `HUB_STATE_TOKEN` in a real team repository | **Verified** (GitLab CE 19.4.1, self-managed, Free, in Docker; `npm run test:gitlab`, 8 October 2026): the job clones product-specs over HTTPS with `HUB_STATE_TOKEN` as an `http.extraHeader` in git's environment, runs `hub/cli.js report` and pushes the snapshot. No `include: project:` needed. |
| 13 | `HUB_STATE_TOKEN` can push only to `hub-state` | 1b | On Free, a Developer-role token can push to any unprotected branch. Confirm, and accept it as a risk until `main` is protected in phase 2 | **Confirmed** (GitLab CE 19.4.1, self-managed, Free, in Docker; `npm run test:gitlab`, 8 October 2026): the token pushed to a new branch of product-specs. An accepted risk until `main` is protected in phase 2. Since phase 2 `main` takes no pushes, so the token can still write other branches, but nothing it writes reaches `main` without a merge request that passes `hub-guard`, and its bot user is not in `roles.yaml`. |
| 14 | A passed `hub-guard` stays valid until the merge request merges, even if `roles.yaml` on `main` changes in between | 2 | Found while wiring the guard | **Fixed** (10 October 2026): when `.hub/` changes on `main`, every open merge request runs `hub-guard` again (`hub-recheck`). Verified on github.com: a PO's open pull request that had passed failed after the PO became a designer. The same on GitLab CE 19.4.1: the merge request's new pipeline failed `hub-guard` (`npm run test:gitlab`) |
| 15 | On GitLab Free a protected branch cannot be limited to the Owner: a Maintainer of the group can change `hub-ci` and the protection of `main` | 2 | Found while wiring the guard | **Accepted risk**: setup tells the admin to keep the people of the hub at Developer in the group. `hub-ci`'s `main` takes pushes and merges from Maintainers only |
| 16 | A save can open its merge request and set it to merge itself with git alone (push options), so it works over HTTPS or SSH without an API token | 2 | `git push -o merge_request.create -o merge_request.target=main -o merge_request.merge_when_pipeline_succeeds -o merge_request.remove_source_branch` as a Developer | **Verified** (GitLab CE 19.4.1 Free, 8 October 2026): pushed as olena.k with only her git credential, the merge request opened, was set to merge when the pipeline succeeds, and merged in her name after `hub-guard` passed |
| 17 | The PowerShell setup script runs on Windows | 2 | Run a generated `setup-<user>.ps1` on Windows with Git Credential Manager, Node 22 and Claude Code | **Partly verified** (10 October 2026): a generated script ran to the end in PowerShell 7.6.6 on Linux, in Docker (`e2e/pwsh`, `HUB_PWSH_IT=1`), with Node 22 and git 2.39. It cloned the role's repositories, set the person up, told the admin and passed a second run. Open: Windows itself, with Git Credential Manager, `winget` hints and paths with drive letters |
| 18 | GitLab runs a `.post` job with `when: on_success` only when every earlier job passed, and one with `when: on_failure` only when one failed, so the hub can record a pipeline's result with no token | 3 | A team repository with a passing pipeline on `main` and a failing test on a feature branch | **Verified** (GitLab CE 19.4.1 Free, `npm run test:gitlab`, 8 October 2026). `main` recorded passed. On the red branch, `hub-tests-failed` ran, `hub-tests-passed` was skipped, and the failing test kept the pipeline red. Pushes to `hub-state` with `-o ci.skip` start no pipeline |
| 19 | The hub's cost per feature is within 10% of the provider's report for the same period (the phase 4 exit check) | 4 | Compare a month of the open totals with the admin console's monthly export for the team | **Partly verified.** On list prices the hub's cost equals Claude Code's own: a headless `/hub:status` run's record, made by the hooks, priced to $0.1581636, exactly the run's `total_cost_usd` (Claude Code 2.1.292, 9 October 2026). Subagents' transcripts are read too. Open: the comparison with the admin console's export, which needs a month of the team's real use. Seats are not billed per token, so the console's figures may differ by design |
| 20 | GitLab's commits API takes a file the size of the vendored hub | 1b | Commit `hub/cli.js` (2.8 MB) through `POST /projects/:id/repository/commits` | **Refuted** on GitLab CE 19.4.1: the request did not finish in five minutes, and one in a test run answered after 15 minutes with an error. Install writes product-specs with git instead (a shallow fetch, a commit and a push with the admin's token in git's environment); the API is kept for small files and merge requests |

Claims 8 to 13 were found while planning phase 1, 14 to 17 while building phase 2, 18 in phase 3, 19 and 20 in phase 4. Claim 5 was verified in phase 5. Claims 3, 11 and 12 are verified, 9 is replaced, 10 is verified on macOS and 13 is a confirmed, accepted risk. Phase 1b is not blocked; claim 10 on Linux and Windows is the open part.

## Not built yet in phase 2

- **Saving: built in revision 66.** A save that conflicts with a newer `main` is merged onto it once: each file three-way, and `signoffs.yaml`, which only grows, keeps both sides' entries. If lines still conflict, the person keeps their version or takes the newer one. A save made offline is queued and sent at the next look at the saves or `hub sync`. On GitLab CE 19.4.1 a force push drops merge-when-pipeline-succeeds, so the saver pushes a moved save with the push options again. They set it on the same merge request, which then merged in the person's name (probe, 9 October 2026). GitHub keeps auto-merge after the force push: a pull request moved this way merged with the new content (github.com, 10 October 2026).
- **Other saves.** The PM edits a feature's title and links and the token estimate on the site. Since revision 90 the owners of a document edit its words on Documents (the PO the wording of a story or criterion).
- **QA's test plan inside the spec turns clarify stale.** A sign-off approves the hash of the whole file, so QA's edit of `## Test plan` in `spec.md` (on the site, or SDD's `plan-tests` for size XS or S and the quick route) makes the PO's clarify sign-off stale, and clarify waits for the PO again. The site says so before the save. Open: whether clarify should approve the spec without its test plan section.
- **Usage was lost when the hub ran inside a Claude Code session** (fixed 23 October 2026). A site started from Claude Code's terminal passed that session's markers (`CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`, its session id) to the assistant the console starts, which then saved no transcript, so the hooks recorded no usage. The hub now removes those markers wherever it starts an assistant. Runs made before the fix by a site started that way are not recorded and cannot be recovered.
- **Figma on a Starter plan: export by hand.** In the cycle (Oct 26, 2026) Figma's MCP server drew all 25 frames of low-stock-alerts but stopped the PNG export after 4 (the plan's limit on MCP calls). The hub's instructions now say to have the designer export the frames from Figma into one folder for the assistant to copy in under the hub's names. Whether the site should take the exported files itself (a drop zone on the design card) is open.
- **The design path was not run against real Figma or Pencil.** The snapshots, the stamp, hub-guard's check, fan-out and the hand-offs are tested with files; whether Figma's MCP server exports a frame (`get_screenshot`) on the team's plan, whether a named version's link pins it, and how Pencil's MCP server is connected and exports are claims to check (specification, "Claims to check during the build"). Pencil is not yet among the MCP servers setup offers. Claude design was not tried either: how an assistant reads a claude.ai/design design to save its HTML, and how its link is shared, are to check.
- **Light edits were not tried by real people.** The checks are the hub's own reading of two texts; whether a PO judges "only the wording" well, and whether the warnings are the right ones, needs a pilot.
- **GitHub: still to come (claim 5).**
  - Advisory mode on GitHub Free with private repositories is built but not run: the test organization's repositories are public.
  - A person whose clone uses SSH alone has no token for saving from the site; `hub doctor` warns, and says how to sign in (`gh auth login`, `gh auth setup-git`).
  - The setup script on GitHub: it is generated the same way, and its clone URLs and `hub setup` are not checked against GitHub.
- **Metrics: still to come.** usage from Codex and Cursor (phase 5), and per-step estimates in the default `flow.yaml` (the admin sets them; the hub ships none rather than guessing).
- **QA and release: built.** The Releases page shows every feature from staging on, and a released one until its watch ends. The QA tab warns when a team's newest CI result is for an older commit than its newest change.
- **Plugin: still to come.** Nothing from the plan. Stage events (`hub_next` records the start, `hub_record` the finish), usage, the Codex and Cursor skills, and refreshing Claude Code's copy of the plugin in `hub sync` are built. A stage started outside the hub (an engine command typed directly) records no event.
- **Fan-out: built in revision 69** and verified on GitLab CE 19.4.1 and github.com (10 October 2026). On GitHub it needs the organization to let Actions open pull requests; setup warns when it does not.
- **People and roles: built in revision 70.** The membership check, adding a team later (Settings, then `hub connect-teams`), and the working role for a person with several.
- **Settings: still to come.** Changing the engine after install (run setup again). Settings has the guard settings, assistants, headless runs and links (revision 65).
- **Group Maintainers** (claim 15) is an accepted risk for now.

## Decided in code during phase 1a

The owner confirmed three of these on 7 October 2026: the contract team per feature, CI results not counting as later evidence, and partial evidence (see `docs/decisions.md`). The rest are notes:

- **A gate of other teams' leads with no other team.** When a feature has only the contract team, or no contract team, each team's own lead signs `tech-design`, `data-model` and `api`.
- **The contract merge request in phase 1a.** Without the host API, a merged contract merge request is seen as `contracts/` files on main.
- **Not in core yet (phase 2, with `hub-guard`):** who may append which `signoffs.yaml` entry, and `release.yaml` field by field.
- **Node 22 ends on 30 April 2027.** Raise the minimum to Node 24 before then.
- **Git calls.** Done on 8 October 2026: authors of every file come from one `git log --name-only` per repository, event-line authors from one `git blame` per event log, and the hub-state files from one `git cat-file --batch`. The demo's first load went from 0.9 s to 0.18 s. A very long history makes that one `git log` slower; limiting it by date is the next step if needed.

## Hub prototype

The prototypes are the UI reference and were not updated to revision 51. Where they differ, the specification wins:

- Step ids are `uxflows`, `design`, `datamodel`, `plantests` and `qafinal` (the specification uses `ux-flows`, `tech-design`, `data-model`, `plan-tests` and `qa-final`), and epic is shown as the engine stage `classify-size`.
- Task ids are `T-01` and a task can be `waiting`. SDD uses `T1` and the states `todo`, `in_progress`, `blocked`, `review` and `done`.
- The PM's go or no-go is also written to `signoffs.yaml`; sign-offs have no time or content hash; the QA decision has no cycle.
- The Android sample team has no lead, though the gates ask for every client lead.
- Role tiles for PM, designer and Ops are still fixed sample numbers.
- Not shown: answering a QA question, opening a task file, the headless result before saving, editing prices, the PM returning epic to the PO, a warning for an unknown cross-team reference.
- Settings does not reflect what was entered in the setup prototype (two separate pages with no shared data). It always shows Jira and four teams.
- The hub prototype shows four fixed sample teams although the list is free in setup.
- Phone: the tab row and the side menu scroll sideways without a hint.

## Setup prototype

- The GitHub path goes on to Install. In version 1 it stops before Install with a message that GitHub install is not available yet.
- There is no check that forking of the specifications repository is off.
- Team rows have no `id`.
- A team repository row on the phone has labels, but the preset buttons replace rows without asking.
- The GitHub Free state is reachable only through a prototype toggle.

## QA's tests after a deploy (revision 109)

- **GitHub is not offered.** It needs a personal token or a GitHub App that may start a workflow in QA's repository; neither was tried.
