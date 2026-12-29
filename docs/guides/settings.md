# Settings

For the admin. The hub's settings live in `.hub/config.yaml` in `product-specs`. The admin changes them on the site's **Settings** page; everyone else can read the page. A change is a save: a merge request on `config.yaml` that only the admin role passes, and that merges by itself. Repositories and the engine are set at install, and teams can be added, edited and removed here (see below). To change the engine, add its adapter under `.hub/engines/` and set `engine` in `.hub/config.yaml`.

## How strict hub-guard is

`hub-guard` runs on every merge request (pull request on GitHub) into `main` of `product-specs`. It decides by the settings on `main`, so a merge request cannot loosen its own check.

**Mode**

| Mode | What happens to a change that breaks a rule |
|---|---|
| **Enforce** (default) | It does not merge. For a save from the site, the reason appears on the site and the branch is deleted. |
| **Advisory** | It merges anyway. `hub-guard` lists the problems in its log and, for a save from the site, in `hub-state`; the site shows the save as "merged with warnings". |

Choose Advisory for a team that wants the flow and the site without the restrictions, and for private repositories on GitHub Free, which have no rulesets or auto-merge.

**Checks you can switch off**

| Check | When it is on | When it is off |
|---|---|---|
| Files by role | Each role changes only its own files (`.hub/roles.yaml` lists them). | Anyone in `roles.yaml` may change any file. |
| Who signs a gate | A sign-off or a QA decision comes from the step's role and the right lead. | Anyone in `roles.yaml` may sign any gate, in their own name. |
| Everyone who pushed | Every person who pushed to the branch is judged, not only its author. | Only the author is judged. |
| People not in roles.yaml | A change from someone who is not in `roles.yaml` is refused. | Anyone with access to the repository may change files. |

**Never relaxed.** Whatever the mode and the checks say, these stay admin-only and are refused even in advisory mode, because they run on every machine:

- `.hub/` and `hub/`;
- the assistants' files: `.claude/`, `.claude-plugin/`, `.agents/`, `.codex/`, `.cursor/`, `CLAUDE.md`, `AGENTS.md`;
- CI files: `.github/`, `.gitlab-ci.yml`, `ci/`.

`signoffs.yaml` stays append-only, and a new sign-off must name its author. A hub file that would not load (`.hub/`, `feature.yaml`, `signoffs.yaml`, `release.yaml`, `verification.yaml`, a bug file) is refused too, so a typo can never break the site for everyone.

The checks change what the guard lets through, not what the site offers: a Sign off button still appears only for the step's owner.

In `config.yaml`:

```yaml
guard:
  mode: enforce        # or advisory
  checks:
    files: true
    signoffs: true
    pushers: true
    members: true
```

## Integrations

The first tab of Settings has one row for each kind of tool: tasks, design, documents, a browser for tests, code and notifications. Choose one tool from the list, or None. **Details** holds what the tool needs and which roles use it. All the changes of the tab go in one save.

### Notifications

The pipeline on `main` writes to one channel of Slack, Discord or Rocket.Chat, so messages arrive even when nobody has the site open.

1. Make an incoming webhook in the messenger and pick its channel there. The webhook decides where messages go; the channel name on Settings is only for people.
2. Keep the webhook's address on the git host, never in a file or on the site: anyone who has it can write to the channel.

   | Messenger | Name of the variable or secret |
   |---|---|
   | Slack | `HUB_SLACK_WEBHOOK` |
   | Discord | `HUB_DISCORD_WEBHOOK` |
   | Rocket.Chat | `HUB_ROCKETCHAT_WEBHOOK` |

   On GitLab it is a CI/CD variable of `product-specs`: tick Masked and Protected, and untick Expand variable reference. On GitHub it is an Actions secret of `product-specs`.
3. Choose the messenger on Settings and save. After the merge the channel gets its first message.

| What to send | What arrives |
|---|---|
| Only what needs someone (default) | A step is ready, came back, is stopped or needs a sign-off; a new bug or a retest; a red pipeline; overdue questions |
| Everything | All of that, every step, every bug's status, and releases |
| Only releases | The go or no-go, each stage of the rollout, and the release |

