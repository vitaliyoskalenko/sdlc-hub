# Usage, keys and hub-state

For everyone on the team, and above all the admin and the PM. The hub records how many tokens each person's assistant spends, and what that would cost at API prices. That is private: only the person, the admins and the PMs may see one person's spend. Git is the hub's only database, and everyone in the group can read the repository, so the hub encrypts each person's usage before it goes there. This guide explains where the data goes, what the keys are, where they live, and what to do when a key or a reader changes.

## Two branches: main and hub-state

`product-specs` has two long-lived branches, and they are kept apart on purpose.

| | `main` | `hub-state` |
|---|---|---|
| Holds | What people decide: specs, documents, sign-offs, bugs, release records, `.hub/` settings, public keys | What machines record: team snapshots, test runs, stage events, usage, setup state, refused saves |
| Written by | People, through a merge request that `hub-guard` checks | The hub on people's machines and the hub's jobs in CI, pushed straight to the branch |
| Trusted for a gate | Yes | Never. It is a display cache; a gate reads the git host's API instead |
| Merged into the other | | Never |

```mermaid
flowchart LR
  subgraph people["People"]
    edit["A sign-off, an edit, a bug, a new key"]
  end
  subgraph machines["Machines"]
    hooks["The assistant's hooks"]
    ci["CI jobs of the team repositories"]
    sync["hub sync"]
  end
  edit --> mr["Merge request"] --> guard{"hub-guard"}
  guard -->|passes| main[("main")]
  guard -->|refuses| refused["The reason goes to hub-state"]
  hooks --> sync --> state[("hub-state")]
  ci --> state
  refused --> state
  main --> site["Your site and your assistant"]
  state --> site
```

What `hub-state` holds:

| Path | What | Written by |
|---|---|---|
| `features/<slug>/teams/<team>.json` | A team's tasks, statuses, waits, review verdict, merge request and pipeline | `hub-report` in the team's CI |
| `features/<slug>/tests/<run>.json` | A CI or local test run | The team's pipeline, or `/hub:test` |
| `features/<slug>/events.jsonl` | Stage started, finished, returned. No username, no tokens | The plugin's hooks |
| `metrics/<yyyy-mm>/<user>/<machine>.jsonl.age` | One person's usage on one machine for the month, **encrypted** | `hub sync` on that machine |
| `metrics/<yyyy-mm>/usage.jsonl` | Open totals by feature, step, role, team, model and assistant; groups of three people or more, nobody named | `hub sync` on the admin's or a PM's machine |
| `people/<user>.json` | That the person finished setup, and with which hub | The setup script |
| `saves/<user>/<label>-<time>.json` | Why `hub-guard` refused a save (or warned, in advisory mode) | The `hub-guard` job |

Anyone in the group can push to `hub-state`, which is why nothing on it decides a gate, and why usage on it is encrypted.

## How your usage is recorded and published

```mermaid
sequenceDiagram
  actor You
  participant A as Assistant
  participant L as Your machine
  participant S as hub-state
  participant R as Admin or PM
  You->>A: work on a feature
  A->>L: hooks: step and tokens
  Note over L: .git/sdlc-hub/usage/
  You->>L: hub sync
  L->>L: encrypt to readers
  L->>S: your .jsonl.age
  R->>S: hub sync
  R->>R: decrypt with own key
  R->>S: open totals
  Note over R: Costs, per person
```

- **Collected on your machine.** The assistant's hooks (`hub hook prompt`, `tool`, `stop`) note which feature and step a session works on, read the session's token counts when it stops, and add one record per model to this month's file in the git folder: `.git/sdlc-hub/usage/<yyyy-mm>.jsonl`. It never goes into the repository.
- **Published at `hub sync`,** never after every turn, and only for months that changed. One file per person, machine and month.
- **Read by the admin and the PM.** Their site decrypts each person's records for the Costs screen's per-person view. Their `hub sync` also publishes the open totals that everyone sees.

| Data | Who sees it |
|---|---|
| Totals by feature, step, role, team, model and assistant | Everyone |
| Tokens and cost per person | The admins and the PMs |
| Your own usage | You |

## The keys

