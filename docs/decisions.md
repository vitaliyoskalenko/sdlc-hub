# Decisions

A dated log of what was decided about SDLC Hub and why. The newest entries come first. The specification shows the result; this file keeps the reason. "Owner" means the product owner decided. "Proposed" means Claude proposed it in the phase 1 plan, which the owner approved.

## 2026-12-29: Revision 110, simpler QA and Release pages

### One table and one bar on the QA page
- **Decision:** Each criterion is one row with its tests, its bug and QA's check. One bar shows the next step. Bugs, cases, runs and decisions are folded.
- **Why:** The owner found the page overcomplicated. Three designs were drawn with the Delivery cost feature, and the owner chose the first.
- **By:** Owner.

### A check and its bug are one save
- **Decision:** On the site, a Fail files the new bug or moves a bug in retest back to open. A Pass closes a bug in retest when every platform it is about passes. The assistant's command is unchanged.
- **Why:** QA had to say the same thing twice: once for the criterion and once for the bug.
- **By:** Proposed with the design, the owner approved.

### The Release page is the way to production
- **Decision:** Seven steps in order, with the person who does each. Only the step that is on now is open.
- **Why:** The page showed every control of every role at once. The owner chose this design from three.
- **By:** Owner.

## 2026-12-29: Revision 109, QA's tests run after a deploy

### The admin ties a server to QA's tests, and the team's pipeline starts them
- **Decision:** A server names the QA groups whose tests run after a deploy to it. Settings gives the lines: a GitLab `trigger` job after the deploy job, on QA's branch of the same name. The hub starts nothing itself.
- **Why:** The owner fixed a bug and asked whether the tests run again by themselves. They do not when QA keeps them in its own repository. Tried on GitLab CE 19.4.1: a developer's `trigger` job needs no token. Calling the trigger API with the job's own token was refused until QA's project allowed it, and starting on QA's `main` was refused for a developer.
- **By:** Owner.

### Not on GitHub yet
- **Decision:** The choice is hidden for a project on GitHub.
- **Why:** A workflow needs a personal token or a GitHub App to start one in another repository. That is a secret the team would have to keep.
- **By:** Proposed.

## 2026-12-29: Revision 108, a fix is sent from the site

### Send the fix
- **Decision:** A developer commits, pushes and opens the merge request of a fix from the site, from their own clone. New files are listed but not ticked. It merges by itself when the tests pass, unless the person unticks it.
- **Why:** The owner played QA and web developer: the bug came on the site, and the fix had to leave through a terminal. An unticked new file cannot carry a password or a note by accident.
- **By:** Owner asked, the limits are proposed.

### A merged fix moves its bug to retest
- **Decision:** The site of the person who sent the fix watches the team's `main` and saves the status in their name, through the same merge request and `hub-guard` as a change by hand. Not when it is sent: only when it has merged.
- **Why:** The owner asked for it. The CI of a team repository may not write to `main` of product-specs, so the person's own hub does it.
- **By:** Owner asked, the way is proposed.

### A fix that is pushed already gets one empty commit on GitLab
- **Decision:** When everything is pushed, the hub adds an empty commit with the fix's message. Not on GitHub, which opens the pull request through its API.
- **Why:** GitLab opens a merge request from push options only when the push brings something, and the hub keeps no API token on a person's machine.
- **By:** Proposed.

### The hub's GitLab jobs use an image that has git
- **Decision:** `node:22` instead of `node:22-alpine` plus `apk add git`. An image without git still works: the job then installs it. A project installed earlier gets it when the admin runs setup again and the leads merge the `hub-report` request.
- **Why:** On the local GitLab two small jobs spent almost 5 minutes on downloading git, and one failed on it. The image is larger (about 380 MB against 60), but a runner that keeps its images downloads it once. Runners that start empty every time download it on each job.
- **By:** Owner.

### A sent fix shows where it is
- **Decision:** Four stages: sent, tests, merge, retest. The hub works them out from the CI result on `hub-state` and from the team's `main`.
- **Why:** "Waiting to merge" for five minutes did not say what happens. Asking GitLab itself would need an API token on each developer's machine.
- **By:** Owner asked, the way is proposed.

## 2026-12-26: Revision 107, activity, the test report and QA's own repository

### A feature has an Activity tab
- **Decision:** One list of who did what, for everyone, read from git. Nobody writes it and no new record is kept.
- **Why:** The owner asked to see everything that is done with a feature. Git has it all: the titles of the hub's commits, the sign-offs, the stage events and the changes of each team's snapshot.
- **By:** Owner.

### The test report comes from JUnit XML
- **Decision:** The hub reads the tests of a run from a JUnit XML file and keeps the names, results and first lines of each failure on `hub-state`, up to 1000 tests a run.
- **Why:** The owner asked that the whole team sees what passed and what failed. Nearly every test tool writes this format, on every platform.
- **By:** Owner asked, the format is proposed.

### QA runs its tests from the site, on its own computer
- **Decision:** The button starts the command the admin set, in the person's clone. The page sends only which tests and which server. Production servers are refused, and the run is local: it opens no gate.
- **Why:** The owner asked for it. A command typed in the page would let a page run anything on a person's machine.
- **By:** Owner asked, the limits are proposed.

### A QA repository without tests reports nothing
- **Decision:** Its report job runs only after tests. A run named for a feature that does not exist fails and is not recorded.
- **Why:** On the local GitLab an empty QA repository would have published "passed" for a feature nobody tested, and a misspelled `HUB_FEATURE` was lost in silence.
- **By:** Proposed.

## 2026-12-25: Revision 106, what two features played on the local GitLab changed

One feature with two teams and the real engine, and one with four teams (backend, web, Android, iOS) and stub stages, were played through the steps by their own people.

### A record that only grows is added, never merged by lines
- **Decision:** A sign-off or a verdict that meets a newer `main` is put after the newest records, as often as `main` moves. The person is not asked.
- **Why:** Three leads signed one step in the same minute. The line-by-line merge mixed two of them into one record, `hub-guard` refused it, and two sign-offs were lost.
- **By:** Proposed.

### The feature stays with the team that is furthest behind
- **Decision:** A team that merges ahead does not move the feature's current step past a team whose review asked for changes.
- **Why:** The feature read as merging, and the lead who had to fix the review was told that merging cannot start yet.
- **By:** Proposed.

### A passed-by sign-off can still be given
- **Decision:** A step that needs only a person's sign-off waits for it, also when the feature went on. Missed is for a result nobody made.
- **Why:** The size was passed by, and then nobody could sign it: the feature could never be complete.
- **By:** Proposed.

### The assistant takes the newest main before it answers
- **Decision:** The tools that say where a feature is, or sign a gate, fetch `main` and `hub-state` first, and say so when they cannot. The site shows the same line.
- **Why:** QA was told that the tasks were not signed, a minute after they were.
- **By:** Proposed.

### A feature released by its teams is counted in teams
- **Decision:** Releases says "2 of 4 teams live" until every team is at 100%, not the percent of the slowest team.
- **Why:** Order tracking read "0%, not started" while the backend and the web app were live and Android was at 25%.
- **By:** Proposed.

### The server check and the deploy are one job
- **Decision:** The deploy job extends `.hub-server-check` and starts its script with the check.
- **Why:** As a job of its own, a manual check that must pass blocks the pipeline, so the hub never hears that the tests passed. One that may fail lets the deploy go on.
- **By:** Proposed.

### Which team waits, not Blocked
- **Decision:** The header says that a team waits. In the flow, a team that can work shows as working with its count of tasks, and only the team with nothing left to do shows as waiting.
- **Why:** Three of four teams were building while the page said Blocked in red.
- **By:** Owner (the need: several clients at once must be visible); proposed (the form).

## 2026-12-25: Revision 105, a line for a busy server, quiet hours, reminders, people of QA groups

### A held server has a line
- **Decision:** `next` in `docs/servers/<id>.yaml` lists who waits. When the hold ends by a sign-off or is freed, the first in line holds the server, with no action by anyone.
- **Why:** "Ask Iryna" left two people to agree outside the hub, and a freed server went to whoever looked first.
- **By:** Owner (go on with what was left out); proposed (the form).

### A deploy does not take a server by itself
- **Decision:** The hold stays a person's action. The pipeline only asks (`server-check`).
- **Why:** A hold is a commit on `main` in a person's name. A pipeline that writes there would need a token able to write to `main`.
- **By:** Proposed.

### Messages have quiet hours and reminders, and no "Send a test"
- **Decision:** `quiet` and `remind_days` in `notify:`. The first message after a save is the test.
- **Why:** The address of the channel is only in the host's CI, so the site cannot write to it. A button would need the secret on people's machines.
- **By:** Owner (go on with what was left out); proposed (the form).

### A QA group may name its people
- **Decision:** What a feature needs from QA waits for the people of the groups that check its teams. Any QA may still sign.
- **Why:** A second QA department should not see the first one's work as its own. Making the sign-off strict would stop a feature when one person is away.
- **By:** Proposed.

## 2026-12-25: Revision 104, test cases, QA groups and the ways of working

### Test cases are files QA adds by hand or with the assistant
- **Decision:** `hub/cases/TC-NNNN.yaml`, one file for each case. `/hub:cases` proposes the missing ones, and the person picks. Cases change no gate.
- **Why:** The owner asked that QA can add cases both ways. The engine's `test-plan.md` stays the engine's document; a file for each case has its own history and does not conflict with it.
- **By:** Owner (the need); proposed (the form).

### QA can be several groups, each with its own repository
- **Decision:** `qa:` in `config.yaml` names the groups, the teams each checks and, if it has one, its test repository. A red run there blocks the autotests step; a missing run does not.
- **Why:** In many companies one QA department checks the clients and another the backend API. If a missing run blocked, a group with no test for a feature would stop it for ever.
- **By:** Owner (the need); proposed (the rule).

### Other ways of working are listed, not offered
- **Decision:** Settings lists Spec Kit, OpenSpec, BMAD Method and Superpowers in grey, as needing an adapter.
- **Why:** The owner wants people to see they are possible. None was tried with the hub.
- **By:** Owner.

### Home, Help and Your guide are shorter
- **Decision:** Connecting tools is one line on Home and a dialog. Help is a search and a few doors. Your guide is opened from Help, not from the side panel. Longer explanations are behind an "i".
- **Why:** The owner found the pages too long for people.
- **By:** Owner.

## 2026-12-25: Revision 103, releases per team

### Each team ships its own release
- **Decision:** `docs/releases/<team>-<version>.yaml` holds one team's release: features, fixes, release notes and the rollout. A feature named in such a release is out when every one of its teams is at 100%; the watch then starts.
- **Why:** The owner's company ships a few features and fixes together, and each team at its own time. One rollout per feature could not show the web app live while the apps wait in store review.
- **By:** Owner (the need); proposed (the form).

### The team's setting says who releases it
- **Decision:** `released_by` of a team is `ops` or `lead`. Left out, the lead releases Android and iOS, and Ops releases the rest.
- **Why:** In the owner's company a release manager ships backend and web, and the team leads ship the apps.
- **By:** Owner.

### Nothing unready goes out
- **Decision:** `hub-guard` refuses to raise the rollout while a feature lacks the PM's go or a bug is not closed. Once it is going out, its list no longer changes.
- **Why:** The go is per feature, and the release must not get around it. The list is the record of what people received.
- **By:** Proposed.

### The feature's own rollout stays for those who want it
- **Decision:** A feature in no team release keeps the rollout in its own `release.yaml`.
- **Why:** Released features stay as they were, and a project with one team needs no second file.
- **By:** Proposed.

## 2026-12-25: Revision 102, test servers with a hold, and test builds

### One feature holds a server while it is tested
- **Decision:** The admin lists the servers on Settings. A server marked "one feature at a time" is held through a file on `main`, `docs/servers/<server>.yaml`. The team's deploy job asks `hub server-check` first, and stops when another feature holds it.
- **Why:** The owner's company tests on several dev servers, and a deploy of another feature destroys what QA is testing. GitLab Free has no approval for an environment, so the check is a job of the team's own pipeline.
- **By:** Owner (the need); proposed (the form).

### A hold ends by itself
- **Decision:** The server is free when QA signs the check, or the final check if the admin chooses that. Nothing is written then: the hub works it out from the sign-offs. The holder, the tester, the lead of the server's team and the admin free it sooner.
- **Why:** People forget to free a server. The final check often runs on staging, so the check is the default.
- **By:** Proposed; the owner may change the default.

### Asking for a server is left to people
- **Decision:** The page names who holds the server. There is no queue, no request with an answer, and a deploy does not take the hold by itself.
- **Why:** A team pipeline has no right to write to `main`. A queue is worth building once teams really wait.
- **By:** Proposed.

### An app reaches QA as a link
- **Decision:** `hub/builds.yaml` of the feature lists the test builds (TestFlight, Firebase or any https link), added by a developer of the team or Ops. The QA tab shows the last one of each app.
- **Why:** The owner asked for a place where QA finds the build. The hub keeps no app file.
- **By:** Owner.

## 2026-12-25: Revision 101, restrictions for the code assistants

### Two levels, and a team only adds
- **Decision:** The admin sets the project's restrictions; a team lead adds the team's. Rules only forbid or ask. The hub writes them into the files each assistant reads.
- **Why:** The owner wants limits on both levels. With no "allow" rule there is nothing a team could loosen, so the guard needs no comparison of the two.
- **By:** Owner (the levels); proposed (the form).

### The team's file is outside `.hub/`
- **Decision:** `docs/limits/<team>.yaml`, which that team's lead may change.
- **Why:** `.hub/` stays the admin's in every guard mode.
- **By:** Proposed.

### Cursor is not covered, and exceptions are not built
- **Decision:** The page says Cursor is not covered. There are no timed exceptions for a person.
- **Why:** Cursor's documentation does not say that a deny wins, and a project file may replace people's own lists. An exception for one person cannot be written into a file the whole team shares.
- **By:** Proposed.

## 2026-12-25: Revision 100, Settings by kind of tool, and notifications

### One choice for each kind of tool
- **Decision:** Settings has tabs. Integrations has one row and one list for each kind of tool, and choosing a tool turns its server on for the roles that use it. The table of every server with switches is gone.
- **Why:** The table showed every variant at once, and the tracker and its server were set in two places.
- **By:** Owner.

### Slack, Discord or Rocket.Chat hears what needs someone
- **Decision:** The pipeline on `main` writes to one channel. The webhook's address stays in the host's CI. What was already told is kept in `hub-state`, so nothing is lost or said twice.
- **Why:** The hub has no server, and a person's site is not always open; the pipeline is the only part that always runs.
- **By:** Owner (the messengers); proposed (the way it is sent).

### Left out of notifications for now
- **Decision:** No quiet hours, no reminders of a step that waits long, no mention of a person, and no "Send a test" button.
- **Why:** The first three need a schedule or a list of messenger accounts. The site has no address to test with; the greeting after the save is the test.
- **By:** Proposed.

## 2026-12-25: Revision 99, the new look: side panel, Home and the flow diagram

### The menu is a side panel that folds
- **Decision:** One side panel replaces the menu and the top bar: the project, the pages, the person. It folds to icons and is remembered per browser. The console and the bell stay at the top right.
- **Why:** The owner wants the panel kept, and room for wide screens such as the flow.
- **By:** Owner.