**Quiet hours** hold the messages back, in the time zone the page shows, and on weekends if you tick it. The first run after them says everything at once. **Remind when nobody moves** says a waiting step again after the days you choose. Both work on time only with a pipeline schedule on `main`.

One run sends one message with all that changed. If a message does not arrive, Settings shows why under **Last messages**, and the next run sends it again. On GitLab, what comes from the team repositories (a red pipeline, a finished build) is told at the next merge into `product-specs`; to hear of it sooner, add a pipeline schedule on `main`, such as every hour.

A project installed before this version gets the `hub-notify` job by running setup again on GitLab, or `hub upgrade` on GitHub.

## Restrictions for the assistants

What no code assistant may do. **Whole project** is the admin's and applies in `product-specs` and in every team repository. A team lead chooses the team and adds rules for its repository. A team can only add: the strictest rule wins.

| Kind | Example | What it does |
|---|---|---|
| Secrets | `.env`, `**/secrets/**` | The assistant does not open these files |
| Files | `/hub/**`, `migrations/**` | It may read them, but not change them |
| Commands | `git push --force` | Written by its start: `git push` also covers `git push origin main` |
| Internet | `example.com`, or any site | Sites it opens by itself |
| Skip all questions | | Switches off Claude Code's mode that asks nothing |

Each rule is **Never** or **Ask first**. **How strict** fills in a ready set: Open (only secrets), Careful (recommended) or Strict (every command asks). **Try it** says what a rule would do to a command, a file or a site.

Saving the project's rules writes them, in the same merge request, into the files the assistants read in `product-specs`. `hub-fanout` brings them to each team repository, in the merge request its lead merges. What a team wrote itself in `.claude/settings.json` stays.

**Does it hold?** Claude Code follows all the rules. Codex follows the commands, once the person trusts the folder. Cursor is not covered yet. The rules stop mistakes; they are not a wall: a script can still open a file, and a person can change files on their own machine. To make them firm, your IT installs the file that the page gives as Claude Code's managed settings on every computer.

The rules are kept in `.hub/limits.yaml` and `docs/limits/<team>.yaml`.

## Who releases a team

On **Teams**, press Edit and choose **Released by**: Ops, or the team's lead. By default the lead releases an Android or iOS team, and Ops the others.

That person makes releases on the **Releases** page. A release holds a few features and fixes, a version and release notes. The notes are written from the list, and every word can be changed. Nothing goes out until each feature has the PM's go and QA closed each bug. The hub records how many people have it; the person rolls out in their own tool.

## Servers

Where people test and where the product runs. Only addresses: no password goes here.

1. Add each server: its name, address, kind (dev, staging, production) and team.
2. Tick **One feature at a time** for a dev server. Leave it off for a shared one, such as staging.
3. Ask each team to add the check to its deploy job. The page shows the lines to copy for each server, under **Lines for the deploy job**. On GitLab the check and the deploy are one job: it asks the hub first, then deploys.

On **Releases, Servers** everyone sees which servers are free and who holds the others. QA, a developer, Ops or the PM holds a free one for a feature. It is free again when QA signs the check, or the final check if you choose that. Until then the holder, the tester, the lead of the server's team or the admin can free it. Whoever needs a held server presses **Wait for it**: the first in line gets it by itself.

The check knows the feature from the branch, `feat/<slug>`. A deploy by hand, past the pipeline, is not stopped.

### Run QA's tests after a deploy

On GitLab, for a QA group that keeps its tests in its own repository. The hub gives the lines; the team's pipeline starts the tests.

1. Edit the server and tick the group under **After a deploy, run the tests of**.
2. The team copies the new lines from **Lines for the deploy job** into its `.gitlab-ci.yml`, once. Change `deploy-<server>` when its deploy job has another name.
3. QA keeps the feature's tests on a branch of the same name, `feat/<slug>`.

After each deploy GitLab starts QA's pipeline as the person who deployed, and the result shows on the feature's QA tab. No token is needed. That person must be a Developer or higher in QA's repository.

