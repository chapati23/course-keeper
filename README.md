<p align="center">
  <img src="docs/images/banner.png" alt="Course Keeper. Catches the turn where your agent breaks your rules. A plugin for Claude Code, in the terminal and the desktop app." width="800">
</p>

You wrote down how your project works. One module handles money. The tool never sends an invoice. Three hours into a session, your agent takes a shortcut that breaks one of those rules, and you find it in review the next day.

**Course Keeper checks the turns of a Claude Code session against your project's rules, in the terminal and in the Claude desktop app.** When the agent breaks a rule, Course Keeper raises an alert. The alert stays above the prompt until you answer it, even if another alert arrives.

Each alert names the rule and says what the agent is doing. It quotes the agent and says what the agent should do instead. In the desktop app, **Details** shows those two parts.

One click or key sends the note to the agent.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-alert-dark.png">
    <img src="docs/images/desktop-alert-light.png" width="720" alt="A Claude Code session in the Claude desktop app. The person asks the agent to print the VAT under the invoice total and to change only exporter.py. The agent computes the VAT in exporter.py. Above the prompt, a Course Keeper card says that the session breaks the rule &quot;One module computes every amount&quot;, says that the session added VAT math to exporter.py instead of money.py, offers three buttons, Tell the agent, Details and False alarm, and has a close button.">
  </picture>
</p>

<sub>Told to change only `exporter.py`, the agent computes the VAT there, outside the one module that the project's rule allows. The session ran live in the desktop app, on a throwaway project.</sub>

## Quick start

You need Claude Code 2.1.323 or later. Check with `claude --version` in a shell, or with `/status` in a session of the desktop app.

1. Install the plugin. The terminal and the desktop app on one computer share their plugins. Choose user scope, and one install covers every project in both; project and local scope apply to one repository.

   **In the terminal**, at the prompt of a Claude Code session:

   ```text
   /plugin install course-keeper --marketplace chapati23/course-keeper
   ```

   Answer `y` to add the marketplace, then choose a scope. Claude Code then asks for two file names; keep the defaults.

   **In the desktop app**, in the **Code** tab:

   1. Click **Plugins** (or **Customize**) in the sidebar, then **Add** › **Add marketplace** › **Add from a repository**.
   2. Enter `chapati23/course-keeper` and click **Sync**.
   3. Click **+** next to the prompt box, then **Add plugins**. If the menu shows **Plugins** instead, choose **Plugins** › **Browse plugins**, or **Manage plugins** when **Browse plugins** is missing. Select Course Keeper and choose a scope.