### Home says one thing first
- **Decision:** The first action is one large button; the others follow in a few words each. The project numbers are folded. The full text of an action stays on its task page and in notifications.
- **Why:** Home was a wall of sentences. The owner asked for text a person takes in at a glance, with the rest one click away.
- **By:** Owner.

### The flow is a diagram with a row for each team
- **Decision:** The steps run from left to right, with a lane per role. When a feature has several teams, Engineering has a row for each: who builds, who is done, who waits for whom. The step's panel lists the same in words. The view "Path" is now "Done so far", and the legend names only the marks on the diagram.
- **Why:** The old map drew one mark for a step that four teams did at once, so nobody saw which team was behind.
- **By:** Owner.

### Adopt is called Import existing work
- **Decision:** The page left the menu and is a button on Features. The command stays `/hub:adopt`.
- **Why:** The name said nothing to the people who need it, and a project needs it once.
- **By:** Owner.

## 2026-12-24: Revision 98, TaskMe can be the issue tracker

### What a person does comes first on the screen
- **Decision:** Home starts with the next actions; the project statistics come after them. Once a step has a result, its panel starts with why it waits, Sign off and Return for whoever signs it; the rest is below, and a stage still to run comes before its sign-off. A lead whose team's branch has older shared files is told to merge hub-fanout's merge request before the step's own work.
- **Why:** In the full run the sign-off stood far down a long panel, the actions stood under numbers nobody acted on, and leads started stages on an older spec.
- **By:** Proposed.

### An answer after the task split says whether it needs a task
- **Decision:** Settle… asks it once the team's tasks are split. With yes, the settled row carries "needs a task" and the time, and that team's tasks are to recheck until the split is newer or the lead confirms it.
- **Why:** In the full run an answer changed what had to be built, and no task ever said so. The hub cannot tell from the text, so the person who settles it does.
- **By:** Proposed.

### Copying again asks nothing
- **Decision:** `/hub:copy` asks for a yes before it makes a new copy or a list. A run that only updates or completes the hub's own copies goes on.
- **Why:** The person started the command for that, and the same question came at every refresh.
- **By:** Proposed.

### The hub merges a team's branch before a stage
- **Decision:** `hub_update_branch` merges the remote's `feat/<slug>` and main into the person's clone. A conflict in a file `_handoff.md` lists takes main's copy; `tasks/tracker.md` is merged task by task and cell by cell. Any other conflict undoes the merge and names the files. It refuses with uncommitted changes and never pushes.
- **Why:** In the full run every round of shared files conflicted in the team's branch, and two developers who finished different tasks conflicted in the tracker. Both have one right answer, and the assistant was told it in a paragraph it had to follow by hand.
- **By:** Proposed.

### A team that finished early goes on
- **Decision:** While other teams are still at a step each team does in its own repository, a team that is done goes on with the next such step: after `implement` its review, then ship. The feature's current step stays where the others are, and the sign-offs open once every team is there.
- **Why:** In the full run the backend was built and waited for the web team before its own review.
- **By:** Proposed.

### Ops saves the checklist and the versions once
- **Decision:** On the Release screen Ops ticks items, adds items and writes versions, then saves them together in one merge request; `hub_release_edit` takes the same as a batch. The smoke check, the go or no-go and each rollout stage stay a save of their own.
- **Why:** The first full release took about ten merge requests, each one waited for before the next tick. The three kept apart are decisions with their own moment.
- **By:** Proposed.

### After a return, verify waits for the bugs and for new verdicts
- **Decision:** While a return to `verify` is unanswered, verify cannot be signed with a bug that is not closed or rejected: the site, the plugin and `hub-guard` ask the same rule. A new bug records `found_at`; a pass older than a bug on the same criterion and platform (by `found_at`, or by the return that names the bug) reads "check again" and counts as open, until a newer verdict or a verify signed after the bug. Every return from a gate after `verify` to it or before it starts a new QA cycle, the PO's at `accept` too.
- **Why:** In the full run only the site refused such a sign-off, the old verdicts still said pass after the return, and the PO's return left the cycle number as it was.
- **By:** Proposed.

### The retest of a returned feature comes first, and hints wait for the pointer
- **Decision:** When a feature was returned, QA's "Retest" is listed among the urgent actions on Home. A hint ("i") opens when the pointer moves over it, on focus or on a tap, not when a page opens under a pointer at rest.
- **Why:** The browser tests found both: the retest stood below a plain recheck, and on a phone-sized screen a hint that opened by itself covered the button of the command below it.
- **By:** Proposed.

### The rollout is offered after the go
- **Decision:** Until the PM's go, the site disables a higher rollout stage and says why. A lower stage stays possible, so a rollout can always be taken back. The check is in the site only.
- **Why:** In the cycle Ops could start the rollout of a release that the PM had just refused.
- **By:** Proposed.

### What was shipped stays shipped
- **Decision:** `hub report` keeps a team's merged merge request in every later snapshot: from main, and from the feature's branch while a fix has no merge request yet. When no earlier record has it, main reads it from the host's merge commit.
- **Why:** In the cycle the fix of a bug was merged, then the shared files. The second run of main dropped the merge request, and the feature fell from step 16 back to step 14, `ship`, with QA's sign-off no longer possible.
- **By:** Proposed.

### A no-go says why and is seen
- **Decision:** A no-go asks for a reason, kept in `release.yaml` (`go.reason`). Once the PO accepted, a no-go makes `accept` blocked, with the reason, and it waits for the PM until the go. On Home the PM is asked for the go or the no-go, not to sign off accept.
- **Why:** In the cycle a no-go changed nothing on any screen: the step still said it waited for a sign-off, and nobody could read what had to happen first.
- **By:** Proposed.

### The PO's return at acceptance goes to QA
- **Decision:** In the default flow the gate of `accept` has `returns_to: verify`. QA files what the PO found as bugs and the owning teams fix them; verify and the final check are signed again. A project installed before keeps its `flow.yaml`: the admin adds the field there.
- **Why:** Without it the return went back to `accept`, which is the PO's own step, so nobody was asked to fix anything.
- **By:** Proposed.

### A returned step can be signed again, and Go waits for the PO
- **Decision:** A sign-off on main counts as made only until a later gate returns the feature to that step or before it; then the person signs again. The PM's Go is offered once the PO accepted; a no-go can be given at any time. A refused sign-off closes the review dialog, so its reason is visible.
- **Why:** In the cycle QA returned the feature from the final check and could not sign verify again: "main has your sign-off already", under the dialog. Every returned feature would have stopped there. The Go button was active while the feature was still at verify.
- **By:** Proposed.

### A rejected bug says why
- **Decision:** Rejecting a bug asks for a reason. It is kept in the bug's front matter (`reason`), beside the status, by the team that owns the bug or by QA; it is shown on the QA tab and in the tracker's copy, and goes when the bug is taken up again. While verify waits for the leads who fix, a feature returned from the final check names them, not QA.
- **Why:** In the cycle two bugs asked for more than the signed screens and contract say. Both teams found the exact line, and the site had no place for it.
- **By:** Proposed.

### A bug is somebody's next action
- **Decision:** Home, the Now strip and "what is next" in the assistant tell the lead of the team that owns a bug to fix it, and tell QA to retest it once its status is retest. While every criterion has a verdict and only failures with open bugs are left, verify waits for the lead who fixes, not for QA. A bug's steps can be read on the site.
- **Why:** In the cycle QA filed a bug and the web lead's Home said "nothing is waiting for you"; their assistant said verify was not theirs. QA was still asked to act.
- **By:** Proposed.

### Home says less, so the next action is on the first screen
- **Decision:** A server to connect is one line with its button; why and what happens unfold. "What needs attention" shows only what is not zero, and counts every open bug, not only those that block a release. Sign off of verify waits for the criteria on the step's panel too, not only on the QA tab.
- **Why:** In the cycle two servers to connect took most of the first screen and pushed "Your next actions" below it, "All clear" showed beside an open bug, and the panel offered a sign-off that the server would refuse.
- **By:** Proposed.

### QA marks many verdicts and saves them once
- **Decision:** The QA tab has pass, fail and n/a on every row of the criteria table. The marks are kept on the page and one Save records them all, in one merge request. A failed criterion asks for its bug. A click on a criterion shows its whole text.
- **Why:** In the cycle a feature had 25 criteria. The old form saved one at a time and waited for each merge, so a clean pass meant 25 merge requests.
- **By:** Proposed.