- **The test job is orange.** QA has no branch of that name, or QA's project lets only maintainers set pipeline variables. For the second, set **Settings, CI/CD, Variables, Minimum role to use pipeline variables** to Developer there, or delete the `variables:` line; the tests then use their own address. The team's pipeline stays green either way.
- **The address.** The tests read the server's address in `HUB_TEST_URL`, as on a person's computer.
- **On GitHub** this is not offered yet: a workflow needs a token of yours to start one in another repository.

On GitLab, a team repository set up before this version gets the `.hub-server-check` job when setup runs again.

For Android and iOS, a developer of the team gives QA a link to the build (TestFlight, Firebase or another) with **Give QA a build** on the feature's QA tab.

## Other settings

| Setting | What it does |
|---|---|
| Assistants | Which assistants people may choose. Claude Code is always on. A newly allowed assistant gets its files with the next install run. |
| Headless runs | Lets the PO and the team leads start a read-only validation run from the site, under their own assistant seat. Off by default. |
| Issue tracker | None, Jira (its address and project key) or TaskMe (nothing to fill in), and whether tasks and bugs are copied to it. The copy goes one way, when someone runs `/hub:copy <slug>`: what people change or complete there never changes the hub. Turn on the tracker's MCP server too, below. |
| Links | The Confluence space and the Figma file for the whole project. Each feature's own links (Jira or TaskMe, Figma, staging) are on the feature's page, where the PM edits them with **Edit details**; the designer sets the feature's Figma page with **Set the Figma page**. |

## MCP servers for the assistants

Each role's assistant uses a few servers beside the hub's own: Figma, Jira and Confluence, TaskMe, the git host, a browser for staging. Choosing a tool under Integrations turns its server on, with the roles that get it. That writes its address in `config.yaml` (`mcp:`), with no token: each person signs in from their own assistant.

| Server | Address | Roles by default | For |
|---|---|---|---|
| Figma | `https://mcp.figma.com/mcp` | Designer, Engineering, QA | Frames, components and variables; a page per feature |
| Jira and Confluence | `https://mcp.atlassian.com/v1/mcp` | PO, PM, QA | Each feature's issue and pages |
| TaskMe | `https://mcp.taskme.pro/mcp` | PO, PM, Engineering, QA | Each feature's list; the copies of `/hub:copy` |
| GitLab, or GitHub | `<your GitLab>/api/v4/mcp`, or `https://api.githubcopilot.com/mcp/` | Engineering, QA, PM, Ops | Merge requests, pipelines, issues |
| Playwright | `npx @playwright/mcp@latest`, on each machine | QA, Engineering | A browser for staging |

A person gets the servers of their roles when they run their setup script, or later on Your guide (Help, then **Your tools**) or with `/hub:connect`. Each step's prompt names the servers that serve it, so nobody pastes a Figma link or a Jira key. GitLab's server comes only with recent versions of GitLab: check that yours has it before you turn it on. Figma's answers on the plans and seats Figma allows.

## The host checklist

The admin's Settings page reads, on the host, what install set up, with the admin's own git credential:
- **GitLab:** the protection of `main`, the CI configuration, "Pipelines must succeed", forking, `hub-state`, and each token with its expiry date. A token that expires within 30 days is marked "to do".
- **GitHub:** the ruleset, auto-merge, `hub-state`, the two organization settings, and each team's secret and workflows.

It only reads. What it marks "to do" says what to do: renew a token, run setup or `hub connect-teams` again, or merge a team's pull request.

## Prices

Costs are API-equivalent: what the same work would cost at the provider's list prices. On seats, work is not billed per token. Settings shows the hub's table, with the day it was read, and the project's overrides. The admin changes a model's prices with **Edit**, saved under `prices` in `config.yaml`, and goes back to the hub's with **Use the hub's**. An override applies to that model and to every model id it starts.

## Teams

The project's teams are listed on Settings. The admin:

- **Edits** a team's name, repository, kind and test command, and chooses which team publishes the API contract (one at most). A team's id stays: features refer to it.
- **Removes** a team. A team that people are still in is refused, with the reason: move them to another team on the Team page first. The removal leaves the team's repository and its jobs as they are.

## QA groups

