# When something changes under your step

For everyone on the team. A step's document is built on others: the screens on the spec and the flows, each team's tasks on the spec, the screens and the contract. An answer to an open question of a team's design, given after its tasks were split and marked as needing a task, counts for that team's tasks too. When one of those changes after your document landed, the hub marks your step **↻ recheck** and tells you, until you run the step again or confirm that nothing needs to change.

## What depends on what

Each arrow reads "is built on". A change on the left reaches every document to its right.

```mermaid
flowchart LR
  spec["spec.md: stories and criteria"]
  flows["ux-flows.md"]
  screens["screens.md"]
  sad["sad.md"]
  dm["data-model.md"]
  api["contracts/"]
  plan["test-plan.md"]
  tasks["each team's tasks"]
  client["a client team's tasks"]
  spec --> flows
  spec --> screens
  spec --> sad
  spec --> dm
  spec --> api
  spec --> plan
  spec --> tasks
  flows --> screens
  dm --> api
  screens --> tasks
  api --> client
```

| Document | Step | Built on | Who answers |
|---|---|---|---|
| `ux-flows.md` | ux-flows | the spec | the designer |
| `screens.md` | screens | the spec, the flows | the designer |
| `sad.md` | tech-design | the spec | the contract team's lead |
| `data-model.md` | data-model | the spec | the contract team's lead |
| `contracts/` | api | the spec, the data model | the contract team's lead |
| `test-plan.md` | plan-tests | the spec | QA |
| a team's tasks | tasks | the spec, the screens, and for a client team the contract | that team's lead (the team is told) |

## How the hub finds a change

Nobody marks anything by hand. The hub reads the history of `main`:

- **When your document landed.** A merged merge request counts at its merge. A team's tasks live in the team's repository: they count from when the team's `tasks.json` last changed there (hub-report reads it from the repository's history) or when someone of the team last finished the tasks stage, whichever is later; with neither, from when the tasks stage finished or was signed off.
- **What the spec said then, and what it says now, by id.** A heading or a list item that starts with an id owns the text up to the next one: `### AC-04 …`, `- **US-02** …`. An id named inside a sentence is a reference.
- **Which ids your document names.** A changed criterion marks the documents that name it. An added or removed story or criterion marks every document, because each may need to cover it. A document that names no id, such as `sad.md`, is marked only for an added or removed one.
- **The other files as a whole.** A change of the flows marks the screens; of the data model, the contract; of the screens, every team's tasks; of the contract, the client teams' tasks.

A change of spacing is no change. Once the release is under way, nothing is marked: a change then belongs to the next feature.

## What happens next

```mermaid
flowchart TD
  change["Someone changes a document, through the assistant"] --> merged["The merge request merges on main"]
  merged --> sync["People run hub sync, or their site syncs"]
  sync --> compare{"Did something your document is built on change after it landed?"}
  compare -->|no| nothing["Nothing to do"]
  compare -->|yes| mark["Your step shows recheck"]
  mark --> where["Home, the feature, the map, Documents and hub_status tell you"]
  where --> choice{"Does your document still hold?"}
  choice -->|it needs a change| rerun["Run the step again: /hub:run step slug"]
  choice -->|it still holds| confirm["No change needed"]
  rerun --> landed["Your new document lands on main"]
  landed --> clear["The mark goes, for everyone"]
  confirm --> clear
  mark -. "the PO: no criterion changed in meaning" .-> wording["Only the wording changed"]
  wording --> clearall["Every mark the spec change caused goes"]
```

Where you see it:

- **Home.** Your list has one line per document that is yours to recheck. The whole project, at the bottom, counts all of them and opens the features that have them.
- **The feature.** The box above the tabs says what is to recheck. When one is yours it is named there, with **Open the task**.
- **The flow diagram.** A step to recheck has an amber ↻ badge, on the row of each team it concerns, in each of the Status, Roles and Done so far views.
- **The step.** Its panel says what changed and by whom, with the command to run the step again and **No change needed**.
- **Documents.** The marked documents show needs validation. The PO and the leads see the validation card there.
- **The assistant.** `/hub:status <slug>` lists the steps to recheck and says which are yours.

## The variants

### The PO changes a criterion

The PO runs `/hub:run clarify <slug>`, the spec changes, and the hub saves it as a merge request in the PO's name.

```mermaid
sequenceDiagram
  actor PO
  participant Main as main of product-specs
  participant Hub as the hub on each machine
  actor Owner as the designer, QA, the leads
  PO->>Main: AC-04 changed, merged on 2026-10-06
  Hub->>Main: hub sync
  Hub->>Hub: screens, the test plan, the contract and the tasks landed before, and name AC-04
  Hub-->>Owner: recheck, on Home and on the feature
  alt the document needs a change
    Owner->>Main: /hub:run screens slug, the new screens merge
  else it still holds
    Owner->>Main: No change needed, a confirm entry merges
  end
  Hub-->>Owner: the mark goes
```