### The tracker is none, Jira or TaskMe; TaskMe gets a copy, never a say
- **Decision:** The issue tracker of a project is none, Jira or TaskMe, one per project. TaskMe follows Jira's rules: links on features, reading through its MCP server under each person's own sign-in, `/hub:adopt taskme`, and an optional one-way copy. Files in the repository stay the source of truth: nothing completed or edited in TaskMe changes a step, a task's status or a gate. A copied task is found again by an outside reference (`<slug>/<team>/<task>`, or `<slug>/bugs/<bug>` because a bug can change teams), so copying twice makes no duplicate. One copy command, `/hub:copy <slug>`, serves Jira and TaskMe; Settings turns on copying tasks and bugs apart (`mirror_tasks`, `mirror_bugs`), and now also changes the tracker. It writes only after the person said yes to the list, and never deletes. The hub stores no TaskMe token.
- **Why:** The owner wants to use TaskMe with the hub for teams and personal work. Jira had a setting for the one-way copy but no command, so both get the same one.
- **By:** Owner (TaskMe as a tracker choice); proposed (one tracker per project, the reference's form, one shared copy command and its rules).

### A copied task's title starts with its team
- **Decision:** `Web · T1 ui: task block and form`, with the team's name from `config.yaml`. Bugs keep `BUG-0012 …`: their numbers are unique, and a bug can change teams. The key does not change, so copying again renames the copies already made.
- **Why:** The first copy to the real TaskMe put tasks of three teams with the same number and title in one list, told apart only in their details.
- **By:** Owner.

### A returned step counts as reworked only when the returned file changed
- **Decision:** After a return, the hub compares the file with the hash kept in the return. While it is the same, the step stays returned and waits on whoever reworks it, even if an assistant recorded the stage as finished. An answer that nothing had to change (`hub_reply`) works as before.
- **Why:** On low-stock-alerts, Daria's screens were finished in her clone but never saved. The recorded event made the site ask Olena to sign off the draft she had sent back, and told Daria nothing was waiting for her.
- **By:** Proposed, found while running the cycle.

### The screens sign-off review shows every state
- **Decision:** The review dialog shows the snapshot of every state, as Documents does. It showed the first four of each screen and did not say so.
- **Why:** The sign-off covers all the snapshots. On low-stock-alerts the PO would have approved 44 states after seeing 20, without the later ones, such as the empty and error states.
- **By:** Proposed, found while running the cycle.

### A key the host refuses is told apart from being offline
- **Decision:** When the host answers that the key is missing, expired or not allowed, the save says so, keeps the edit, and links to where the person puts a new key. "Queued: offline" is only for a host that cannot be reached.
- **Why:** The site said "queued: offline, nothing else is needed from you" to a person whose key was wrong, so the edit would have waited forever.
- **By:** Proposed, found while running the cycle.

### A step every team does names the teams that finished
- **Decision:** At `tasks`, `implement`, `review` and `ship` the step waits only on the teams that have not finished, and says which have. A lead whose team finished has nothing to do there, even while the step runs. A result that is already on the host is not asked to be pushed, and tasks a colleague finished count for the lead before the lead pulls.
- **Why:** The web lead had finished and was still told "Your move, run it again".
- **By:** Proposed, found while running the cycle.

### A step that comes back is announced, wherever the feature is
- **Decision:** A sign-off made stale by a change, or a step returned while a later step is current, shows on Home and in the header of the feature for the person who must act. The sign-off review of a changed design shows each changed picture before and after.
- **Why:** Daria changed one state while the teams were building. The PO's Home said "All clear", and the review showed 44 pictures with no hint of which one was new.
- **By:** Proposed, found while running the cycle.

### A red pipeline blocks only from the step that needs it
- **Decision:** A failed pipeline on the feature branch blocks from `autotests` on. While the teams still build, it is shown with the tasks and does not move the current step.
- **Why:** One red run in the middle of the work put the feature at step 17, blocked.
- **By:** Proposed, found while running the cycle.

### Open questions are in the header, and long lists fold
- **Decision:** A person who owns open questions sees them as their move in the header of the feature. The step panel shows the questions of that step first and folds the rest, so the sign-off button is near the top. An owner written as "Web lead (petro.v)" is that person.
- **Why:** Eight questions waited for the web lead and the page said "Nothing for you to do here now". The sign-off button was 2,200 pixels down.
- **By:** Proposed, found while running the cycle.

### QA's plan reads every team's design, and the shared files come first
- **Decision:** At `plan-tests` the hub names the repositories with screens, so the plan covers them. Before a stage in a team repository it tells the lead to merge the waiting shared-files request, and how: main's copy wins. Fan-out leaves a note alone when only its source line changed.
- **Why:** The first plan had no check of the screens, because the test plan read only the contract team's design. The shared files conflicted on every update.
- **By:** Proposed, found while running the cycle.

### A review that asked for changes says so
- **Decision:** When a team's latest review has the verdict CHANGES REQUESTED, the review step shows "Changes asked" with the teams, waits on their leads, and hands them the engine's implement stage first and then the review again. The step's file links to each team's latest review.
- **Why:** Both reviews of low-stock-alerts asked for changes. The hub showed "Running" and told both leads to run the review again.
- **By:** Proposed, found while running the cycle.

### An answer given after the split needs a task
- **Decision:** Settling a team's open question after its tasks are split says that the tasks do not know the answer. At `implement` the hub asks the assistant to compare the settled rows of `sad.md` with the tasks before the first task.
- **Why:** The web lead settled the host page, the styling and the navigation after the split. No task built them, and only the review found that no screen could be opened.
- **By:** Proposed, found while running the cycle.

### A changed design asks QA to recheck the test plan
- **Decision:** `test-plan.md` counts as built on `screens.md` too, as a whole file, like the teams' tasks. An open-questions table of its own in a team's `sad.md` is read and settled like the risks table.
- **Why:** The loading picture changed after the plan was signed, and the plan still expected the old one: only the leads were asked to recheck. Six questions that stop shipping sat in a second table, and nobody was told.
- **By:** Proposed, found while running the cycle.

### A changed document shows its changed lines before it is signed again
- **Decision:** The sign-off review lists each changed place of a document as it was and as it is now, since the sign-off it replaces, up to 40 places. A finished step that needs a recheck can be run again with `/hub:run`; before, the hub answered "done".
- **Why:** QA changed three rows of a 140-line plan, and the review only said "changed since its last sign-off".
- **By:** Proposed, found while running the cycle.

### A red pipeline is the team lead's to fix, and is shown before a sign-off
- **Decision:** Once the code is built, a failed latest CI run of a team is on its lead's Home, on the feature's Now strip with a link to the log, and in the sign-off review of Engineering's steps. It does not block those sign-offs. A gate that only reads CI is not the current step while a step before it is open.
- **Why:** Backend's pipeline was red while both leads signed review and ship: the tests passed on a laptop with Node 24 and ended early on CI's Node 22. The lead's Home said "Nothing is waiting for you", and the feature jumped to step 17.
- **By:** Proposed, found while running the cycle.

## 2026-10-26: Revision 97, a person is asked to connect a server where they work

### Connect your tools on Home, on the steps that use the server, and on Your guide
- **Decision:** When the admin turns an MCP server on for a role, each person of that role whose assistant does not have it working sees a Connect card at the top of Home, on the panel of each of their steps that uses it, and on Your guide: what it is for, at which of their steps, and one button that adds it through the site and opens the console with `/hub:connect <server>` for the sign-in and the check. The site reads the person's tools again when that session ends or waits, and when the project's servers change.
- **Why:** After Nazar turned Figma on, Daria's site said nothing about it: only Your guide listed it among her tools, with a fix button and a command to copy. The owner asked for a clear place and an intuitive flow for designers.
- **By:** Owner; proposed (the places, adding before the console so the session has the server).

## 2026-10-25: Revision 96, Claude design, the files to build from, and a map of the screens

### Claude design is attached like Figma and Pencil; design/ carries what developers build from; the screens have a map
- **Decision:** A design system may name Claude design (`tool: claude`). The designer's assistant attaches the design's HTML and assets, an image of every state, and the shared link; `hub_record` records the tool in `screens.md` (SDD writes code mode for it) and asks for every state's image. With any tool, `design/` holds the files developers build the UI from beside the snapshots, in the stamp and the fan-out; the site opens HTML and SVG in a sandbox of their own origin. A map of the screens, from the Entry and Exit columns of `ux-flows.md`'s screen inventory, shows how they lead to one another, on Documents and in the screens review.
- **Why:** The owner asked for Claude design as a design option with the same flow as Figma and Pencil, for the link and the artifacts developers build from (images, HTML or other formats), for screen photos at review, and for a diagram of how the screens depend on one another.
- **By:** Owner; proposed (the stamp covering every file of design/, the sandbox, the map's source).

## 2026-10-23: Revision 95, the approved design is a snapshot in git with a pinned version

### Snapshots of the frames in product-specs, stamped into screens.md; the live file is the workspace
- **Decision:** At screens drawn in Figma or Pencil, the frame of every state `screens.md` names is exported to `docs/features/<slug>/design/` (and the `.pen` file kept there), and for Figma a named version is saved and linked as `design_version`. `hub_record` stamps `screens.md` with one hash over those files (`design_hash`) and saves them together, refusing while a state has no snapshot. The screens sign-off therefore covers the images; `hub-guard` refuses, in any mode, snapshots and a stamp that do not match. A design change goes through screens again, which stales the PO's sign-off and marks each team's tasks. Fan-out copies the snapshots to the team repositories; `hub_next` at tasks to fix points to them and the pinned version, over the live file; the site shows them on Documents and in the screens review. An edit of the live file outside the step is not detected (no Figma credential is kept): it changes nothing anyone builds.
- **Why:** The owner asked that client developers have the actual design at implement, with access to every document and the design, and that a Figma change cannot leave screens.md describing an older design. A sign-off recorded only screens.md's hash, so a frame changed later in Figma went unnoticed, and the teams built whatever the file showed that day.
- **By:** Owner ("Agree with all": the snapshot in git with a pinned version, rule-only for edits outside the step, fan-out of the snapshots); proposed (the names, the stamp, hub-guard's check). Not chosen: a Figma token per person to warn about later edits.

## 2026-10-21: Revision 94, the contract merge request from the hub, and what the api stage leaves open

### The contract step waits on its merge request, which the hub opens
- **Decision:** While the contract is written but its merge request to product-specs is not merged, api is running, waiting on the contract team's lead, with the reason (push first when the contract is only in a clone). Before, the missing merge request read as a missing record of the dev role, and the site asked every developer of every team to sign. The lead opens the merge request from the site or with `hub_contract`; the hub copies `sad.md`, `data-model.md` and `contracts/**` from `feat/<slug>` on the team's remote, never from the working copy, and refuses while the clone has unpushed commits.
- **Why:** On low-stock-alerts, after the api stage the site said "waiting for the sign-off of each of Taras M., Petro V. and Oleh B.", offered Sign off to Taras, and nothing opened the merge request that completes the step: the hint only said to open it by hand.
- **By:** Owner ("Fix all"); proposed (from the remote's branch only, the reason text).

### The api stage's open questions reach the Questions tab
- **Decision:** `hub-report` reads the checklist "Open questions saved by this stage" of `contracts/api-sync-report.md` beside `sad.md`'s risks table. A due "before the contract is signed off" is before the next step that runs. Settle… ticks such a question in its file.
- **Why:** The api stage saved OQ-API-1 to OQ-API-3, one due before the contract's sign-off, and the site showed none of them.
- **By:** Owner ("Fix all"); proposed (the mapping of the sign-off due).

## 2026-10-20: Revision 93, open questions are named before a step starts and before a sign-off

### A warning where a step starts, and a list in the sign-off review; nothing blocks
- **Decision:** The open questions that were to be settled before a step (due before it, or before an earlier step and still open) are named before it starts: on the step's panel and the task page beside its command ("settle them first, or go on knowingly", with a link to the Questions tab), and in `hub_next`, which lists them before the engine command and tells the assistant to run it only if the person chooses to go on. The sign-off review lists the questions due before the step the sign-off lets start. Neither blocks the step or the sign-off.
- **Why:** On low-stock-alerts, tech-design and data-model were signed with questions due before them still open, and api was about to start on five more; nothing on the site or in the assistant said so. A hard block was not chosen: a decision may wait for someone outside the team on purpose, and the person who starts the step is the one to judge.
- **By:** Owner ("Зроби"); proposed (where it shows, warn rather than block).

## 2026-10-20: Revision 92, a team's developer settles an open item of its design on the site

### Settle… rewrites one row of the team's sad.md and pushes feat/<slug> in the person's name
- **Decision:** On the Questions tab, a developer of the team whose `sad.md` names an open item may settle it: an outcome, and either keep the row marked settled (Severity `Settled`, Mitigation `Settled on <date> by <user>: <outcome>`) or remove it. The hub makes that one change in its own worktree of the person's clone, on the remote's newest `feat/<slug>`, commits in their name and pushes without force, redoing the edit once on a branch that moved. No merge request: the team's stage results reach `feat/<slug>` the same way, and its merge to `main` comes at ship. ADRs are not touched. Nobody else may settle; an item whose owner is not in `roles.yaml` says nobody is told about it.
- **Why:** Taras had five items due before api and no way to settle them from the site, which only linked to the file on GitLab. A full editor for the team's design documents was not chosen: the tech-design gate does not hash them, so an edit after the sign-off would reach nobody, and the checks built for product-specs do not cover them.
- **By:** Owner (settle from the site, a direct push to the feature's branch); proposed (one row only, keep or remove, who may).

## 2026-10-20: Revision 91, open questions move to a tab of the feature

### A Questions tab beside Flow and Documents, counted on its label
- **Decision:** A feature's open questions are its Questions tab (`/features/<slug>/questions`), after Documents, instead of a card between the Now strip and the tabs. The tab's label counts the open questions and turns red once one is overdue. The step's panel still shows the questions due before it, and the Home action "open questions are yours" opens the tab.
- **Why:** The owner found that a feature with many questions pushed the tabs far down the page, so every tab opened below a long list.
- **By:** Owner.

## 2026-10-19: Revision 90, light edits of documents on the site, checked before they are saved

### Whoever keeps a document edits its words on Documents; the hub reads the edit and says what it would do
- **Decision:** Documents offers Edit on a Markdown document to whoever `roles.yaml` lets write it (the whole file, or only the section a rule names, such as QA's `## Test plan` in `spec.md`), with an editor's tools, a preview and the changes line by line. As the person types, the local server checks the edit with no LLM: what `hub-guard` would refuse, stories, criteria and screens added, removed or defined twice (refused: that goes through the step in the assistant), front matter, sections the engine reads as evidence, open questions, ids nothing defines, the running step and a newer text on main. It also says what the save does: the sign-offs it makes stale and the documents it marks "needs validation". A reworded story or criterion needs the PO's word that only the wording changed; with it, the same merge request signs again the gates the person owns and confirms the marked documents that are theirs (for the spec, the PO's Only the wording changed, unless earlier changes still wait). A gate of another role is never re-signed for it. The save is built on main of the remote, merged three-way into a newer text or refused on the same lines, and checked again.
- **Why:** The owner asked for editing on the site where the role allows it, with an analysis after the edit so the documents do not drift apart. The specification already had "light edits" on Documents and the PO's rewording of a criterion, and the wording of a story still needed a merge request by hand. Extending it to every owner of a document keeps one rule (roles.yaml) and one meaning of a sign-off (the text it approved).
- **By:** Owner (editing documents with an analysis); proposed (the scope, the checks, what is refused, re-signing only one's own gates).

### A confirmation against the file as it is now covers its earlier changes
- **Decision:** In the rechecks, a `confirm` entry whose hash matches the file as it is now covers every change of that file until then, whatever its date. A criterion named again under the spec's test plan no longer extends the criterion's text.
- **Why:** An edit and its confirmation merge in one merge request, so the entry is dated before the change lands and a time comparison alone would mark the documents anyway. And a test plan line `- AC-01: one unit test` made a change of the plan look like a change of AC-01.
- **By:** Proposed.

## 2026-10-19: Revision 89, open questions on the site; the PO answers the spec's there

### The spec's and the designs' open questions, tied to their step, answered or linked
- **Decision:** The hub reads spec.md's "Open questions" checklist and the open items of each team's sad.md risks table (published by hub-report as `open_items`), ties each to the step its due names, and marks it overdue once that step started. The feature's page, the step's panel and the owner's Home show them. The PO answers a spec question in a form: `- [x] … — answer: …` in spec.md through a merge request that also signs clarify again with the new spec when clarify was signed, so the answer does not make that sign-off stale. sad.md items are read only, linked to the host.
- **Why:** The owner asked how to close the questions SDD left open before api, and where Taras sees them: nowhere on the site, short of reading spec.md and the backend's sad.md by hand.
- **By:** Owner ("Так"); proposed (the re-sign of clarify, read-only sad items).

## 2026-10-19: Revision 88, your unpushed work shows to you, and nobody signs it before the push

### The clone wins over the published snapshot while it is ahead; a local-only result cannot be signed
- **Decision:** When the person's clone of a team repository is on `feat/<slug>` with commits no remote has, their site builds that team's state from the clone, keeping the merge request, the pipeline and the waits from the published snapshot. A finished stage with no published evidence at all shows as not published. Signing off a step whose evidence is only in a clone is refused with the reason, on the site (Sign off disabled) and in the save.
- **Why:** Taras ran data-model in his clone; the earlier published snapshot won, so even his own site said "Ready to start", with no Push action, and the others saw "Ready". The gate is his own (contract lead), and the site would have let him sign before pushing, approving what nobody else could read.
- **By:** Proposed (from the owner's report).

## 2026-10-19: Revision 87, a review dialog before a sign-off

### Sign off shows what it approves before it saves
- **Decision:** On the site, Sign off opens a review dialog: the gate's rule, who did the step and when, the note of a rework or an answer to a return, the step's documents with links (Documents tab for product-specs, the git host for a team repository, with a compare of `feat/<slug>` against `main`), and what happens next. Its own Sign off saves; Cancel and Escape do not. Return keeps its form with the reason.
- **Why:** The owner found it unclear, from the context around the button, what a sign-off approves and which documents and changes to read first.
- **By:** Owner; proposed (the contents of the dialog).

## 2026-10-19: Revision 86, the reworker answers a return when nothing had to change

### decision: reply in signoffs.yaml, from the site or hub_reply
- **Decision:** Whoever reworks a returned step may answer that nothing had to change, with why. It is an entry of `signoffs.yaml` with `decision: reply` and a reason, saved through a merge request; `hub-guard` lets only the step's role write it, and the save only the person the step came back to. After it, the gate waits for its signers again, with "Answered the return (…): …". The site offers "No change needed…" on the step's panel and the task page; the assistant has `hub_reply`. `hub_record` on a returned step says who returned it, whose the gate is, and to answer with `hub_reply` rather than sign.
- **Why:** Oleh told his assistant nothing had to change after Petro's return: the stage recorded a finish with nothing new to publish, so the step stayed returned and Petro saw nothing; the assistant then suggested `/hub:signoff`, which is Petro's.
- **By:** Proposed (from the owner's report).

## 2026-10-19: Revision 85, after a return the signers stay the signers, and a published rework asks again

### Each open gate knows its signers; a rework published after the return reopens the sign-off
- **Decision:** The state of every open gated step carries its signers, apart from whom it waits on. Sign off and Return show to the signers only. A returned step goes back to waiting for the sign-off once its stage finished again after the return and the result is published; until then it stays returned, waiting on whoever reworks it.
- **Why:** Petro returned tech-design; Oleh, who reworks it, was offered Sign off and Return, because after a return the hub lists the reworker as whom the step waits on and the site read that as the signers. And nothing told Petro when the rework was ready: the step stayed returned until a new sign-off.
- **By:** Proposed (from the owner's report).

## 2026-10-18: Revision 84, a step's files in a team repository link to the host

### The reviewer reads sad.md and adr/ on GitLab or GitHub from the step's panel
- **Decision:** On the panel of a stage of a team repository, each of the step's files that the team published links to its page on the git host: the file, or the folder for `adr/*`, on `feat/<slug>` until the team's merge request merged, `main` after. The host's URL shape is in one helper (`hostFileUrl`). Files only in someone's clone get no link.
- **Why:** Petro signs tech-design of low-stock-alerts as the other team's lead, but its files live in the backend repository, and the Documents tab shows only product-specs: he had nothing to read on the site.
- **By:** Owner ("Зроби"); proposed (links to the host, not a copy).

## 2026-10-18: Revision 83, the person pushes the feature's branch with one click or one yes

### A Push button on Home and hub_push in the assistant, never by itself
- **Decision:** The "Not shared yet" action opens a card with a Push feat/<slug> button: the local server pushes that branch of the person's clone of their team's repository, with their git access, no force. After a stage, the assistant asks whether to push and calls the new `hub_push` tool on a clear yes. The hub never pushes a team repository on its own. The hint no longer says to open a merge request: that comes at ship.
- **Why:** The owner asked why the site does not push automatically. The clone is the person's working copy and a push shares work and starts CI, so it stays their choice, but it should take one click, not a terminal.
- **By:** Owner ("Зроби"); proposed (button and confirmed tool, not automatic).

## 2026-10-18: Revision 82, a stage finished in a clone says it is not published

### The hub tells the person to push, and the others see "finished, not published yet"
- **Decision:** After a stage of a team repository, `hub_record` checks the person's clone of that repository and, when it has commits no remote has, says to push `feat/<slug>` and open its merge request. The person's Home has a "Not shared yet" action while the current step is done or waits for a sign-off only by their clone. Elsewhere, a step whose last event is finished but whose evidence is not published shows as running with the reason "Finished on <date>, not published yet", by the person who finished it, and Home says "finished it". A lead who gave the step away gets no command for it.
- **Why:** On the cycle, Oleh finished tech-design in his clone and did not push: his site showed it waiting for the sign-off, Taras's showed it running with "Run tech-design in your assistant", and Petro could not review anything. Nothing told Oleh to push.
- **By:** Proposed (from the owner's report).

## 2026-10-18: Revision 81, the lead gives out a whole step of Engineering

### "Runs it" on the step's panel; the gate stays with the leads
- **Decision:** On the panel of a step of Engineering other than implement, the lead of each team that runs it picks a developer of the team, or keeps it. The choice is an entry of `assignments.yaml` with `step` instead of `task`; `hub-guard` lets only that lead write it. The step then waits on that developer (Home, `hub_status`); the gate is unchanged. The developer given tech-design, data-model or api of the contract team may write that step's file in product-specs, read from `assignments.yaml` on main by the access rules and by `hub_record`.
- **Why:** The owner asked whether only Taras can do tech-design. Any developer of the contract team could already run it with `/hub:next`, but the site showed it as the lead's alone, the developer saw no action, and the step's file in product-specs was the lead's only.
- **By:** Owner ("Роби"); proposed (implement stays task by task, the file right follows the step).

## 2026-10-18: Revision 80, the lead gives out tasks on the site

### The Tasks screen picks the owner; assignments.yaml keeps it, over the tracker
- **Decision:** On the Tasks screen the lead of a team picks a developer of the team for each of its tasks, or keeps it. The choice is an entry of a new append-only `docs/features/<slug>/hub/assignments.yaml` on main (owner null: the lead's), saved through a merge request; `hub-guard` lets only that lead write it, with a developer of that team as the owner. The hub takes the site's choice over the tracker's `Owner` column and shows the tracker's value beside it when they differ. An accepted task keeps its owner.
- **Why:** The owner asked how Taras gives a task to Oleh in the interface. The tracker lives in the team repository, which the site does not save to, so revision 79 left it to an edit in the lead's clone and a pipeline before anyone saw it.
- **By:** Owner ("Роби"); proposed (assignments.yaml in product-specs, the site over the tracker).

## 2026-10-18: Revision 79, a lead gives tasks to a developer and checks each one

### The tracker's Owner column names the developer; the lead accepts or returns each task
- **Decision:** The hub reads SDD's `Owner` column of `tasks/tracker.md` as the developer a lead gave a task to (a `roles.yaml` username; `<TBD lead>` is none). The developer sees their tasks on Home, and `/hub:next` at implement gives them those only. A delegated task that is done waits for the lead's check: accept, or return with the reason; the developer asks for the check again after a fix. The answers are entries of a new append-only `docs/features/<slug>/hub/task-checks.yaml` on main, saved from the Tasks screen; `hub-guard` lets only the lead of that team accept or return, and only a developer of that team ask again. Implement is done only when every delegated task is accepted. The hub does not use SDD's `review` status for this, because `implement` sets `done` itself.
- **Why:** The owner asked whether a team lead can give a task to a colleague and then validate it. Any developer of the team could already run its stages, but nothing named who does which task, the developer saw no action, and the lead checked only the whole merge request at review.
- **By:** Owner (all three: assign, show, check each task); proposed (the Owner column, task-checks.yaml, done only when accepted).

## 2026-10-17: Revision 78, after a stage the hub says whose sign-off comes next

### hub_record names the gate's signer, and the assistant stops there
- **Decision:** After saving a stage, `hub_record` says who signs its gate: the person themselves, with the command, or another role's people, "not yours". It adds that the engine's own suggestion of a next stage does not apply. `/hub:next`, `/hub:run` and `/hub:new` stop after showing that answer. On the site, a step that waits for someone else's sign-off shows its runner "Your part: done" with no sign-off command, on the step panel and the task page, and a task page left open after its step moved on says it is done.
- **Why:** On the cycle, Daria finished ux-flows; SDD's handoff said "/clear, then /hub:next", her assistant first said no sign-off was needed and then corrected itself, and the site offered her `/hub:signoff ux-flows`, which is the PO's.
- **By:** Proposed (from the owner's report).

## 2026-10-17: Revision 77, epic names the teams before its sign-off; --plugin-dir counts as installed

### The epic sign-off waits for the teams and their leads
- **Decision:** A pass of epic is refused, by the same save the site and `hub_signoff` use, until `feature.yaml` on `main` names at least one team with its lead. The task page lists "Name the teams and their leads" first, with a button to the feature's details, and Sign off says why it waits. A step whose assistant command is the sign-off itself (epic, accept) no longer lists the same action twice. The CI guard does not check it yet: a sign-off written by hand still passes.
- **Why:** The owner's task page for epic offered "Record epic in your assistant" (`/hub:signoff epic`) and then Sign off, the same action twice, and Sign off was active with no team named, which would have sent the feature on with no team to hand tasks and shared files to.
- **By:** Proposed (from the owner's report).

### A plugin loaded with --plugin-dir counts as installed
- **Decision:** The readiness checks count a plugin folder passed to `hub serve --plugin-dir` (by the name in its `.claude-plugin/plugin.json`) as installed, for the hub's plugin and for the engine.
- **Why:** On the cycle, Claude Code's own registry has no hub plugin by design; the console loads it with `--plugin-dir`, but Run in Claude Code was disabled as "does not have the hub's commands".
- **By:** Proposed.

## 2026-10-17: Revision 76, the site pulls what others merged

### The server pulls main and hub-state when a page opens and every two minutes
- **Decision:** The local server fetches `main` and `hub-state` and catches the checkout up (as in revision 75) when a page opens or is reloaded, and every two minutes. `hub serve --sync-every <minutes>` changes the interval; 0 leaves only the page. The fetch runs without blocking the server, and requests within ten seconds share one fetch. It works while the site is read only. The interval is a flag, not a setting in `config.yaml`: the file is read strictly, so a new key would stop every older hub from loading the project.
- **Why:** The admin gave Olena the PM role; it merged, but her site showed it only after she ran `hub sync`. The specification already named "automatic sync every few minutes" as the answer to state being as fresh as the last pull.
- **By:** Owner ("Do it", with a pull on every page reload); proposed (two minutes, the flag).

## 2026-10-17: Revision 75, a merged save shows in the site at once

### The server brings the checkout to main when a save of the person's merges
- **Decision:** When the site sees one of the person's saves merge, the local server fast-forwards the checkout's `main` the way `hub sync` does: files whose content `main` already has go back first, the person's other changes stay, and nothing moves when the checkout is on another branch or the newer `main` changes files they changed. The server still commits only in its own worktree. While a sign-off or a return waits to merge, the Now strip and Home no longer ask for it. A pass that `main` already has for the same content is refused as unchanged.
- **Why:** The owner signed off clarify on the self-managed GitLab: the merge request merged, but the site reads the working tree, which nothing had pulled, so Sign off came back and was pressed three times (three merged sign-offs). The Now strip said "Your move" while the sign-off waited to merge.
- **By:** Proposed (from the owner's report).

## 2026-10-16: Revision 74, one person in several roles

### A person may hold adjacent roles, and does all of them
- **Decision:** A small team gives one person several roles in `roles.yaml` (`roles: [admin, pm]`). What they may change, sign and run is the union of their roles; Working as only sets which role Home and Your guide are about. Their usage records count under the role of the session's step when they hold it, else their first role; before, every record went under the first role. Home's "who is next" shows the person in the role the step waits on. The demo's admin, `nazar.t`, is also the PM.
- **Why:** The owner asked that one person can do adjacent work in a small team. The rules already took a list of roles; spend by role and the role shown beside a name still assumed one.
- **By:** Owner; proposed (spend by the step's role, the demo admin as PM).

## 2026-10-16: Revision 73, the assistant's tools: readiness, the MCP servers of each role, Figma pages, adopting a project under way

### The hub checks the person's assistant before it runs anything
- **Decision:** The local server reads, with the person's own CLI, whether their assistant is installed (and its version), signed in, has the hub's commands, has what the engine needs, and has each MCP server of their roles, signed in or not. Your guide shows it as Your tools; `hub doctor` and a new `hub tools` print it. A fix the hub can run (the hub's plugin, the engine, adding a server) is a button that runs the command the hub computed for that check, never one from the page; what only the person can do (installing the CLI, signing in) is a command to copy. The console's ▸ is disabled with the reason when the assistant or its hub commands are missing, and for a stage when the engine is. The hub offers to install only the person's own assistant, never the other two.
- **Why:** The owner asked whether to offer installing the CLI and whether the SDD plugin loads. Nothing checked SDD: setup installed it for Claude Code only, doctor never looked, and a stage simply failed in the session.
- **By:** Owner ("Імплементуй все"); proposed (the details).

### What an engine needs is in its adapter
- **Decision:** `.hub/engines/<id>.yaml` gains `requires:` per assistant: a check (`plugin:<id>`, `skill:<name>` or `file:<path>`), an `install` command as an argument list, or a `hint`. SDD's: `plugin:sdd@sdd` with its install command for Claude Code, `skill:sdd-specify` with "run install.sh" for Codex and Cursor. An adapter without `requires` keeps the old behaviour (setup installs `sdd@sdd` for Claude Code).
- **Why:** The engine must stay replaceable: the hub's code names no engine.
- **By:** Proposed.

### The MCP servers of each role are in config.yaml, with no credential
- **Decision:** `config.yaml` lists `mcp:` servers, each an address (https, or http for a host without it) or a command, the roles that use it and optionally the steps. Headers, environment and tokens are refused. The hub knows five: Figma, Jira and Confluence (Atlassian), GitLab's own, GitHub's own and Playwright; setup's screen 4 turns on those that fit the answers and Settings changes them. `hub setup` adds the person's to their assistant for the checkout: `claude mcp add --scope local`, `codex mcp add`, and for Cursor, whose CLI has no add command, an entry in `~/.cursor/mcp.json`. Each person signs in from their assistant.
- **Why:** The owner asked to offer each role the MCP servers it needs, a designer Figma's. Keeping only addresses keeps the rule that the hub stores no Jira, Confluence or Figma credential.
- **By:** Owner (per role, Figma for the designer); proposed (the catalog, the scopes).

### Each stage is told its tools and the feature's links
- **Decision:** `hub_next` adds to the engine command the servers of the person's roles for the step, with what to do with each, and the feature's links: its Figma page (or the product's file), each screen's frame from `screens.md` at screens, implement, verify and qa-final, the design system, Jira, Confluence, staging. New template placeholders: `{figma.page}`, `{figma.file}`, `{figma.frames}`, `{jira.epic}`, `{confluence.page}`, `{staging}`. A server the assistant showed does not answer is named with `/hub:connect`.
- **Why:** The owner asked that the designer not type the Figma context into a prompt.
- **By:** Owner; proposed (the steps each link goes to).

### A Figma page per feature, kept by the designer in feature.yaml
- **Decision:** Each feature has a page in the product's Figma file named `<slug> — <title>`, with the sections Flows, Screens and Archive. At the designer's first design step a feature without one is asked for it: the assistant makes it with Figma's write tool where it has one, otherwise the designer does and pastes the link. The link is `links.figma` in `feature.yaml`, saved with `hub_link` or "Set the Figma page" on the site. The designer may change that field and nothing else of the file: `#keys:` rules take nested keys (`#keys:links.figma`).
- **Why:** The owner asked for a page per feature, named after it, so Figma has the same hierarchy as the hub. The node id in the link survives a rename.
- **By:** Owner (a page per feature, named by the feature); proposed (the sections, the field rule).

### /hub:connect and /hub:adopt
- **Decision:** Two commands join the fifteen. `/hub:connect [server]` adds the role's servers on the person's word, says how to sign in, calls one read-only tool of each and records with `hub_connected` whether it answered (on this machine, in the git directory). `/hub:adopt <figma|jira|confluence|repos>`, for a project the hub joins mid-way, has the assistant read the source through its server, read only, renaming and moving nothing, and propose items: link a feature, start one (`/hub:new` takes its title and links), the design system (a first `docs/design-system.md`), or something unmatched. The proposal is `docs/adopt/<source>.yaml` and `.md`, written by the role that reads the source (designer: figma; PO or PM: jira, confluence; a lead: repos). The site's page Import existing work takes each item by the role it belongs to; an item is done when main has what it proposes. A feature found under way still starts at specify: its step comes from its files.
- **Why:** The owner asked that the assistant survey what exists (the design system, the page structure in Figma) when the hub starts mid-project, and build the hub's hierarchy to match. Mapping what exists, instead of moving it, keeps people's files where they know them.
- **By:** Owner ("Імплементуй все" on the plan with both commands); proposed (the items, the paths).

### The console: the conversation by its id, a team's stage in its clone, Ctrl+C
- **Decision:** The hooks send the assistant's id of the conversation; Continue resumes that one (`--resume <id>`, `codex resume <id>`) in the folder the session ran in. A step that runs in a team repository has a ▸ beside the engine's command that starts the assistant in the person's clone of that repository, only while the hub hands the stage to them, and records its start. An ended session opens its feature. Ctrl+C on `hub serve` with a session open warns first. Cursor CLI is found as `cursor-agent` or `agent`.
- **Why:** With two tabs, `--continue` picked whichever conversation was last; steps 5 to 14 run in team repositories, where the console could not start.
- **By:** Proposed, in the plan the owner approved.

## 2026-10-16: The console knows when the assistant waits, continues an ended session, and runs a task's step

- **Decision:** A console session's assistant gets the server's address and a secret of its own (`HUB_CONSOLE_URL`, `HUB_CONSOLE_TOKEN`); the hub's hooks send "working" on a prompt and "waiting" on stop and on Claude Code's Notification, and from then on the output's quiet no longer counts. The signal route takes the session's secret instead of the browser's cookie. An ended session offers Continue the conversation: `claude --continue`, `codex resume --last`, `cursor-agent --continue`, in a new tab. A task's first step has a Run in … button, and its command no second ▸. `hub serve --plugin-dir` loads plugin folders for Claude Code in the console.
- **Why:** The three proposals that followed the console: quiet output was a guess, an ended conversation could not be picked up, and the task page asked to copy what it could run.
- **By:** Owner.

## 2026-10-16: The console runs the person's assistant from the site

- **Decision:** A ▸ before each of the hub's commands starts the person's own assistant with that command, interactively, in the product-specs checkout: in a pseudo-terminal from Python's standard `pty` module on macOS and Linux, shown with xterm.js (loaded only when a console opens) in a window over any page, with a tab per session, minimize to an icon in the top bar, full size and close; in the system's terminal on Windows and where there is no `python3`. Sessions live while the local server does. A quiet session waits for the person; it and an ended one light the icon, with a browser notification while the site is in the background. Only the hub's own commands for an assistant the project turned on start it. `CLAUDE.md`'s "LLM from the site" now includes the console; headless stays the admin's switch.
- **Why:** Copying a command into a terminal was the one step between the site and the work. `node-pty`, the usual way, is a native module per operating system, against the one-file hub; Windows has no built-in pseudo-terminal a script can use, so it opens its own terminal.
- **By:** Owner (embedded, Windows in its terminal, for everyone, tabs, sessions live with the server); proposed (the details).

## 2026-10-16: The task page says what to do, in order

- **Decision:** An action opened from Home shows, under its title, the ways to the step and the feature first; then the feature in one line (its current step only when the task is about another); then, for a step, **What to do**: 1. run it in the assistant (the command, what the stage does, the files it writes, the prompt folded), 2. approve it or send it back. The sign-off box everywhere says what each answer does, in the flow's words: Sign off approves the gate's condition and lets the next step start; Return sends it back to the step it returns to, with the reason. The step's full panel stays on the Flow screen.
- **Why:** The page repeated the step, its status, who it waits for and the command twice, did not say what Sign off and Return mean, and put Open the step at the bottom.
- **By:** Owner.

## 2026-10-16: The notifications switch is a bell in the top bar

- **Decision:** Notify me moved from the Your next actions heading on Home to the top bar of every page, as a bell: struck through when off, filled in the accent when on, dimmed when the browser blocks notifications. A click on the blocked bell says why; its label and tooltip say what each state means. The side menu has no Project label.
- **Why:** The notifications come from any page while the tab is in the background, not only Home, and the button's words did not say what it did or whether it was on.
- **By:** Owner.

## 2026-10-16: Documents built on an older spec are rechecked

### Each team's tasks dated by its tasks.json, and the spec's changes shown before and after
- **Decision:** hub-report puts `tasks_changed_at` in the team snapshot: when `tasks.json` last changed on the reported branch, from the team repository's history (the job fetches 200 commits). A team's tasks count from the later of that and its people's last tasks event. A recheck caused by the spec carries each changed story's or criterion's text before and after: the recheck card and the PO's validation card show them, `hub_status` lists them, and `/hub:validate` says for each whether its meaning changed or only its words, before its report.
- **Why:** The two open items of the first version: a team that wrote its tasks without the plugin was dated by another team's event, and the PO had to judge "only the wording" without seeing what changed. The assistant reads the change; a person still confirms.
- **By:** Owner ("Зроби ці зміни"); proposed (the details).

### The rechecks have a guide, with diagrams the site carries as pictures
- **Decision:** `docs/guides/changes.md`, for everyone, says what depends on what, how the hub finds a change, where it shows, the answers and each variant, with mermaid diagrams. GitHub and GitLab draw the blocks; for the site, `npm run diagrams` draws each one ahead of time as plain SVG (no HTML, no script) in `docs/guides/diagrams/`, named by a hash of its text, and the guide page shows the picture. A test fails while a block has no picture of its current text. mermaid is a development dependency only (11.17.2).
- **Why:** The logic was in no guide. The hub is one file that works offline and does not carry mermaid, which is larger than the whole site.
- **By:** Owner (the guide and the diagrams); proposed (drawing them ahead of time).

### The answers to a recheck, from the site and the assistant
- **Decision:** `hub_confirm` records No change needed from the assistant, and `/hub:validate` offers it for each document its report found consistent; `hub_status` lists the steps to recheck and says which are the person's. The PO's Only the wording changed (Documents, or `hub_confirm` with clarify) is a `confirm` entry for clarify with `spec.md`: the spec's changes up to then count for no document. Each team's tasks count from the last tasks event of one of its people (the event line's git author), not one time for every team.
- **Why:** These were the open items of the first version: the assistant could not answer a recheck, a reworded criterion could only be confirmed document by document, and a team that wrote its tasks later than another was told about a change it already had.
- **By:** Owner ("Дороби пропозиції"); proposed (the details).

### What changed under a step is found from git, and its owner is told
- **Decision:** The hub marks a done step "↻ recheck" when something its document is built on changed after the document landed on `main`: the spec's stories and criteria by id, the flows, the data model, the screens or the contract (specification revision 72, "After a product owner changes the spec"). Home counts them under What needs attention, the owner gets a next action and "Your move" on the feature, the step's panel says what changed and by whom, the map shows ↻, and Documents shows needs validation. The owner runs the step again or chooses No change needed (`decision: confirm` in `signoffs.yaml`, which the guard takes from the step's owner only). The validation card is for the PO, the admin and the leads, and stands out only when there is something to check.
- **Why:** A spec change after the flows, screens, contract and tasks were made reached nobody: the site had only "changed since sign-off" for the signed file itself, and the specification's "wording only or meaning" mark on save had no place, because the spec changes through the assistant. The history of main is already there and cannot be typed wrong.
- **By:** Owner (the marks, where they show, the validation card); proposed (finding it from git, the rules per document).

## 2026-10-16: The flow map uses colour for one thing at a time

### The watch period in a few words, with the rest a tap away
- **Decision:** A feature in its watch period reads "Live for everyone · Ops watches until <day> · <n> days left". An "i" beside it opens what the watch period is, what Ops does in it, that the feature becomes Released by itself on that day, and where its length is set. Home shows "Live for everyone", Watching and the days left, with the same "i". Detection gives the watch's start, end, length and days left (`watch`), counted from the time detection runs at.
- **Why:** "Rolled out to everyone. Ops watches it until …; then it counts as released." did not say that nobody needs to act, nor how long is left.
- **By:** Owner.

### The page stays where the person is
- **Decision:** Only a new page opens at its top. A feature's tabs, a step on the map, a document, a filter or a view of the same page keep the scroll. A feature's tab area is at least a screen tall, and a document stays on the page, dimmed, while the next one loads.
- **Why:** Every click in the site scrolled to the top, so selecting a step or a tab made the page jump; a shorter tab or a document briefly replaced by "Loading…" pulled the page up too.
- **By:** Owner.

### Status, Roles or Path, with the step in progress marked
- **Decision:** The feature's flow map has three looks, switched above it and kept in the viewer's browser:
  - **Status** (the default): grey lanes; done steps grey with a check, the step in progress in the one strong colour, amber for a sign-off wait, red for blocked, returned or missed, a dashed outline for steps not started.
  - **Roles**: each lane and the border of each step in its role's colour, and an icon in each step for its status. The PM's colour moved from blue-violet (`#6247CF`, dark `#AC9BFF`) to purple (`#8A3FD1`, dark `#C792FF`), which a thin border no longer confuses with Engineering's blue.
  - **Path**: a thick line through the steps walked so far (through steps the route skipped), a dashed one ahead.

  The switch is labelled "Highlight". The legend explains only the statuses and lines; a lane's role is explained in a popup on its header (PO, PM…): the role's full name, what it does and its steps.

  In every look a "now" badge points at the current step, and the step pulses unless the viewer asked for reduced motion. In Path the badge names the person.
- **Why:** The map coloured each step by its role and by its status at once, so the nine-entry legend did not help and the current step was hard to find. The badge sits beside the step, not above it, because the arrow from the step before ends at its top.
- **By:** Owner (all three, Status first); proposed (the details).

## 2026-10-15: A cleaner site, from the real cycle's data

### The site says what a thing means, not how it is stored
- **Decision:**
  - QA's criteria show each criterion's Given/When/Then and its kind, not only its id.
  - Earlier test runs fold under the newest run per team and source.
  - A feature in its watch period shows "Watching until <date>" on Home and on the feature (`watchUntil` from `release.yaml`).
  - The step panel gives the assistant command only to the step's role or the gate's role; the others see who runs it.
  - An all-clear attention card is one line.
  - Role rules on Team and Your guide are written in words, with the `roles.yaml` form on hover.
  - Front-matter lists show as plain lists, and durations under an hour show in minutes.
  - The release step's panel says "Watching" with the day the watch ends, not "Running".
  - Lead time shows one bar per step, so the slow steps stand out.
  - When the browser blocks notifications, Notify me stays in place, disabled, with a short reason beside it.
- **Why:** On the real cycle the site showed bare ids (`AC-03`), seventeen test runs, a released feature as "running" at step 20, commands to people who cannot run them, and globs like `docs/features/*/hub/**`.
- **By:** Proposed; the owner asked for a clearer UI.

## 2026-10-14: The full feature cycle on the local GitLab

A feature run from `/hub:new` towards release with every role as its own person and the real SDD 2.3.0 in Claude Code (`e2e/cycle/`). What it found, and what changed.

### A stage's result reaches main through the hub
- **Decision:** `hub_record` saves the files an engine stage left in product-specs, committed by the stage or not, as one merge request in the person's name, with only the files their role may change; the others are named and left. The stage's own commits go into the merge request, and `hub sync` moves main on over the files once they merged.
- **Why:** Nothing took a stage's files to main: the `next` skill ran the stage and recorded its end, and the specification's "the assistant commits a stage result" had no code behind it.
- **By:** Proposed; the owner asked for the cycle.

### Every command of the specification is in the plugin
- **Decision:** `new` (with the tool `hub_new`), `run`, `sync` and `doctor` are skills. `new` writes the feature's folder and `feature.yaml` and hands out the first step.
- **Why:** The site and the specification name them; without `new` the PO could not start a feature through the hub.
- **By:** Specification.

### The PM sets the teams and the user interface at epic
- **Decision:** Edit details takes the teams of the feature with their leads, and whether it has a user interface.
- **Why:** The epic step asks the PM for both, and nothing let the PM record them.
- **By:** Specification.

### hub recheck runs the guard job again
- **Decision:** On GitLab, `hub recheck` retries the hub-guard job in each open merge request's latest pipeline instead of starting a pipeline. The guard leaves a token's bot that started or reran the job (GitLab's `project_<id>_bot_…` and `group_<id>_bot_…`, GitHub's `…[bot]`) out of the people who pushed.
- **Why:** A pipeline started with `HUB_RECHECK_TOKEN` fails before any job: its bot cannot read the configuration in `hub-ci`. Every change of `.hub/` left the open merge requests failed and unmerged. The install test of claim 14 passed only because it expected a failure of any kind; it now checks the guard's own refusal.
- **By:** Proposed.

### Which branch of a team speaks for a feature
- **Decision:** A team's report speaks for a feature from `feat/<slug>`; the default branch speaks only for features with no branch of their own; any other branch (the fan-out merge request, for one) speaks for none. Test runs are recorded from the feature's branch only.
- **Also:** Once a feature's branch merged and went, main's report keeps its merge request as merged, so ship keeps its evidence. A report that says nothing says why.
- **Also:** On GitLab the branches are asked with the job's own token (the job's hub-state header is turned off for it); when they cannot be learned, the default branch says nothing.
- **Why:** The fan-out merge request's pipeline reported its own merge request as the feature's, so the feature jumped to ship, and its tests counted for autotests. A snapshot from main also replaced what the feature's branch said.
- **By:** Proposed.

### tech-design also counts the stages' finished event
- **Decision:** The evidence `finished:<step>` holds once the step's last stage event is "finished". The SDD adapter's tech-design asks for `file:_sequences-log.md | finished:tech-design | route:quick`.
- **Why:** SDD's sequences leaves `_sequences-log.md` only when it asked the person something; at the easy depth it leaves none, and tech-design waited for ever.
- **By:** Proposed.

### Steps that a green pipeline or a contract team do not decide alone
- **Decision:** A gate that only reads CI (autotests) counts once the engine's stages before it are done; QA's own steps may still be open. A step that runs in the contract team's repository (tech-design, data-model, api) waits for and belongs to that team, not every team of the feature. The feature's user interface comes from every team's design, and "no user interface" is said only once every team declared its surfaces.
- **Why:** In the cycle, the backend's first pipeline (on the design commit) made autotests "running" and the current step jumped to it; data-model waited for the web lead too; and the backend's own `backend-service` made the hub ask for `ui: false` on a feature whose web team builds the interface.
- **By:** Proposed.

### Skipping an optional step through the hub
- **Decision:** `/hub:run <step>` hands out a step when the open steps before it are of the same role, optional on the feature's route and not started; the answer says which it skips. Another role's step, or one the route requires, still holds it back.
- **Also:** A step "running" only because hub_next handed it out, with no evidence, shows as skipped once a later step has evidence, when the route allows the skip.
- **Why:** On the standard route SDD itself proposed skipping data-model, but the hub handed out api only once data-model was done or skipped, and "skipped" was inferred only from a later step's evidence.
- **By:** Specification (the person chooses on standard).

### A client team designs its part before its tasks
- **Decision:** An engine step may list `client_stages` for the teams other than the contract team. The SDD adapter's tasks gives them `design`, then `tasks`; the contract team gets `tasks` alone.
- **Why:** SDD's tasks refuses without `sad.md` and an accepted ADR, and the web team had neither: the specification has client teams write their own short `sad.md` at step 9, but the hub handed out only `/sdd:tasks`.
- **By:** Specification.

### A second install keeps the admin's .hub/, and a branch's deletion is not a push
- **Also:** On GitLab, a waiting install merge request that conflicts with main (main moved on, after `hub upgrade` for one) is rebuilt from main by the next setup run; it could never merge otherwise.
- **Decision:** Setup run again writes only the `.hub/` files that are missing; the admin's (settings, people, the engine adapter) stay as main has them. The guard's list of who pushed to a branch leaves out the branch's deletion.
- **Why:** The install test showed both. A second run rewrote `.hub/` with the defaults, losing what Settings had changed, and put a new adapter rule in the same merge request as the new hub, which the old hub on main could not read. And a branch the guard once refused and deleted (with the hub's token) was refused again for ever: the token's bot counted as someone who pushed to it.
- **By:** Proposed.

### The verify gate holds at merge too
- **Decision:** `hub-guard` refuses QA's sign-off of verify while a criterion fails or has no verdict on a platform, read from main. The assistant's `hub_signoff` checks the same before it saves, as the site does.
- **Why:** In the cycle QA signed verify through the assistant with AC-03 failing and its bug open: the tool skipped the check, and the guard had none, so the step was done with a failing criterion.
- **By:** Specification (the verify gate).

### fix is handed out by the hub
- **Decision:** `/hub:run fix <slug>` hands out the adapter's return path at a step it returns from (verify, qa-final), to the lead of a team with a bug still open or being fixed, in that team's repository, naming the bugs.
- **Why:** The site and Help offer `/hub:run fix`, but the hub answered "There is no step fix": the return path was in the adapter and nowhere else.
- **By:** Specification.

### Smaller fixes
- A finished stage whose only evidence is a sign-off (clarify) waits for that sign-off instead of showing ready to start.
- A sign-off is blocked only by an earlier sign-off of the same step that still waits, not by the stage's own saved result, and the check looks at the host first.
- `hub sync` moves main on over a person's own changes when the newer main leaves those files alone.
- Install ignores SDD's `.worktrees/`, so a stage leaves `.gitignore` as it was.
- The newest review record is the latest date, then the highest round: SDD names a second review the same day `review-<date>-2.md` or `review-<date>-r2.md`, which sorted before the first one by name. The record's place and its verdict line (`Gate result` or `## Verdict`) are now seen in real output.
- After the feature's branches merged, the hub no longer warns that a team's CI result is older than main's merge commit, and a step skipped after hub_next handed it out shows no time.
- hub_next tells the person who runs a step when its gate is theirs to sign afterwards (the QA's test plan), not only once it waits.
- When main brings a new `hub/cli.js`, `hub sync` hands the rest over to it: the old hub could not read the newer `.hub/` and said ".hub/ does not load".
- A task tracker shows implement running only when a task is in progress, in review or done: the web team's task blocked by the backend from the start made implement "running", sprint "missed" and plan-tests "skipped".
- When a step belongs to another team, hub_next names that team instead of "it belongs to dev. You are dev."
- Fan-out copies the feature's `.size`, `.route` and `CONTEXT.md` too: without them SDD in a team repository took M and standard by default and had no glossary.

## 2026-10-10: Revision 71, the owner's review of the site

### Navigation and names
- **Decision:**
  - People and roles is now **Team**.
  - A **Help** page after Settings holds the guides, by who needs them, and what each role does in the assistant and on the site. Settings no longer lists the guides.
  - The top bar shows the project name, a live dot, the demo controls when they apply, Working as, and **Your guide** at its end. The repository path, the host and the live text are in tooltips.
- **By:** Owner.

### Home
- **Decision:**
  - The statistics are two cards, "Where features are" (in progress, released, average progress) and "What needs attention" (waiting for a sign-off, blocked or missed, blocked by another team, blocking bugs).
  - In the features table, the current step shows its name, its number and a status pill for every state. "Who is next" names each person with their role and what they need to do, and the waits between teams below.
- **By:** Owner.

### Teams on Settings
- **Decision:** The admin edits a team's name, repository, kind, test command and API contract, and removes a team. The id stays. Removing a team people are still in is refused by `hub-guard`'s check that `.hub/` gains no new problem.
- **By:** Owner.

## 2026-10-10: Revision 70, teams added later, membership, the working role

### Adding a team: a save, then hub connect-teams
- **Decision:** Settings adds a team to `config.yaml` by a save. `hub connect-teams` then runs only install's team steps, with answers rebuilt from `config.yaml` and the admin's setup token.
- **Why:** The site has no host token on GitLab, which is git only, and a team needs host calls: tokens, secrets and merge requests. Running all of setup again would rewrite `config.yaml` and `flow.yaml` from the answers.
- **By:** Proposed.

### Membership on People and roles
- **Decision:** The admin's view asks the host for the group's or organization's members, with the admin's own git credential, kept for ten minutes. When it cannot ask, it says so.
- **By:** Specification; mechanism proposed.

### The working role
- **Decision:** A person with several roles picks one under Working as, at the top. It sets the focus of Home and Your guide. What they may do stays the union of their roles. The choice is kept in the browser.
- **By:** Specification.

## 2026-10-10: Revision 69, fan-out

### hub-fanout: pushed on GitLab, pulled on GitHub
- **Decision:**
  - The shared files of a feature go to the repositories of the teams its `feature.yaml` names, unchanged, with `_handoff.md`, on the branch `hub/fanout` as a merge request the team lead merges.
  - On GitLab, a job on `main` of product-specs pushes with a token per team repository (the owner's choice).
  - On GitHub, each team repository's own workflow pulls them hourly with its deploy key and opens the pull request with its own token.
  - The assistants' command files are not copied.
- **Why:** The copies stay byte-identical, because tools read them; the handoff note is a separate file. GitHub gives no token for another repository that install could create, but the team repository already holds a deploy key of product-specs. The hub runs only in product-specs, so its commands are not needed in team repositories.
- **By:** Owner (one token per team); the GitHub way and the handoff file proposed.

## 2026-10-10: Revision 68, upgrades

### hub upgrade and the version check
- **Decision:**
  - The hub's version is `HUB_VERSION` in core. Install and upgrade write it to `hub/package.json`.
  - `hub upgrade`, run by the admin from the newer hub, writes the hub's own files again (the same function install uses) as one save; `.hub/` is not part of them. It refuses to go back to an older version.
  - A site whose code is older than the hub in the checkout or on `main` saves nothing, and says why.
- **Why:** The specification's lifecycle. A site that keeps running an older hub could save files the newer guard reads differently.
- **Open:** GitLab's `hub-ci` job configuration is not part of the upgrade; running setup again updates it.
- **By:** Specification; details proposed.

## 2026-10-10: Revision 67, tech-design waits for sequences; fan-out tokens

### tech-design waits for sequences, except on the quick route
- **Decision:** The SDD adapter's `tech-design` needs `_sequences-log.md` besides `sad.md` and `adr/`, unless the feature is on the quick route. The evidence language gains `route:<route>`.
- **Why:** The real SDD run showed that `sequences` leaves only its log, so `tech-design` showed done before `sequences` ran.
- **By:** Owner.

### File validation runs inside hub-guard
- **Decision:** `hub-guard` refuses a change whose hub files do not load, or that adds a problem to `.hub/` as a whole, in any guard mode. A person's team that `config.yaml` does not list is now a warning when `.hub/` loads.
- **Why:** The specification's `hub-validate`. Inside `hub-guard` it needs no second required check, and a save from the site gets the same answer before it is pushed.
- **By:** Proposed.

### hub-fanout uses one token per team repository
- **Decision:** On GitLab, install creates a project access token on each team repository and stores it as a masked variable of product-specs. The fan-out job uses it to open the merge request with the shared files there.
- **Why:** The specification's design. `HUB_STATE_TOKEN` belongs to product-specs and cannot open merge requests in team repositories, and a group access token needs Premium on gitlab.com.
- **By:** Owner.

## 2026-10-09: GitHub saves are nudged; release versions

### The person's server merges a slow GitHub save
- **Decision:** A pending save on GitHub still open after 90 seconds is merged through the API with the person's token. The ruleset still requires `hub-guard` to pass, so this changes nothing about who may merge what.
- **Why:** On github.com, auto-merge merged one save after 8 minutes and left the install pull request open with its check passed. Other runs merged in about 25 seconds.
- **By:** Found in verification.

### Versions shipped
- **Decision:** Ops records the version each team shipped on the Release tab, as `versions.<team>` in `release.yaml`. The plugin's release tool takes the same edit.
- **By:** Specification (the `versions` field); the UI was proposed.

## 2026-10-09: The real SDD run (claim 8)

### Read what SDD 2.3.0 actually writes
- **Decision:**
  - Criteria are read from headings as well as list items, with suffixed ids (`AC-02b`) everywhere an id is checked or matched.
  - Tracker ids are read from their markdown links.
  - Install ignores `.claude/*.local.md`, SDD's own pattern.
  - The real output is the fixture `packages/core/test/fixtures/sdd-2.3.0`.
- **Why:** A real run from `specify` to `tasks` found no criteria and whole links as tracker ids with the old readers.
- **Open:** `tech-design` counts as done after `design`, before `sequences`, which leaves only `_sequences-log.md`. Whether to wait for that log is the owner's call, because a size or route may skip `sequences`.
- **By:** Owner asked for the run; fixes proposed.

## 2026-10-09: Revision 66, conflicts, offline saves, rekey, setup merges its own pull request on GitHub

### Conflicting saves: merge once, then the person chooses
- **Decision:** A pending save that conflicts with `main` is merged onto it once, each file three-way. `signoffs.yaml` keeps both sides' entries. If that fails, the save shows "conflicts" with Keep mine and Use the newer one.
- **Why:** The specification's rule ("rebase once, then ask"). A plain rebase of an append-only YAML list always conflicts, while a union merge keeps both entries in order.
- **By:** Specification; the per-file merge was proposed.

### Offline saves are queued
- **Decision:** Without a connection, a save is made on the last fetched `main` and queued, then sent at the next look at the saves or `hub sync`. A queued save blocks a second save of the same file, like a pending one.
- **By:** Specification.

### hub usage rekey
- **Decision:** On the admin's or a PM's machine, `hub usage rekey` decrypts every usage record and encrypts it again to the person, the admins and the PMs that `roles.yaml` on `main` names now.
- **Why:** A new PM could not read records encrypted before they joined.
- **By:** Proposed.

### Setup merges its own pull request on GitHub
- **Decision:** After opening the install pull request and setting auto-merge, setup waits for `hub-guard` and merges it through the API.
- **Why:** On github.com, auto-merge left a pull request that changed `.github/workflows/hub-guard.yml` open, with its check passed and its state clean. A direct merge by the same owner worked.
- **By:** Found in verification.

## 2026-10-09: Revision 65, guard settings and Settings

### Advisory mode: warn, then merge
- **Decision:**
  - `guard.mode: advisory` makes `hub-guard` pass while it lists what breaks a rule: in the job log and, for a save from the site, in `hub-state` with `advisory: true`. The site shows "merged with warnings".
  - Saves still merge by themselves where the host has auto-merge.
  - On GitHub Free with private repositories, only advisory mode installs. Install adds no ruleset, writes `git.auto_merge: false`, and each pull request waits for someone to merge it.
- **Why:** The owner wanted a looser mode for teams that do not need the restrictions, and a way to install on GitHub Free with private repositories.
- **By:** Owner (chose "warn, then merge").

### Four checks the admin can switch off
- **Decision:** `guard.checks`: `files` (files by role), `signoffs` (who signs a gate), `pushers` (everyone who pushed), `members` (people not in `roles.yaml`). They are set at install (screen 4) and on Settings. Whatever the switches and the mode say, these stay admin-only and are refused even in advisory mode: `.hub/`, `hub/`, the assistants' files and CI files.
- **Why:** The owner chose all four switches. The admin-only paths run on every machine (hooks, MCP servers, CI). Loosening them would let anyone run code on everyone's machine, or switch the guard itself.
- **By:** Owner chose the switches; the admin-only limit was proposed.

### Settings page
- **Decision:** The admin changes the guard settings, the assistants allowed, headless runs and links through a save on `config.yaml`. The edit keeps the file's comments, and the file must still load. Everyone else reads the page. The project, teams and engine are shown read only and change by running setup again.
- **Why:** These are the settings the owner asked to change after install. Teams and the engine change files beyond `config.yaml`.
- **By:** Owner asked for Settings; scope proposed.

### GitHub closes a refused pull request
- **Decision:** On GitHub the guard closes a refused save's pull request after deleting its branch, so its workflow has `pull-requests: write`.
- **Why:** In the test organization, refused pull requests stayed open: GitHub does not close a pull request when its branch is deleted.
- **By:** Found in verification.

## 2026-10-09: Revision 64, the GitHub install

### GitHub install, built from the docs
- **Decision:**
  - Setup signs in to GitHub with a fine-grained token of an organization owner, and checks the owner role, the plan, the team repositories and `ssh-keygen`.
  - Install writes the hub files with git. Once the ruleset protects `main`, it opens a pull request with auto-merge instead.
  - Install turns on auto-merge and branch deletion, and creates `hub-state`.
  - It adds a deploy key with write access to product-specs, and stores the private half as `HUB_STATE_KEY` in each team repository, sealed with libsodium's sealed box.
  - It adds the ruleset "sdlc-hub: main": pull requests only, `hub-guard` required (from GitHub Actions on github.com), no deletion or force push.
  - It opens one pull request per team with a `hub-report` workflow on `workflow_run`.
  - `hub-guard` runs on `pull_request_target` from the default branch, with the pull request checked out as data only.
- **Why:**
  - A fine-grained token cannot be created through the API. A deploy key can, so nothing is left to do by hand.
  - `pull_request_target` keeps the workflow and the hub out of the author's reach.
- **By:** Owner chose a throwaway test organization for verification; the rest proposed. Verified on github.com on 9 October 2026. The run found that a new organization may have deploy keys turned off. Setup now checks that and tells the owner where to turn them on, rather than changing an organization-wide policy itself.

### Saves on GitHub open their own pull request
- **Decision:** GitHub has no push options. After pushing the branch, the person's server opens the pull request and sets auto-merge through the API. It uses the person's own token from git's credential helper. If that fails, the branch is deleted and the save fails with the reason.
- **Why:** A save must stay in the person's name and must never wait on a pull request that was not opened.
- **By:** Proposed.

### GitHub Free with private repositories is refused, not advisory
- **Decision:** For now, setup's plan check fails for a Free organization with private repositories. The advisory mode in the specification is not built.
- **Why:** Free has no auto-merge for private repositories, so every save would wait for someone to merge it by hand. That changes the product, and the owner has not decided it.
- **By:** Proposed; open for the owner.

## 2026-10-09: Revision 63, phase 5 so far

### The second engine is the hub's own
- **Decision:** `plain` ships with the hub: the same steps and evidence as SDD, each stage a prompt in `.hub/engines/plain/<stage>.md` that says what to write and in which format, run by the hub's `stage` command. Setup offers it beside SDD and a custom adapter.
- **Why:** It proves the adapter contract with no outside dependency, and gives a team a fallback that needs no engine plugin. On the demo every feature has the same state with either engine.
- **By:** Owner.

### Headless validation
- **Decision:** When `headless.enabled` is on, the local server starts the person's own Claude Code with `/hub:validate <slug>`. It runs in plan permission mode, with editing and shell tools denied and a turn limit; only the PO and the team leads may start it. The report is shown first; saving it is a separate action (`hub/validation/<time>.md`, a merge request). The run's usage is recorded by the plugin's hooks like any session.
- **Why:** The specification's rule: read-only tools, a turn limit, the person's seat, the result shown before anything is saved. A real run changed no file.
- **By:** Proposed; verified with Claude Code.

### Codex and Cursor from their documentation
- **Decision:**
  - One set of skills in `.agents/skills/hub-*/SKILL.md`, which both read.
  - Codex: `.codex/config.toml` and `.codex/hooks.json`, with commands that find the repository root through `git rev-parse`, because Codex may start in a subfolder.
  - Cursor: `.cursor/mcp.json` and `.cursor/hooks.json`, with `${workspaceFolder}`.
  - The hook command answers each assistant as its docs ask: Cursor gets JSON at session start and before a prompt, Codex's `Stop` prints nothing.
  - Usage: Codex's comes from the running total in its session file. Its format is read from the Codex source and marked `@unverified-codex-format`. Cursor keeps no token counts on the machine.
- **Why:** The owner chose to build from the docs and verify later; neither CLI is installed here.
- **By:** Owner.

## 2026-10-09: Revision 62, metrics

### Usage from the transcript, priced at list prices
- **Decision:** The `Stop` hook reads Claude Code's transcript since its last mark: each message once by its id, with model and usage, and cache writes split into 5 minutes and 1 hour. The hub prices that with a table taken from Anthropic's pricing page on 2026-10-08, which `prices` in `config.yaml` overrides per model. The session's feature and step come from a typed `/hub:x` (`UserPromptSubmit`) or a hub tool's input (`PostToolUse`). Records stay in the git directory until `hub sync`.
- **Why:** It needs nothing from the person. In a headless run, the cost the hub computed from the hooks was $0.1581636, exactly Claude Code's own `total_cost_usd` for that run.
- **By:** Proposed; verified.

### Keys in a folder per person, files per person and machine
- **Decision:**
  - Public keys are `.hub/keys/<user>/<machine>.pub`; the guard lets a person add files in their own folder only. Usage files are `metrics/<yyyy-mm>/<user>/<machine>.jsonl.age`.
  - The private key stays in the system keychain through git's credential helper, or in a file readable only by its owner where there is none.
  - `HUB_KEYS_DIR` keeps keys in a folder; tests use it, so no test touches a keychain.
- **Why:** With `<user>-<machine>.pub`, a user named `olena` could add `olena-k-laptop.pub`. The guard would have taken it as her own file, and `olena-k`'s usage would then have been encrypted to her. Two machines of one person would also have overwritten one usage file.
- **By:** Proposed.

### Open totals keep people out of sight
- **Decision:** Totals are kept per dimension (feature, step, role, team, model, assistant, and feature with step). A group of fewer than three people is merged into "other". An "other" that still has fewer than three people is left out, because subtracting it from the rest could reveal one person. Only the admin and the PM see each person, decrypted on their own machine; it is never published.
- **By:** Proposed, from the specification's rule.

### Install writes product-specs with git
- **Decision:** The files step commits with git: a shallow fetch, a commit and a push with the admin's token in git's environment, straight to `main` before it is protected, or to `sdlc-hub/install` with a merge request after. The GitLab API stays for merge requests, checks and small files in team repositories and `hub-ci`. Every GitLab request now fails after a minute instead of waiting forever.
- **Why:** On GitLab CE 19.4.1 a commit of the vendored hub (2.8 MB) through the commits API did not finish in five minutes; in one test run it answered after 15 minutes with an error and held the run up.
- **By:** Proposed; verified.

### The demo's usage
- **Decision:** The demo encrypts a month of made-up usage at start, with a key it makes then and keeps only in memory. The repository holds no key.
- **By:** Proposed.

## 2026-10-08: Revision 61, QA and release

### CI results come from the hub job at the end of each team pipeline
- **Decision:**
  - When a team has CI of its own, the template has `hub-tests-passed` (`when: on_success`) and `hub-tests-failed` (`when: on_failure`) in `.post`. Exactly one runs, and it publishes the team's snapshot and the pipeline's result for every feature the branch reports, as `tests/ci-<team>-<pipeline>.json` on `hub-state`.
  - A repository with no CI gets one `hub-report` job in `test`, because GitLab needs a job outside `.post`; that pipeline counts as passed. Install works the layout out again on every run, from the jobs in the team's `.gitlab-ci.yml`; a file that only includes the hub has none. A team that adds tests later gets the end-of-pipeline jobs through a merge request on the next install run.
  - The hub job has `allow_failure: true`, so the hub never turns a team's pipeline red. A run records passed or failed; counts are optional.
  - Pushes to `hub-state` carry `-o ci.skip`, so machine data starts no pipeline in product-specs.
- **Why:** It needs no token and no setup per team. The alternatives were reading JUnit reports at a known path, or asking GitLab at decision time with a token on QA's machine. The first version had a separate hub-report job beside the result jobs. On GitLab CE that doubled the hub's jobs, and the queue made merge requests wait minutes; one job per pipeline fixed it.
- **By:** Owner; the one-job layout proposed after the GitLab run.

### QA's verdicts live in hub/verification.yaml
- **Decision:** One record per criterion and platform, appended; the newest per cell counts, so earlier cycles stay as history. The platforms are the kinds of the feature's client teams, or of all its teams when it has none. A fail names its bugs. The site and the plugin refuse the verify sign-off until every cell passes or does not apply. The criteria are read from `spec.md` (`@assumed-sdd-format`).
- **Why:** A hub-owned file is simple for the guard and the site, and works for small features whose test plan lives inside `spec.md`. The specification had said "a verdict per criterion in test-plan.md", which would have mixed hub data into SDD's file.
- **By:** Owner.

### Local test runs use a command per team
- **Decision:** `teams[].test` in `.hub/config.yaml` names the command. `hub test <slug>` (and `/hub:test`) runs it in the person's clone of the team repository and records the run with the label local, who ran it and the commit.
- **By:** Owner.

### Bugs, the QA decision and the release on the site
- **Decision:**
  - A bug edit changes only the lines of the fields asked for, so the owning team's status change passes the guard's region rule.
  - The QA decision at `qa-final` is a sign-off entry: pass, or return with the reason and the bugs.
  - `release.yaml` is edited field by field: the smoke check, the checklist and the rollout by Ops, the go by the PM. Rollout at 100% starts the watch period. The default checklist is `release.checklist` in `flow.yaml`.
  - Accept waits for the PO's sign-off once the final check passed: its evidence is people's records only.
- **By:** Proposed.

### One change per file at a time
- **Decision:** While a person's save of a file waits to merge, a second save of the same file is refused with the reason, and the site's controls wait.
- **Why:** The release walk showed it. Two quick ticks of the checklist made two merge requests from the same main, and the second could not merge. Rebasing once is still not built.
- **By:** Proposed.

### The phase 3 exit check
- **Decision:** A browser test takes a feature from staging to released on the demo, each person doing their part on the site. Every save goes through the demo's stand-in for GitLab, which runs hub-guard and merges. The demo's clock now moves with real time, so saves and what the site reads agree.
- **By:** Test run on 8 October 2026.

## 2026-10-08: Revision 60, People and roles and the setup scripts

### hub setup records who the checkout belongs to
- **Decision:** `hub setup` sets `git config hub.user` once it has confirmed the person's roles on `main`. The site, the plugin and `hub doctor` take the person from there first, and from the git identity only when it is not set.
- **Why:** A git e-mail often does not match the username in `roles.yaml`, and the person would then not be recognised.
- **By:** Proposed.

### What the script expects of the hub, and what the admin sees
- **Decision:**
  - The script's hub release is a short hash of `hub/cli.js` on `main`. A newer hub is noted, not refused, because the checkout always runs `main`'s hub.
  - `hub setup` writes `people/<user>.json` to `hub-state` with the person's own credential, and People and roles shows it as "set up" with the date.
  - The local Claude Code path rules are guidance only: they deny edits to `.hub/`, `hub/`, `.claude-plugin/` and `signoffs.yaml` to everyone but the admin. The local settings file is kept out of commits in the checkout itself and in `.gitignore`, because a machine may have no global ignore for it.
- **Why:** A version number would need a release process the hub does not have yet. The admin needs to see who has finished setup without asking.
- **By:** Proposed; verified by running a generated script against GitLab CE.

### People and roles saves like everything else
- **Decision:** Adding, changing or removing a person is one change to `.hub/roles.yaml`, saved through a self-merging merge request. The site checks it first, like the guard: an unknown role or team, a lead without a team, removing the last admin, a username a script cannot carry. Everyone can read People and roles and the setup scripts, which hold nothing secret; only the admin changes people.
- **By:** Proposed.

## 2026-10-08: Revision 59, the Claude Code plugin

### The MCP server reads the checkout itself, not the local server
- **Decision:** `node hub/cli.js mcp` serves `hub_status`, `hub_next`, `hub_signoff`, `hub_return` and `hub_bug` over stdio. It opens product-specs directly and saves through the same code as the site's actions (`packages/save`), so the plugin works when the site is not running and needs no session with the server. Saves from both appear in the same record, `.git/sdlc-hub/saves.json`. It uses the MCP TypeScript SDK v2 (`@modelcontextprotocol/server`), bundled into `hub/cli.js`, because Claude Code now negotiates protocol revision 2026-07-28.
- **Why:** The specification had the MCP server ask the local server. That needs the server running and a way to authenticate the assistant to it; the files and the guard give the same answer without either.
- **By:** Proposed.

### Where the plugin lives and how people get it
- **Decision:**
  - Install writes `hub/plugin/` (skills, `.mcp.json`, hooks), `.claude-plugin/marketplace.json` (marketplace `product-specs`) and `.claude/settings.json`. The settings enable `hub@product-specs` and `sdd@sdd`, with `genkovich/sdd` as a GitHub marketplace.
  - `.mcp.json` runs `${CLAUDE_PROJECT_DIR}/hub/cli.js`.
  - Each person registers the marketplace on their own machine at local scope; the setup scripts will do this.
  - The plugin's version ends with a hash of its files, so every change reaches people as a new version.
- **Why:** Verified with Claude Code 2.1.292 (claim 6). An installed plugin is a cached copy that may not reach outside its folder. A relative marketplace path in the shared settings does not install, and the CLI writes an absolute path, which cannot be shared.
- **By:** Proposed; verified.

### A save from the assistant is confirmed in the chat
- **Decision:** Only the person starts `/hub:signoff`, `/hub:return` and `/hub:bug`. Each shows what will be saved, asks the person to confirm it in the chat, and stops; it saves only after their reply. The saving tools are not pre-allowed.
- **Why:** The plan relied on Claude Code's permission prompt as the confirmation. In auto permission mode that prompt does not appear, as a headless run showed.
- **By:** Proposed; verified in a two-turn headless run.

## 2026-10-08: Revision 58, saving from the site

### A save is a git push; the guard records refusals in hub-state
- **Decision:** The site saves with git alone. The local server commits in its own worktree and pushes a branch `hub/<user>/<label>-<time>` with GitLab push options, which open the merge request and set it to merge when the pipeline succeeds (claim 16). It sees a save merged when `main` has it. When `hub-guard` refuses a save branch, the job writes the reason to `hub-state` and deletes the branch with `HUB_STATE_TOKEN`, which closes the merge request (verified on GitLab CE). The site reads the reason from there.
- **Why:** People sign in with a credential manager or an SSH key and may have no API token. A personal API token for everyone was the alternative; it would shut out people on SSH alone and give every machine a broader token.
- **By:** Owner.

### The site checks a save with the guard before it pushes
- **Decision:** The server builds the change from `main` of the remote and runs the same `guard()` on it before pushing. A refusal is shown at once and nothing is pushed. A sign-off records the file it approves and its content hash: the step's own file in product-specs, or the previous step's when the gate is the step's only evidence (clarify approves `spec.md`). Steps whose files live in team repositories record none.
- **Why:** A refusal at merge takes a pipeline run; most mistakes can be caught on the person's machine with the same code.
- **By:** Proposed.

### The demo has a stand-in for the git host
- **Decision:** `npm run demo` gives the demo checkout a bare remote. After each save it runs `hub-guard` on the branch, as the CI job would, then merges it or records the refusal, and brings the checkout up to date. Sign off and Return can be clicked through without GitLab.
- **By:** Proposed.

## 2026-10-08: Revision 57, hub-guard on GitLab

### The guard runs main's hub/cli.js, configured from hub-ci
- **Decision:** `hub-ci` holds only the job configuration, `ci/product-specs.yml`, which product-specs uses as its CI/CD configuration file. The job fetches `main` and runs `hub/cli.js` from it with `guard --rules FETCH_HEAD`. It never runs code from the merge request's checkout. The rules (`roles.yaml`, `config.yaml`, `flow.yaml` and each `feature.yaml`) are read from `main` as well.
- **Why:** The specification asked for the guard script itself to live in `hub-ci`. That would need a second copy of the hub to keep in step. `hub/**` on `main` already changes only by an admin's merge request, so a merge request cannot change the code that judges it, and the property holds with one copy.
- **By:** Proposed.

### Who the guard judges
- **Decision:** The guard judges the merge request author, read from the merge request API, and every person who pushed to the branch. Those people are the pipeline's user plus the authors of the project's push events to the branch since its base commit. Both are read with `HUB_GUARD_TOKEN`, a project access token of product-specs (`read_api`, Reporter) stored as a masked project variable that is not protected, because merge request branches are not protected.
- **Why:** GitLab CI has no author variable, and commit authors can be anything. The push events name the people GitLab authenticated.
- **By:** Proposed; verified on GitLab CE. A developer's push followed by the PO's push and merge request was refused, naming the developer.

### The order of the install's phase 2 steps, and updates once main is protected
- **Decision:** The steps run in this order:
  1. the files (pushed directly while `main` is still open);
  2. forking;
  3. `hub-state`;
  4. `HUB_STATE_TOKEN`;
  5. `hub-ci`, with its `main` protected for Maintainers (push and merge);
  6. `HUB_GUARD_TOKEN`;
  7. the CI configuration path, with "Pipelines must succeed" on and skipped pipelines not counting;
  8. last, `main` protected (push: No one, merge: Developers).

  After that, a later run sends its file changes through the `sdlc-hub/install` merge request, which merges itself when the admin passes `hub-guard`.
- **Why:** The bundle that has the `guard` command must reach `main` before the configuration that calls it. Even the admin changes `main` only through a merge request.
- **By:** Proposed; verified on GitLab CE.

### Verified on GitLab CE 19.4.1 (Free)
- **Decision:** `npm run test:gitlab` now also proves the phase 2 exit criterion, "an edit outside a role is refused at merge":
  - The admin's merge request adding people to `roles.yaml` merges by itself.
  - The PO's spec change merges by itself, in her name.
  - The PO's change to `.hub/config.yaml` fails `hub-guard`, with the reason in the job log, and stays open.
  - A change pushed with `[skip ci]` gets a skipped pipeline and does not merge.
  - A direct push to `main` is refused, even for the admin.

  Two new accepted risks are recorded as claims 14 and 15 in `docs/open-items.md`.
- **By:** Test run on 8 October 2026.

## 2026-10-08: Revision 56, phase 1b on GitLab CE

### Setup signs in with a pasted personal access token
- **Decision:** The admin pastes a personal access token with the `api` scope. Setup keeps it in the system keychain through git's credential helper, or in memory when there is none, and says which. A link opens the host's token page with the name and scope filled in. `hub init --no-keychain` keeps it in memory only.
- **Why:** It works on any self-managed instance without an instance admin registering an OAuth application (claim 9).
- **By:** Owner.

### Tested against GitLab CE in Docker, not gitlab.com
- **Decision:** Phase 1b is tested against GitLab CE 19.4.1 in Docker, with the Owner as a non-admin. `e2e/gitlab/bootstrap.mjs` prepares it; `npm run test:gitlab` runs the install twice, merges a hub-report merge request and waits for its pipeline.
- **Why:** gitlab.com Free has no project access tokens; they need Premium there, while self-managed Free has them. A gitlab.com test would fail for a reason the team's server does not have. The specification's plan row now says so.
- **By:** Owner.

### How the install writes and resumes
- **Decision:**
  - product-specs and the team repositories are written through the API, so no local clone is needed.
  - Only the orphan `hub-state` branch is pushed with git, with the token in git's environment, never on its command line.
  - Each step checks the host before it acts, which makes a second run safe; there is no `.hub/install.log`.
  - The hub-report job goes into a team repository as `ci/hub-report.gitlab-ci.yml`, included from `.gitlab-ci.yml`. The include is added above the team's file, which otherwise stays byte-identical. The job runs in stage `.post` when the team has CI, `test` when it has none.
  - `HUB_GIT_URL` overrides the server address for runners that reach GitLab under another name.
- **Why:** A real GitLab showed two problems a unit test had not. A script line containing "Authorization: Basic" is read as a YAML key, so the script is one literal block. And a merged older job must be updated, not skipped.
- **By:** Proposed; verified on GitLab CE.

### Claims verified on GitLab CE 19.4.1 (Free)
- **Decision:** These claims are verified:
  - **3:** project access tokens and masked group variables work for a non-admin Owner.
  - **11:** the checks work for a non-admin Owner.
  - **12:** team CI publishes to `hub-state` with `HUB_STATE_TOKEN`.

  **13** is confirmed: the token can push to any unprotected branch, an accepted risk until phase 2. **10** is verified on macOS. **9** is replaced by token sign-in.
- **By:** Test run on 8 October 2026.

## 2026-10-08: Revision 55

### A wait marker with the count, and the Home tile "Blocked by another team"
- **Decision:** The step stays running. A red marker with the number of waiting teams ("⧗ 3 teams wait") stands beside it in the Features list, on the graph track and in the Now strip. The Home tile is named "Blocked by another team", as in the prototype, and counts the waiting teams; it opens the Features list filtered to these features.
- **By:** Owner.

### The task page is in phase 1a
- **Decision:** An action on Home opens as a task page over the current screen, read only. It shows:
  - the feature and its step;
  - the detail the action needs: the waiting tasks for a wait, the open bugs and test runs at a QA step, otherwise the step with its gate and prompt;
  - the command to copy;
  - the button to the place on the site.

  It follows the prototype. Revision 51 had put it in phase 2.
- **By:** Owner.

### The demo carries the prototype's sample data
- **Decision:** The demo uses the prototype's task titles, criteria, stories, bugs and pipeline numbers, so it can be shown to the team. It stays synthetic and is replaced when a real SDD run arrives.
- **By:** Owner.

### Git authors in one call per repository
- **Decision:** One `git log --name-only` per repository names the last author of every file. One whole-file `git blame` per event log names its lines, and one `git cat-file --batch` reads hub-state. The first load of the demo went from 0.9 s to 0.18 s.
- **By:** Owner.

## 2026-10-08: Revision 54, owner review of the phase 1a site

### Waits between teams are shown everywhere, not only on the Tasks screen
- **Decision:** A wait on another team is shown:
  - on Home: as an action for the lead whose task is waited for ("Web, Android and iOS wait for your T2"), for each waiting lead ("Your T3 waits for Backend T2") and for the PM, and in the statistics as "Features where a team waits for another";
  - in the Features list;
  - on the Features graph, as a ring on the current mark and a line under the feature's name;
  - in the Now strip.

  The step stays running while the waiting teams still have work, and turns blocked only when a team has nothing else it can do.
- **Why:** The rule for blocked is sound, but clients waiting for the backend is the pain the hub was started for. Showing it only on the Tasks screen hid it.
- **By:** Owner.

### Home actions come from the detected state
- **Decision:** The actions on Home are derived from detection, not written as sample text like the prototype's.
- **By:** Owner (accepted).

### The graph names who holds each feature
- **Decision:** Under each feature's name the graph shows who holds it now: the people its step waits on, else who runs it, else the role.
- **Why:** The review found the graph showed where each feature was but not who had it.
- **By:** Review.

## 2026-10-07: Revision 53

### A feature with no user interface: ui: false in feature.yaml
- **Decision:** The PM sets `ui: false` in `feature.yaml` at epic for a feature with no user interface. ux-flows and screens then show as skipped on every route. The hub warns when `target_surfaces` in `sad.md` disagrees.
- **Why:** On the full route the hub showed these steps as missed, while SDD skips them for backend-only work. SDD records no signal for ux-flows. Its "no human-facing UI" condition (`skills/_shared/size-matrix.md`) is judged from the spec's actors in a stage's handoff and is not written down. For screens it uses `sad.md` `target_surfaces`, which exists only from step 5.
- **By:** Owner (the rule if SDD records no signal); the SDD behaviour was checked at v2.3.0.

### Node 22 is the minimum
- **Decision:** Node 22 or newer, in the specification, the setup checks, the setup script and `CLAUDE.md`.
- **Why:** The Node.js release schedule (nodejs/Release `schedule.json`, read on 7 October 2026) gives Node 20 an end of life of 30 April 2026. Node 22 is the oldest supported LTS line, until 30 April 2027, so this minimum must be raised again before then.
- **By:** Owner.

### Three detection rules confirmed
- **Decision:** These rules from phase 1a are confirmed:
  - When the contract team is not one of a feature's teams, that feature follows the no-contract rule.
  - CI results are not later evidence.
  - Partial evidence shows as running, or as waiting for sign-off when only a person's record is missing.
- **By:** Owner.

## 2026-10-07: Revision 52, owner review of revision 51

### Skipped or missed depends on the route
- **Decision:** Each skippable step lists the routes that allow a skip (`skippable_on`, from SDD's route table: `quick` and `standard`; `full` runs every stage; a missing `.route` counts as `standard`). A step with no evidence while a later step has evidence shows as skipped when the route allows it, and as missed with a warning when the route requires it.
- **Why:** Revision 51 showed every such step as skipped on any route, which hid a stage that should have run.
- **By:** Owner. Supersedes the skip rule under "Smaller resolutions" in revision 51.

### Only sad.md, data-model.md and contracts/** of steps 5 to 7 live in product-specs
- **Decision:** The contract merge request copies `sad.md`, `data-model.md` and `contracts/**` to product-specs, and only the contract team's lead may write those there (the PO keeps the `feature_size:` field of `sad.md`). `adr/**`, `migrations/**` and `_audit/**` stay in the contract team's repository. With no contract team, steps 5 and 6 run in every team repository, step 7 is skipped, nothing is copied to product-specs, and each team's lead signs its own tech-design gate.
- **Why:** The AI-SDLC map (`prototypes/map/v2_data_over.js`, the api step and the files table) lists exactly these three for the merge request. Revision 51 restricted paths that never reach product-specs and had no rule for a project without a contract team.
- **By:** Owner (restrict only what lives there, add the no-contract rule); the file list is from the map.

### Rules below the file level are a structural check
- **Decision:** The guard parses both versions of the file into front matter keys and ATX sections (ignoring fenced code). It cuts the allowed region out of both, requires the rest to be byte-identical, and requires the region to keep its place. A renamed or moved heading is refused. `packages/core` implements this with tests for a renamed heading, a moved section, a captured heading and a duplicate heading.
- **Why:** A text search would let a renamed or moved heading through. SDD v2.3.0 `plan-tests` writes the plan into `spec.md` under `## Test plan` (not into `test-plan.md`) for XS or S and on the quick route (`skills/plan-tests/SKILL.md`, steps 2 and 10), so QA needs this one section of the PO's file.
- **By:** Owner (structural check); the SDD behaviour was confirmed from source.

### decide is for the QA final check only; return sends a step back
- **Decision:** `decide <slug>` stays the QA final check. A new command, `return <step> <slug> <reason>`, lets any gate owner send a step back. `flow.yaml` names where each gate returns to (`returns_to`, by default the step itself). The PM uses `return epic` to send the size and route back to the PO at clarify (`returns_to: clarify`, because a return must land on a step with a human gate that can answer it), and `signoff epic` to pass.
- **Why:** A general return keeps `decide` simple and gives every gate the same way back.
- **By:** Owner. Supersedes `decide epic` from revision 51.

### Fixes from a fresh-context review
- **Decision:** A reviewer with no prior context read the draft for contradictions. Its 21 findings were fixed:
  - Each person may add their own key file under `.hub/keys/`.
  - `release.yaml` is checked field by field, not append-only.
  - "No change needed" is a `confirm` entry by the owner of the step.
  - Engineering gates are signed off by people named through `feature.yaml` and `roles.yaml` (`by` in `flow.yaml`), because Free has no required approvals.
  - `fix` starts from verify and from a return at `qa-final`.
  - A return entry names `returns_to`, the same field as `flow.yaml`.
  - `api` is skipped on every route when there is no contract team.
  - The validation report is written by the local server with a timestamp.
  - `verify` writes test runs.
  - The setup script carries `HUB_ROLES`.
  - The key used for usage records is per machine.
  - `HUB_STATE_TOKEN` can push to any unprotected branch until phase 2 (an accepted risk).
  - One list of fanned-out files.
  - A blocking bug is any bug of high severity or above that is not closed or rejected.
  - The detection order lists every step.
  - One status list.
  - `decide` is in phase 3.
- **Why:** Each pair of places said different things, and some would have refused valid changes at the guard.
- **By:** Review; the owner asked for the review and the fixes.

### Commits carry no AI attribution
- **Decision:** Commits in this repository have no `Co-Authored-By` line and no AI attribution, and nothing is pushed unless the owner asks. The rule is in `CLAUDE.md`.
- **Why:** Owner's preference.
- **By:** Owner.

## 2026-10-07: Revision 51, after planning phase 1

### The specification in this repository is the source of truth
- **Decision:** `docs/specification.md` in this repository is the source of truth from revision 51. The published copy is a snapshot.
- **Why:** The specification, the prototypes and the map disagreed in places, and one place has to win.
- **By:** Owner.

### SDD 2.3 checked against its source
- **Decision:** The adapter, the data model and step detection follow what SDD v2.3.0 (commit `4403913`) actually writes:
  - `.size` and `.route` are one bare word each. `specify` writes both, and a missing `.route` means `standard`.
  - `classify-size` writes only `.size` and `.route`, and keeps `feature_size:` in step in `spec.md` and `sad.md`.
  - `tasks/tracker.md` exists. It is a table with `Blocked by` and `Status` columns, with the states `todo`, `in_progress`, `blocked`, `review` and `done`.
  - `tasks.json` ids are `T1`, and `deps` may name only ids in the same file.
  - `review` writes `_review/review-<date>.md` with the gate result `PASS` or `CHANGES REQUESTED` in prose. There is no front matter.
  - `plan-tests` writes a `## Test plan` section in `spec.md` for XS and S and on the quick route.
  - `api` may write other contract files than `openapi.yaml`.
  - `ship` only proposes the merge request command.
  - `CONTEXT.md` has a root level and a feature level.
  - A skipped stage leaves no marker on disk.
- **Why:** Revision 50 assumed several of these from the README. Step detection is built on them.
- **By:** Read-only check of the skill files and templates.

### Phase 1 is split into 1a and 1b
- **Decision:**
  - 1a: core, step detection, `hub report`, and the read-only hub site on fixture repositories.
  - 1b: the setup site and the GitLab install.
- **Why:** Something usable lands before the host work, which depends on claims about the GitLab instance.
- **By:** Owner.

### The setup site moves from phase 5 to phase 1b
- **Decision:** Install in 1b writes the files, vendors the hub, creates `hub-state`, stores `HUB_STATE_TOKEN` and opens the `hub-report` merge requests. Protected `main`, `hub-ci` and "Pipelines must succeed" come from a second Install run in phase 2, together with `hub-guard`.
- **Why:** Revision 50 listed `hub init` in phase 1 and the setup site, which is how init works, in phase 5. Protecting `main` before `hub-guard` exists would leave nothing to pass.
- **By:** Owner.

### GitLab only in the version 1 install
- **Decision:** One host adapter is built, with the GitLab implementation complete. On the GitHub path the setup site says clearly that install on GitHub is not available yet and stops before Install. The GitHub install moves to phase 5.
- **Why:** The team runs GitLab, and the GitHub claims are not verified.
- **By:** Owner.

### Team data: hub-state first, local clones as fallback
- **Decision:** The site reads team snapshots from `hub-state`. When a team has no valid snapshot it reads the local clone and marks the step as read from the local copy.
- **Why:** The snapshot is the shared view; the clone keeps the site useful before `hub-report` runs.
- **By:** Owner.

### Steps 5 to 7 happen in the contract team's repository
- **Decision:** tech-design, data-model and api run in the repository of the team that publishes the API contract. Detection reads them from that team's `hub-report` snapshot, plus the contract merge request in product-specs. Only that team's lead writes `sad.md`, `adr/**`, `data-model.md`, `migrations/**`, `_audit/**` and `contracts/**` in product-specs (narrowed in revision 52 to the three that live there).
- **Why:** This is how the AI-SDLC map runs the backend-first steps. Otherwise the steps would look not started while the backend works on them. It is also why `hub-report` is in phase 1.
- **By:** Owner (repository and detection); proposed (the lead's paths).

### Step ids are kebab-case
- **Decision:** `specify, clarify, epic, ux-flows, tech-design, data-model, api, screens, tasks, sprint, plan-tests, implement, review, ship, staging, verify, autotests, qa-final, accept, release`.
- **Why:** The specification, the prototype and the command output used three different names for some steps. "final check" broke command parsing.
- **By:** Owner.

### The adapter maps every engine step; step id and engine stage are separate
- **Decision:** Each entry is keyed by the hub step id and names the engine `stage` (or `stages`), where the evidence is (`in`), whether the stage is `optional` (replaced in revision 52 by `skippable_on`), and the evidence (`done_when`). For example, `tech-design` runs `design`, then `sequences`.
- **Why:** Revision 50 mapped 9 of the steps under names that differed from the step table.
- **By:** Owner.

### fix is a return path, not a step
- **Decision:** The adapter lists `fix` under `returns`, apart from the twenty steps.
- **Why:** The step table already said so; the adapter disagreed.
- **By:** Owner.

### Epic is a hub step with no LLM
- **Decision:** At epic the PM names the teams and their leads in `feature.yaml` and records pass or return with `/hub:decide epic <slug>` (changed in revision 52: `signoff epic` and `return epic`). If the PM disagrees with the size or the route, the PM does not edit them: the step goes back to the PO with a reason, the same way QA returns a feature, and the PO runs `classify-size` again. Epic costs no tokens.
- **Why:** `classify-size` writes only `.size` and `.route`, which `specify` already wrote at step 1. It does not write `roadmap.md` or `feature.yaml`. Letting the PM rerun it would give the PM write access to the PO's files.
- **By:** Owner.

### Cross-team waits live in the tracker
- **Decision:** A wait on another team is written in the `Blocked by` column of the waiting team's `tasks/tracker.md`, in the fixed format `<team-id>:<task-id>` (for example `backend:T2`). `hub-report` checks each reference against the other team's tasks, and the site shows an unknown reference as a warning on the Tasks screen, never dropping it. The order between teams is derived from these references; the PM only confirms it at the sprint gate. Teams get an `id` in `config.yaml`.
- **Why:** SDD's `tasks.json` may name only ids in its own file, and SDD does not read the `Blocked by` column, so nothing in SDD breaks.
- **By:** Owner.

### The go or no-go lives only in release.yaml
- **Decision:** `release.yaml` holds the PM's go or no-go. `signoffs.yaml` keeps the PO acceptance and every other gate.
- **Why:** Revision 50 named both files in different places.
- **By:** Owner.

### A sign-off records a content hash, not a commit
- **Decision:** An entry records the content hash of the approved file, with line endings normalised. It stays current while the hash matches.
- **Why:** The hash shows whether the approved content changed; a commit does not, and rebases change commits.
- **By:** Owner.

### Names on steps come from git; privacy covers spend only
- **Decision:** The site names the person on a running or finished step from the git author of the event commit or of the merge request. `events.jsonl` carries no username and no token counts. The privacy rule covers spend only: no per-person totals, tables or rankings outside the admin and the PM, and usage records stay encrypted per person.
- **Why:** Revision 50 asked for "by whom" on a running step while the event log carried no username. Git authors are already visible to the team.
- **By:** Owner.

### Section- and field-level guard rules
- **Decision:** QA may change only the `## Test plan` section of `spec.md`. The PO may change only the `feature_size:` field in `sad.md` front matter. Setup adds `.claude/sdd.local.md` to `.gitignore`.
- **Why:** SDD writes these places on behalf of other roles. Otherwise the default-deny guard would refuse a valid stage result: QA's small-feature test plan, the PO's `classify-size` rerun, and the `.gitignore` patch from `specify`.
- **By:** Proposed.

### Smaller resolutions
- **Decision:**
  - The hub is vendored as one file, `hub/cli.js`, with the web app embedded.
  - `roles.yaml` takes `role` or `roles`.
  - `CONTEXT.md` is writable by the PO at both levels.
  - The watch period defaults to 7 days (`release.watch_days` in `flow.yaml`).
  - The review gate is the team lead.
  - An optional step with no evidence shows as skipped when a later step has evidence (changed in revision 52: skipped or missed by route).
  - `feature.yaml` no longer repeats size and route.
- **Why:** Each settles a small contradiction found in the review of revision 50.
- **By:** Proposed.

### Phase 1 build choices
- **Decision:** npm workspaces with the packages `core`, `git`, `host`, `server`, `web` and `cli`; Preact + Vite for the web app; synthetic fixture repositories until a phase 0 pilot exists.
- **Why:** These are not set by the specification, and phase 1 needs them.
- **By:** Owner (Preact + Vite, synthetic fixtures); proposed (the package split).