On **Teams**, under **QA groups**. A small team needs none. Add groups when one part of QA checks the clients and another the backend API.

- **Checks:** the teams whose work the group checks. A group that checks the backend gives it a column among the criteria.
- **People:** what these teams need from QA waits for the people you tick. Tick nobody and it waits for every QA. Any QA may still sign.
- **Keeps its tests in:** the repository it checks, or its own. After you add one with its own repository, run `node hub/cli.js connect-teams` when the change has merged. It opens the `hub-report` merge request there, and someone of QA merges it. On GitLab the result is published after your tests, so a repository without tests publishes nothing. On GitHub, run `connect-teams` again after you add the first workflow with tests.

The hub learns the feature from the branch, `feat/<slug>`. For tests that run after a deploy, set the CI variable `HUB_FEATURE` to the feature's slug. A name that is no feature is not recorded: the `hub-tests` job turns orange and says so. A red run stops the autotests step.

## Show each test on the site

The QA tab of a feature lists each test of the latest run, the failed first, for everyone. The hub reads it from a JUnit XML file, which nearly every test tool can write.

1. Let the tests write the file: `node --test --test-reporter=junit --test-reporter-destination=junit.xml`, `npx playwright test --reporter=junit`, `pytest --junitxml=junit.xml`. Gradle writes it by itself.
2. On GitLab, keep the file for the next job, also when a test fails:

```yaml
api-tests:
  stage: test
  script:
    - node --test --test-reporter=junit --test-reporter-destination=junit.xml
  artifacts:
    when: always
    paths: [junit.xml]
    reports: { junit: junit.xml }
```

The hub looks for `junit.xml`, `report.xml`, `test-results/`, `reports/` and Gradle's `build/test-results/`. For another place, set the CI variable `HUB_TEST_REPORT` to the file or folder. The list goes to `hub-state`, so a test's message must not hold a password or a customer's data. On GitHub the list is not read yet: only passed or failed shows.

Put a case's number in the name of its test, such as `TC-0001 a paid order shows where it is`. The case on the QA tab then shows that test's result.

## Run the tests on your computer

On the QA tab, **Run on this computer** runs the test command of your team or QA group in your clone and shares the result as a local run. You can choose a server: the tests read its address in `HUB_TEST_URL`. Production is not offered. A local run never opens the autotests step. The admin sets the command on Settings, **Teams**. In a terminal: `node hub/cli.js test <slug> [--team <id>] [--server <name>]`.

## Send a fix

When QA files a bug on your team, change the code in your copy of the repository, on `feat/<slug>`. Then press **Send the fix** on the feature's QA tab or on the bug's task page. Choose the files and say in one line what you fixed. The hub commits, pushes and opens the merge request in your name. When it merges, the bug moves to retest by itself, while your hub runs. The page shows the stage: sent, tests, merge, retest.

- **A review first:** untick **Merge it when the tests pass**.
- **The tests failed:** change the code and send it again. The same merge request takes it.
- **On GitHub:** the pull request merges by itself only where the repository allows auto-merge. Otherwise someone merges it.

## Add a team after install

On Settings, **Add a team** with its name, its repository in the group or organization, and its kind. That is a save on `config.yaml`. When it has merged, run this in your clone of `product-specs`:

```
node hub/cli.js connect-teams
```

It runs install's team steps for every team, and skips those already connected:
- **GitLab:** the `hub-report` merge request in the new repository, and its fan-out token.
- **GitHub:** the deploy key's secret, and the pull request with the `hub-report` and `hub-fanout` workflows.

It uses your setup token: the one git's credential helper keeps from setup, or `HUB_SETUP_TOKEN`. Running setup again instead also works, but rewrites `config.yaml` from the setup answers, so enter the new team there too.

## Usage records

Per-person usage is encrypted to the person, the admins and the PMs, as `.hub/roles.yaml` names them when it is published. After the PM or an admin changes, run this on the admin's or a PM's machine:

```
node hub/cli.js usage rekey
```

It encrypts every record in `hub-state` again for the people `roles.yaml` names now. A record that was not encrypted to your key stays as it is, and the command says which.
