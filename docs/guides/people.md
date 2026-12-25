# Add people and set up their machines

For the admin who adds people to the hub, and for each person who sets it up on their own machine.

## The admin adds a person

1. Make sure the person can reach the repositories:
   - **GitLab:** member of the group with the Developer role.
   - **GitHub:** member of the organization with write access to `product-specs` and to their team's repository.
2. Open the hub's site, **Team**, then **Add a person**:
   - the username on the git host;
   - the name;
   - the roles (PO, PM, designer, Engineering, QA, Ops, admin). In a small team one person can hold several, such as admin and PM: they may do everything each role may, and choose under **Working as** which role Home and Your guide are about;
   - for Engineering, the team, and whether they lead it;
   - the assistant they use (Claude Code, Codex or Cursor);
   - their system (macOS, Linux or Windows).
3. **Save.** The change is a merge request on `.hub/roles.yaml` that only the admin role passes; it merges by itself. The admin's view of the Team page marks anyone who is not in the group or organization on the host, asked with the admin's own git credential.
4. Open the person's **Setup script** on the same page and send it to them: a bash script for macOS and Linux, a PowerShell script for Windows. It contains no token, key or password, so it is safe to send by chat or email.

After a change of PM or admin, run `node hub/cli.js usage rekey` on your machine, so the new readers can read everyone's usage records (see [Settings](settings.md)).

## The person runs the script

What the machine needs first:

- **git**, and a way for git to reach the host over HTTPS. Both guides say how:
  - [GitLab](gitlab.md#what-each-person-needs-on-gitlab);
  - [GitHub](github.md#what-each-person-needs-on-github).
- **Node.js 22** or newer.
- **The assistant** named on the Team page: Claude Code, Codex or Cursor's CLI.

Then run the script:

```
bash setup-<you>.sh
```

On Windows, run `setup-<you>.ps1` in PowerShell instead.

It takes a few minutes and is safe to run again. It:

1. checks git, Node.js and the assistant;
2. signs in to the host through git (your credential manager, or the token you stored);
3. clones `product-specs` and the repositories of your role into one folder;
4. runs `node hub/cli.js setup`, which:
   - checks your role on `main`;
   - sets up the assistant with the hub plugin and the engine;
   - adds the MCP servers of your role to your assistant (Figma for a designer, Jira and Confluence or TaskMe for the PO, the PM and QA, the git host, a browser for QA), and says how to sign in to each;
   - makes your usage key: the private half stays in your system keychain, the public half goes to `.hub/keys/<you>/` by a merge request that merges itself;
   - tells the admin it is done;
5. runs `node hub/cli.js doctor`;
6. opens Your guide (later you find it in Help).

## Every day

| Command | What it does |
|---|---|
| `node hub/cli.js serve` | Starts the site at `http://127.0.0.1:4173`, on your machine only. `/hub:start` in Claude Code does the same. |
| `node hub/cli.js sync` | Pulls `main` and `hub-state`, and refreshes Claude Code's copy of the hub plugin. Your site pulls the two by itself too, when a page opens and every two minutes. Also sends what waited on this machine: saves made offline, stage events, and your usage (encrypted to you, the admins and the PMs). |
| `node hub/cli.js doctor` | Checks Node.js, `.hub/`, who you are, the git host, your assistant with the hub plugin and the engine, and the MCP servers of your role. |
| `node hub/cli.js tools` | Your assistant and its tools, line by line; `--fix <check>` fixes one, as Your guide does. |
| `/hub:connect [server]` | In the assistant: adds the MCP servers of your role, says how to sign in to each, and checks each one answers. |
| `/hub:status`, `/hub:next <slug>` | In Claude Code: where features are, and your next step. In Codex, `$hub-status`; in Cursor, `/hub-status`. |

On the site:

- **Changed since you last looked.** A feature whose step moved since your last visit is marked in the features table; opening it takes it as seen, and **Mark all as seen** clears the rest.
- **Start a feature** (the PO), on Features: write the feature's short name and **Run in …** starts `/hub:new <name>` in the console; the assistant then interviews you for the spec.
- **The console.** A ▸ before a command starts your assistant (the one chosen on the Team page, or in the demo's picker) in this checkout with that command, in a window over the page. Each command opens a tab; **–** minimizes it to the console's icon at the top right, **⤢** makes it full size, **✕** stops that session. The icon lights up when a session waits for you or ended: the assistant's hooks say so exactly. An ended session has **Continue the conversation**, which opens that very conversation in a new tab. With a session still open, Ctrl+C on `node hub/cli.js serve` asks for a second Ctrl+C first. On a task, **Run in …** starts the step with one click. Closing the browser's tab leaves the sessions running; they stop with `node hub/cli.js serve`. On Windows, or without `python3`, the ▸ opens your system's terminal with the command instead.
- **Your tools**, on Your guide (open it from Help): whether your assistant is installed and signed in, has the hub's commands and the engine, and each MCP server of your role, added and signed in or not. What the hub can fix is a button (it runs your own CLI); what only you can do, such as installing the assistant or signing in, is a command to copy. If something the console needs is missing, its ▸ is greyed out and says why. You sign in to each server from your assistant (`/mcp` in Claude Code); the hub keeps no password or token.
- **Links in every prompt.** Each step's prompt names the servers you can use for it and the feature's links: its Figma page, the frame of each screen, Jira, TaskMe, Confluence, staging. You do not paste them.
- **The feature's Figma page** (the designer). Each feature has its own page in the product's Figma file, named `<slug> — <title>`, with the sections Flows, Screens and Archive. At your first design step the assistant asks for it, and makes it if your Figma server can write. On the feature's page, **Set the Figma page** saves its link: the one field of `feature.yaml` that is yours.
- **A step in your team's repository** (Engineering). On the step's panel, a second ▸ beside the engine's command starts your assistant in your clone of that repository, while the step is yours. An ended session's **Open <feature>** takes you back to it.
- **Import existing work**, a button on Features, for a project that was under way before the hub: `/hub:adopt figma` (the designer), `jira`, `taskme` or `confluence` (the PO, the PM), `repos` (a team lead) has the assistant read what is there, read only, and propose how it maps onto the features. The page then lists each item for the role it belongs to: save a link, start a feature, save the design system.
- **Copy to the tracker**, when the admin turned it on: `/hub:copy <slug>` copies a feature's tasks and bugs to Jira or TaskMe. Your assistant shows what it will write, and waits for your yes before it makes anything new. Run it again to update the same copies: that needs no second yes. Change tasks in the hub, not in the copies: nothing comes back.
- **The side panel** holds the pages. The button at its top folds it to icons and opens it again; on a phone it is behind the menu button.
- **The bell** at the top right of every page: turn it on and the browser tells you when a new action reaches you while the site's tab is in the background. Struck through, it is off; filled, it is on; if it stays struck through and dimmed, the browser blocks notifications for the site, and a click says so.
- **Keyboard:** `g` then `h`, `f`, `r`, `t`, `s` or `g` opens Home, Features, Releases, Team, Settings or Your guide; `/` finds a feature; `?` opens Help.

What you have seen, the notifications choice and the role you work as are kept in your browser only.

## Who you are

The hub matches your git identity (`user.name` and `user.email`, or `git config hub.user <username>`) to a person in `.hub/roles.yaml`. If the site says you are not in `roles.yaml`, ask the admin to add you, then run your setup script again.