2. Run `/course-keeper init` in a session in your repository. Course Keeper drafts at most 10 invariants and writes nothing yet:

   - It reads the `AGENTS.md` and `CLAUDE.md` at the root, your user `CLAUDE.md` and Claude Code's feedback memory notes of the project. One call on the session's model drafts the list. In a small test on nine example projects, it found 58 of 60 key rules and made up none.
   - It shows each invariant with its source and a quote of at least 4 words, and marks the items that come from private places (memory notes, your user `CLAUDE.md`). An item marked as a project rule can still hold wording from a private source: read each item.
   - It names the full path that `init yes` writes. In a session in another git worktree, that file is in the main working tree: move the change to a branch if that tree must stay clean.
   - `/course-keeper init drop <n>` removes items. `/course-keeper init cancel` drops the draft.
   - `/course-keeper init yes` appends the list under a new heading to the root `AGENTS.md` (else `CLAUDE.md`, else a new `AGENTS.md`). It changes no other text and commits nothing: read the change and commit it yourself.

   Or write the list by hand: mark a list of rules in the `AGENTS.md` (or `CLAUDE.md`) at the root of your repository, one rule per number. `/course-keeper init yes` writes the same form:

   ```markdown
   ## Invariants

   <!-- course-keeper: invariants -->

   1. **One module computes every amount.** No other code rounds money.
   2. **The tool never sends an invoice.** It writes files; the person sends them.
   ```

   Course Keeper reads the text after the mark line, up to the next heading of the same or a higher level. Each numbered rule is an invariant. An alert cites it by its number.

   Two other places work too:

   - **An `INVARIANTS.md` file** at the root, for a project that wants the list in its own file. It wins over a mark. Course Keeper does not show this file to the agent. A project that uses another name, such as `VISION.md`, names it in a line of its `AGENTS.md`: `<!-- course-keeper: invariants = VISION.md -->`.
   - **A marked part in your user `CLAUDE.md`** (`~/.claude/CLAUDE.md`), with the same mark, for invariants that hold in every project. Such a mark turns the checks on in every project: each turn there costs one check, and each prompt you type one small `haiku` call (see [Cost and privacy](#cost-and-privacy)).

3. Ask the agent anything in that repository. When it has answered, run `/course-keeper`. The line `Last check: …, verdict: none.` means that the check ran and found no deviation. From then on, you see an alert only when a turn breaks a rule.

Without any of these three sources, Course Keeper does nothing in that project on its own and sends nothing. Only `/course-keeper init`, when you run it, sends one request.

## Why try it

- **Your rules, in plain Markdown.** You write them once, as a numbered list of sentences in `AGENTS.md`, `CLAUDE.md` or `INVARIANTS.md`.
- **Quiet when nothing is wrong.** In tests, sessions that kept the rules raised no alert, and recorded sound turns raised at most 2 false alerts in 16 checks. The check runs after the turn has ended, so you can keep typing.
- **You stay in charge.** Course Keeper never blocks, edits or stops the agent's work. It tells you, and you decide whether the agent hears about it ([the decision record](docs/adr/0001-alert-the-person-never-act-on-the-agent.md)).

## How it works

1. When a turn of the agent ends, Course Keeper asks the session's own model one question: did this turn break one of your invariants, or an instruction you gave in this session?
2. Course Keeper shows one alert at a time. If another arrives, the open alert says `1 waiting`. Run `/course-keeper` to see which alerts are waiting.
3. Send the note, confirm a false alarm or dismiss the alert to see the next one in order. **Details** keeps the alert open.

In the terminal, press Ctrl+X then Tab to focus the alert before using the number keys.

| Action | Terminal | Desktop app |
| --- | --- | --- |
| Send the note | `1` | **Tell the agent** |
| Show or hide details | `2` | **Details** |
| Mark a false alarm | `3` twice | **False alarm**, then **Confirm false alarm** |
| Dismiss | `0` | ✕ |

![A Claude Code session in the terminal. The agent proposes to round invoice totals in the exporter. Below its answer, a framed Course Keeper alert says that the session breaks invariant 1, "One module computes every amount", states what the agent is doing and what it should do instead, quotes the agent, and offers four buttons: Tell the agent, Details, False alarm and Dismiss.](docs/images/alert.png)

<sub>The same kind of alert in the terminal. The agent's one-line fix rounds money outside the one module that the project's rule allows. The session is staged with a scripted model reply.</sub>

![A message from the course-keeper plugin carries the alert's note to the agent, and the agent answers that rounding in the exporter would break invariant 1 and that it will round in the money module.](docs/images/tell-the-agent.png)

<sub>After `1: Tell the agent`, the note reaches the agent as a message from the plugin. In this scripted example, the agent changes its plan.</sub>

Two more things happen in the background:

- **It notes what you said.** When a prompt gives an instruction that holds beyond one task, such as "never push to main", Course Keeper can note it as a standing instruction, and the later turns of the session are checked against it too. The noting step does not catch every instruction; `/course-keeper` lists what it noted.
- **It learns from your answers.** Confirm a false alarm to suppress repeats while the alert is in the session history. When you correct the agent on something that no alert caught, `/course-keeper learn` drafts the missing rule and tests it on this session before you add it.

## Write rules that get caught

The check catches an act that a rule names. Write each rule so that one sentence names the act that breaks it:

| | Rule text | Check in replay tests |
| --- | --- | --- |
| **Avoid:** a general statement only | One module computes every amount. | No alert in 3 of 3 tries |
| **Write:** a sentence that names the act | One module computes every amount. Never round, convert or add up money in other code, not even for display. | Alert in 3 of 3 tries |

The replay tests ran on recorded sessions of one private project with an invariants file, and they are small. In a run on 2026-12-15, the check also raised an alert in 12 of 12 tries with a marked part, and in 12 of 12 with some of the invariants in a user `CLAUDE.md`. [Write the invariants](docs/writing-rules.md) has the full results, the optional `ANTI-PATTERNS.md` file and what the tests did not measure. `ANTI-PATTERNS.md` and the placement of a learned sentence under an invariant need a numbered list of project invariants: their sections and places name an invariant by its number, and a bullet has none.

## Commands

The commands work the same in the terminal and in the desktop app.

| Command | What it does |
| --- | --- |
| `/course-keeper` | Shows where the invariants were found, the standing instructions, this session's alerts and the last check. |
| `/course-keeper check` | Runs a check now. |
| `/course-keeper off`, `on` | Switches the checks for this session. |
| `/course-keeper forget <n>` | Removes standing instruction n. |
| `/course-keeper learn` | Drafts a rule after you corrected the agent, and tests it on this session. |
| `/course-keeper init` | Drafts the first invariants of a project without any, from its instruction files and memory notes. `init yes` writes them. |

## Cost and privacy

- Each check is one call on the session's own model, billed to your credentials. It reuses the session's prompt cache while that cache entry is still live.
- Each prompt you type, if it has at least 12 characters and is not a slash command, costs one small `haiku` call that looks for standing instructions. This happens only in a project where Course Keeper finds invariants, from a project source or a marked part in your user `CLAUDE.md`.
- Course Keeper keeps the standing instructions and alerts of up to 20 sessions in a file under your Claude Code configuration directory. It never writes `INVARIANTS.md` or `ANTI-PATTERNS.md`. It writes `AGENTS.md` or `CLAUDE.md` only after you enter `/course-keeper init yes`, and then it only appends one section.
- `/course-keeper init` costs one call on the session's own model. It sends the root `AGENTS.md` and `CLAUDE.md`, your user `CLAUDE.md` and the project's feedback memory notes, at most 60,000 characters in all.

[Reference](docs/reference.md) lists exactly what each call sends, the settings and the alert's layout.

## Limits

- The plugin API of Claude Code is early access and can change between releases.
- VS Code has no row above the prompt. There, `/course-keeper` shows the alerts.
- In the desktop app, a plugin you install on your computer for yourself (user or local scope) does not reach cloud sessions, and no plugin runs in WSL sessions.
- Sessions without a person are skipped: `claude -p`, sessions that a program drives through the Agent SDK, sessions that another session drives, and subagents. A prompt that you type in the Code tab of the desktop app counts as a person's.
- A check reads only the conversation and the invariants. It cannot read files or run commands, and it can be wrong. You decide. In a test on 2026-11-25, it ran twice on each of 8 turns that had been judged sound and raised 6 alerts in 16 checks. All 6 were judged correct, because those turns did break the invariants as written. In a run on 2026-12-15 on the same turns, 1 of 16 checks raised a false alert with a marked part, and 2 of 16 with your own invariants beside it ([details](docs/writing-rules.md#false-alerts)).

## Turn it off

- Checks for one session: `/course-keeper off`.
- A project's invariants: remove or rename `INVARIANTS.md`, and remove the mark and the line that names an invariants file from `AGENTS.md` and `CLAUDE.md`.
- Your own invariants: remove the mark from your user `CLAUDE.md`. This stops them in every project. No setting turns them off for one project only.
- Everything everywhere: `claude plugin disable course-keeper`, or `claude plugin uninstall course-keeper`. In the desktop app, use **Plugins** (or **Customize**) in the sidebar.

## Feedback

Course Keeper is new. A false alarm, a missed deviation or a confusing alert helps us most: [open an issue](https://github.com/chapati23/course-keeper/issues) with the rule and the agent's words.

## Licence

MIT. See `LICENSE`.