The hub encrypts with [age](https://age-encryption.org): X25519 keys, the file armored as text. Every person has **one key pair per machine and per product-specs**.

| | Private key | Public key |
|---|---|---|
| Looks like | `AGE-SECRET-KEY-1…` | `age1…` |
| Used to | Decrypt | Encrypt to you |
| Lives | Only on your machine | On `main`, at `.hub/keys/<user>/<machine>.pub` |
| Leaves the machine | Never | Through a merge request, at setup |

```mermaid
flowchart TB
  subgraph main["main: .hub/keys/"]
    po["olena.k/laptop.pub"]
    adm["nazar.t/laptop.pub"]
    pm["maksym.d/laptop.pub"]
    dev["oleh.b/laptop.pub"]
  end
  rec["Oleh's usage for October"] --> enc{"Encrypted to the person, every admin and every PM"}
  dev --> enc
  adm --> enc
  pm --> enc
  po --> enc
  enc --> file[("hub-state: metrics/2026-10/oleh.b/laptop.jsonl.age")]
  file --> o["Oleh opens it with his private key"]
  file --> n["Nazar, the admin, with his"]
  file --> m["Maksym and Olena, the PMs, with theirs"]
  file -. "no key of theirs is in the list" .-> x["Taras, Petro and the rest cannot open it"]
```

Olena is in the list because she is a PM as well as the PO. Every key a reader has counts: a person with two machines has two public keys, and each record is encrypted to both.

### Where the private key is

The setup script keeps it in the first place that works:

1. **The system keychain,** through git's credential helper (`osxkeychain` on macOS, libsecret on Linux, Git Credential Manager on Windows). It is stored as a credential for the host `<id>.age.sdlc-hub.invalid` with the user name `age`.
2. **A file only you can read** (mode 600), when git has no credential helper: `~/.config/sdlc-hub/keys/<id>.key`.
3. **`HUB_KEYS_DIR`,** when that variable is set: `<HUB_KEYS_DIR>/<id>.key`, and the keychain is not used. It is meant for tests and for machines that prefer a folder.

`<id>` is the first 16 hex characters of the SHA-256 of the product-specs remote address, so each product-specs on a machine has its own key. Keep the key folder out of temporary folders such as `/tmp`: the system clears those, and a deleted private key cannot be recovered.

### Rules for the public keys

- A folder per person, `.hub/keys/<user>/`: with `<user>-<machine>.pub`, a user named `olena` could add a key that reads as `olena-k`'s, and the hub would encrypt her usage to it.
- `hub-guard` lets each person **add** their own key file and nothing else under `.hub/`. Changing or removing an existing key file is the admin's.
- A second machine gets a name with a number: `laptop.pub`, then `laptop-2.pub`.

## The commands

| Command | Who | What it does with keys and usage |
|---|---|---|
| The setup script (it runs `hub setup`) | Everyone, once per machine | Makes this machine's key pair when there is none, keeps the private key, and proposes the public key as `.hub/keys/<user>/<machine>.pub`. It merges by itself. Run again, it reuses the key it finds |
| `hub hook prompt`, `tool`, `stop` | The assistant, not you | Records which feature and step a session works on, and its token usage, in `.git/sdlc-hub/usage/` |
| `node hub/cli.js sync`, or `/hub:sync` | Everyone | Pulls `main` and `hub-state`, publishes your changed months encrypted, and on the admin's or a PM's machine the open totals |
| `node hub/cli.js usage rekey` | The admin or a PM, command line only | Encrypts every usage record again to the readers `main` names now (below) |
| `node hub/cli.js doctor` | Everyone | Checks your setup: Node.js, `.hub/`, who you are, the git host and `hub-state` |
| The Costs screen | The admin and the PM, per person | Decrypts the records with this machine's key; everyone else sees the open totals |

## What `hub usage rekey` does

A record is encrypted to the readers that existed when it was published. When the readers change, the older records do not follow by themselves. Rekey brings them up to date.

```mermaid
flowchart TD
  start["The admin or a PM runs: node hub/cli.js usage rekey"] --> fetch["Fetch main and hub-state"]
  fetch --> who{"Is this person an admin or a PM, with a key on this machine?"}
  who -->|no| stop["Stops and says why"]
  who -->|yes| each["For each record in metrics/"]
  each --> dec{"Can this machine's key open it?"}
  dec -->|no| keep["Left as it is, and listed: run rekey on a machine whose key it names"]
  dec -->|yes| enc["Encrypt it again to the person, the admins and the PMs that main names now"]
  enc --> push["Push all of them to hub-state in one commit"]
```

Run it after:

- **A new PM or admin** joins, once their key merged: the older records then open for them too.
- **Someone gets a new key** (a new machine, or a lost key replaced): the records published before can be read with the new key.
- **A reader leaves,** after the admin removed them from `roles.yaml` and their key from `.hub/keys/`: the records are no longer encrypted to them. What they could read before, they keep; that is accepted.

What it cannot do: it can only re-encrypt what its own machine can open. A record encrypted to keys that no longer exist anywhere stays unreadable for good.

## When something changes

```mermaid
stateDiagram-v2
  direction LR
  [*] --> NoKey: a new machine
  NoKey --> Proposed: the setup script makes a key pair
  Proposed --> Active: the public key merges on main
  Active --> Active: hub sync publishes your usage, encrypted
  Active --> Lost: the private key is deleted
  Lost --> Proposed: run the setup script again
  Active --> Removed: the admin removes the public key
  Removed --> [*]
```

| What happened | What to do |
|---|---|
| A new person, or a new machine | Run the setup script there. The key merges by itself; `hub sync` publishes from then on |
| A new PM or admin | Their setup makes their key. Then a current admin or PM runs `usage rekey`, so the older records open for the new reader |
| A private key was lost (a reinstalled machine, a cleared folder) | Run the setup script again: it makes a new key and proposes it as `<machine>-2.pub`. The admin removes the old public key. If the lost key was an admin's or a PM's, another admin or PM runs `usage rekey`. Records that only the lost key could open stay unreadable |
| Someone leaves | The admin removes them from `roles.yaml` and removes their folder in `.hub/keys/`, then runs `usage rekey` |
| A private key may have leaked | Treat it as lost: a new key, the old public key removed, `usage rekey`. The records already published to the leaked key were readable with it |

## Questions

**`hub sync` says "There is no usage key on this machine".** Your setup did not finish making a key, or the key was deleted. Run your setup script again.

**Why does Costs show no per-person view?** It shows to the admin and the PM only, and only records this machine's key can open. After a new key, ask another admin or PM to run `usage rekey`.

**Is the public key secret?** No. It can only encrypt. That is why it lives on `main` for everyone to read.

**Can someone with push access to `hub-state` read or change my usage?** Read it, no: they have no key it is encrypted to. Change it, yes: anyone in the group can push to `hub-state`. That is why the hub shows `hub-state` as a cache and never bases a gate on it.

**What is in a usage record?** The time, the session, the assistant, the model, your role and team, the feature and step when the session named one, the number of messages and the token counts. No prompt, no code, no file content.