To check every marked document at once, the PO or a lead runs `/hub:validate <slug>`: the assistant reads each document against the spec and reports, document by document, consistent or what conflicts. It edits nothing. After the report it offers No change needed for the documents that are yours and still hold, and, to the PO, Only the wording changed when every document holds.

### The PO only reworded the spec

The hub compares the text under each id, so it cannot tell a reworded criterion from a changed one by itself. It keeps both versions: every recheck card has **What changed in the spec**, with each criterion as it was and as it is now, and the PO sees it open on the feature's Documents. `/hub:validate` also says, for each changed criterion, whether its meaning changed or only its words.

When no criterion changed in meaning, the PO chooses **Only the wording changed** on Documents, or confirms it after `/hub:validate`. Every mark this spec change caused goes at once. A later change of the spec counts again. The assistant's reading never clears a mark on its own: a person confirms.

### Someone rewords a document on the site

Whoever keeps a document may change its words on the site: open it on the feature's Documents and choose **Edit**. The PO keeps the spec, the designer the flows and the screens, the contract team's lead the technical design and the data model, and QA the test plan and the spec's `## Test plan` section (QA edits only that section there). The editor has the usual tools (headings, bold, italic, code, links, lists, checklists, quotes, code blocks, tables, undo) and shows a preview and the changes line by line.

While you type, the hub checks the edit and says what would stop the save and what to look at:

- **What `hub-guard` would refuse**, by the same role rules.
- **A story, criterion or screen added, removed or defined twice.** That changes what is built, so it goes through the step in the assistant (`/hub:run <step> <slug>`), not the site.
- **The front matter**, which must stay valid; **a section the hub reads as evidence**, such as `## Test plan`, which must keep its heading; other sections gone or renamed.
- **An id nothing defines**, such as `AC-09` in the flows when the spec has no AC-09.
- **An open question removed by hand**: answer it with Answer… instead, so the answer stays beside it.
- **The step is running**, or **the document changed since you opened it**: the save merges your edit into the newer text, or says which lines conflict.

And it says what the save would do:

- **Sign-offs.** A sign-off approves the text as it was. After the edit the step waits for its signers again, unless the gate is yours: then **Only the wording changed** signs it again in the same save.
- **Documents built on this one.** They will show needs validation, as when the document changes through the assistant. With **Only the wording changed**, the PO's edit of the spec marks none of them, and an owner's edit confirms their own steps (the designer's flows, for their screens). For the spec this is required when a story or criterion has new words: the site changes only the wording. When earlier changes of the spec still wait for validation, the PO's word does not clear them.

The save is one merge request in your name: the document and, with Only the wording changed, the entries in `signoffs.yaml`.

### The designer changes the screens

The designer runs `/hub:run screens <slug>`. Their own mark on screens goes, and each team's tasks are marked: the screens are what the client teams build.

### The contract team changes the API

The contract team's lead runs `/hub:run api <slug>`. The client teams' tasks are marked; the contract team's own are not, since it wrote the change.

```mermaid
flowchart LR
  subgraph designer["The designer"]
    s["/hub:run screens"]
  end
  subgraph contract["The contract team's lead"]
    a["/hub:run api"]
  end
  s --> sm["screens.md changes"]
  a --> am["contracts/ changes"]
  sm --> t1["Backend's tasks: recheck"]
  sm --> t2["Web's tasks: recheck"]
  sm --> t3["Android's and iOS's tasks: recheck"]
  am --> t2
  am --> t3
```

## A step, from done to rechecked and back

A source is anything the step's document is built on. Once the release starts, nothing is marked any more.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Done
  Done --> Recheck: a source changed
  Recheck --> Done: run again
  Recheck --> Done: No change needed
  Recheck --> Done: Only the wording changed
  Done --> [*]: the release starts
```

## Questions

**I ran the step again and the mark is still there.** The step left the document as it was, so nothing new landed. If the document still holds, choose No change needed.

**Why is my document marked when only the wording changed?** The hub compares the text under each id. Ask the PO to choose Only the wording changed, or confirm your own step.

**I reworded a document on the site. Why does the step wait for a sign-off again?** A sign-off approves the text it was given. If the gate is yours, tick Only the wording changed and the save signs it again; otherwise its owner signs the new text.

**Who may choose No change needed?** The owner of the step, as the table above says. The `hub-guard` job refuses it from anyone else. A lead's answer for the tasks counts for their own team only.

**What is recorded?** An entry in the feature's `hub/signoffs.yaml` with `decision: confirm`, your step, the file you checked against and its hash, saved through a merge request in your name. Only the wording changed is the same entry for the step `clarify` with `spec.md`.
