# Hand a task to OpenCode

[OpenCode](https://opencode.ai) is another coding agent, which works with the models of many providers. `jorch delegate` gives it a brief about one
of your repositories, and prints its answer: a review by another model, a question, a trial. OpenCode reads a throwaway copy, and runs commands
there, such as the tests. Nothing comes back from that copy, and the answer gives no right: it blocks nothing, and never stands for the review
that a merge needs.

OpenCode can also [write the code of a plan](#let-opencode-write-the-code-of-a-plan), when you say so at its go. That is the one way by which
code comes back from it.

## What it needs

- **OpenCode**, tried with version 2.5.1, with a login: `opencode auth login` makes one. Another version only gives a `warning:`.
  jorch takes the program alone, as its own installer puts it: one that needs files beside it does not start.
- **bubblewrap**, the command `bwrap`: `sudo apt install bubblewrap`.
- A `jorch.json` on the trunk of the repository, as for a plan.
- [`gitleaks`](https://github.com/gitleaks/gitleaks), for the [look for secrets](#the-look-for-secrets). Without it, the question says that
  nothing was scanned.

## The setting

No repository leaves before you list it. Add the key `opencode` to `config.json`, in the state folder (`~/.local/state/jorch/config.json`), and
keep its other keys:

```json
{
  "opencode": { "model": "openai/gpt-6-luna", "repos": ["greetings"] }
}
```

- `model`: the one that `jorch delegate` asks, unless `--model` names another: `<provider>/<model>`, with `#<variant>` if it has some. `opencode models` lists them.
- `repos`: the repositories that may leave, by the names that `jorch repo list` shows.
- `programs`, optional: what the box of its commands has beside the system and Node, [below](#the-programs-of-a-repository).
- `quota`, optional, `false` by default: `true` has jorch show [your OpenAI quota](#the-openai-quota), for which it sends the login of
  OpenCode to OpenAI. It is not the `quota` at the top of `config.json`.

## The programs of a repository

A command of OpenCode sees the system, Node and the copy. A program installed elsewhere, such as a snap, is not there until you name it:

```json
{
  "opencode": {
    "model": "openai/gpt-6-luna",
    "repos": ["greetings", "models"],
    "programs": {
      "blender": { "run": "/snap/blender/current/blender", "graphics": true, "repos": ["models"] }
    }
  }
}
```

- The key is the name that you read in the questions: letters, digits, `_`, `.` and `-`.
- `run`: the absolute path of the program, a file that can be run. Its folder comes into PATH, after the one of Node and before those of
  the system, so that its command is the name of that file. So two programs of one repository cannot have files of the same name, nor can
  one be called `node`.
- `folder`, optional: what the box has of your machine for it, an absolute path that holds `run`. By default, the folder of `run`.
- `graphics`, optional, `false` by default: `true` gives the box the NVIDIA card.
- `repos`: the repositories that have it, each one listed in `repos` above.

No other key is taken. A path is written without `.`, `..`, `:` nor control character.

The box has `folder`, read only, at the path that you write, also when it is a link, as `/snap/<name>/current` is, which each update of the
snap moves. For a snap, give that path, not `/snap/bin/<program>`, which `which` gives: it is a link to `snap` itself, which does not start
in the box, so it is refused by its name.

`folder` is never `/`, your home folder or a folder above it, a folder in or above the data folder of OpenCode or the state folder of jorch,
or `/proc`, `/dev`, `/tmp`, `/run`, `/etc`, `/review`, `/pictures` or a folder in one of these. A folder of `/usr` is accepted: that is how a program of
the system, which the box has already, gets the card.

**The box is tried first.** jorch starts it once with the programs of the repository, on an empty folder in the place of the copy, and asks
it whether each `run` is there, can be run, and is what the name of its file starts. No program is started. It is `bad-config` when the box
does not start with these programs, with what `bwrap` says, when it does not find a `run` or may not run it, when the name of its file
starts something else there, and when it is not over after 10 seconds. A link on the way of `run` may lead out of what the box has, the
folder of another program may hide it, and `bwrap` cannot mount every folder: one reached by a link of the installation of Node, or by an
absolute one below `/usr`, for instance. Giving the real path usually helps. When the box does not start without any program either, it is
`no-opencode`. What the try does not see: a program that is there and lacks something to start, such as a library or the interpreter of a
script.

The try is made at each call that reads the setting: `jorch delegate`, its follow-ups and the interface of its tab, the question of a go with
a writer, and `jorch task write`. So, for a repository with programs, `jorch delegate` needs `bwrap` without `--send` too.

**What this opens.** The commands of the model can read every file of `folder`, so each may reach its provider: never give a folder that
holds logins or private work. It is the second box alone that has it, for every command of `jorch delegate`, of its follow-ups, tab and
interface, and of `jorch task write`, in the repositories that the program names. The first box, with your logins and the network, has
none. With `"graphics": true`, the box also has the devices of the card, `/dev/nvidia<number>`, `nvidiactl`, `nvidia-modeset` and
`nvidia-uvm`, for every command that it plays: they then speak to the driver of the card, which the box does not isolate. That is why it is
off by default. A card of another maker was not tried.

**You see it before anything leaves**, in one line of what `jorch delegate` shows and asks, and of the question of a go with a writer:

```
Programs in the box: blender (/snap/blender/current, read only, with the NVIDIA card)
```

The setting is read again at each call. After your yes to a go or to a named conversation, a change of `programs` is not asked again: you
alone write `config.json`, which no command of jorch changes, and changing it is your word on what the box has. A first yes to
`jorch delegate` does not hold once that line has changed. These paths are those of your machine: they never go in `jorch.json`, so that no
commit opens the box.

A wrong value, or a box that does not do what is said above, is `bad-config`; a program or a card that is not on this machine is
`no-program`. Both come before the question and before anything is sent. A program that is missing stops only the repositories that it
names; a key of the wrong form stops them all.

## Use it

Write the brief in a file, then look at what would leave:

```sh
jorch delegate --file brief.md
jorch delegate S12 --since dev --file brief.md
```

The first one gives the tip of the trunk. The second one gives the commit of the branch `S12`, with what it changes since it left `dev`, in a file that
the prompt names. A commit is a full id or the name of a branch; `HEAD` is the one of the main checkout, not of a session. `--repo <name>` says which
repository, when jorch cannot tell.

Nothing is sent yet: it shows the repository, the full id of the commit, the number of its files, the range, the model, the line of the
[programs](#the-programs-of-a-repository) if it has some, for a model of `openai/` one line on [your quota](#the-openai-quota) if you have turned it on, one line on the
[secrets](#the-look-for-secrets) and the whole brief. It also
prints the same command with `--send` and full ids, since the trunk moves. In your terminal, this one sends at once. The answer comes on the standard
output, after one line that names the model and the commit. OpenCode has 30 minutes.

In your terminal, and in a follow-up with `--to`, which ask nothing, a brief holds 3,000 characters at most. In a session, the first brief is
in a question, and Claude Code shows 1,990 characters at most: the limit is for the whole question, brief included, with its lines on the
repository, the commit, the model and the secrets. So the brief has room for less. `jorch delegate` refuses a longer one at once, with or
without `--send`, and says how many characters to take off. Where there is a line of the quota, it counts 200 characters of
these, whatever it says, so that the room does not change from one minute to the next; with `--send`, it counts nothing, since the
question has been asked already.

**From a session**, the first command also prints the question to ask you. `--send` is refused (`no-yes`) until you have chosen `Send it`, and only for what
you have read: another commit, range, model, brief or repository is another question, and another result of the look for secrets needs a new
yes. The same yes serves again for the very same thing, after a failure
for example, until you answer otherwise; the yes of a [named conversation](#go-on-with-a-conversation) opens it once. The figures of the
line of the quota may move in between: a yes holds with any line of the quota that jorch writes, and with no other text in its place. A Claude Code session that
jorch did not start sends nothing (`no-session`).

jorch adds a preface to the brief: that this is a throwaway copy without network, how to [show a picture](#show-it-a-picture) and run a command there, the commands of its
[programs](#the-programs-of-a-repository), and to say what was not checked.

## The OpenAI quota

It is off by default: jorch then reads no login, calls no address and shows no line. To turn it on, add `"quota": true` to the key
`opencode`, as in `{ "model": "openai/gpt-6-luna", "repos": ["greetings"], "quota": true }`. The `quota` at the top of `config.json` is
another setting, [the ceiling of the day](getting-started.md#the-ceiling-of-the-day): it turns nothing on here.

Then, for a model of `openai/`, named by the setting or by `--model`, what `jorch delegate` shows without `--send`, and the question of a
session, have one line more, the second one:

```
OpenAI quota, read at 21:07: 19% of the week used; reset Mon 4 Jan at 22:22. 5 hours: 74% used; reset tomorrow at 00:39
```

To read it, jorch takes the login that OpenCode keeps, never changes it, and sends its token and the number of the account to
`https://chatgpt.com/backend-api/wham/usage`, an address of OpenAI that nothing documents. `--send` reads nothing. See
[the OpenAI quota](getting-started.md#the-openai-quota) in the guide, which `jorch eta` shows too. `jorch task write` spends this
quota without showing it, and `jorch gate ask go --writer` does not show it either.

## The look for secrets

Before anything leaves, `gitleaks` reads every file of the commit and, with `--since`, what the diff shows of the files of the base, the
lines that it takes out included. It reads each file as git has recorded it, not as the copy that leaves holds it. Its rules are
`.gitleaks.toml` and `.gitleaksignore` of the trunk, as for a [push](getting-started.md#the-push-of-the-trunk); an exception that names a
commit does not count here, nor does what you have let through for a push. The line of the question is one of these:

```
Secrets: gitleaks found nothing. It skips some files by their name, such as a package-lock.json or a .svg
Secrets: gitleaks found 4, the first 3: config/a.env line 2 (gitlab-pat); ... line 7 of the base (private-key)
Secrets: nothing was scanned: gitleaks is not on this machine: install it
```

When the rules of the trunk cannot be used, those of `gitleaks` itself read, and the line says so.

A finding is named by its file, its line and its rule, never by its text; `of the base` marks one in the content that the diff starts from.
**A finding, or a scan that cannot be made, refuses nothing: you decide on the question.** In your terminal, `--send` sends at once, whatever
the line would say: run the command without it first.

A follow-up has no question. It is refused when what would leave has a finding that the first turn did not have (`secret`), when it cannot be
scanned while the first turn was (`not-scanned`), or when the `.gitleaks.toml` of the trunk cannot be used while it could at the first turn
(`not-scanned` too): open another conversation, whose question shows it. A first turn made while the trunk had no `.gitleaks.toml` counts as
one whose rules could be used; one that was read without the rules of the trunk, or not scanned at all, holds no follow-up back for them.
A finding is the same when its file, its rule, its line and the content of that file are: once a file with a finding has changed, it is
asked again. A conversation that an older version of jorch has opened counts as scanned, with nothing found, and by the rules of the trunk.

What is not looked at: what the preparation of the commit adds to the copy (its dependencies, the files that it makes, its submodules);
what the checkout of your repository changes in it, by a filter of git, such as the decryption of git-crypt, or by `git replace`; the
files that the rules of the scanner leave out by their name, such as a `package-lock.json`, a `.bin`, a `.svg`, a `.pdf` or a `node_modules/`
folder; a text in UTF-16; what a file of Git LFS holds, which the copy may get; and a secret of a form that the scanner does not know.

## Go on with a conversation

Give the first brief a name, by the rule of `jorch frame` (`OC-REVIEW`), and you can send what follows to a conversation that remembers it:
"this is corrected, look again".

```sh
jorch delegate S12 --name OC-REVIEW --file brief.md --send
jorch delegate S12 --to OC-REVIEW --file again.md --send
```

A follow-up is played on a fresh copy of the commit that you give, by default the one of the turn before, with `--since` as in the first one. It keeps the
repository and the model of the conversation, so it takes neither `--repo` nor `--model`. Without `--send`, it shows what would leave. Each brief
has the limits of the first one. One with a new [secret](#the-look-for-secrets) is refused.

**One yes is for the whole conversation.** The question of the first brief says its name and that up to 5 follow-ups go, each with its own brief and
commit, in the same repository and with the same model, without another question. Only the session that got the yes sends them, or you in a terminal; a
conversation that you have opened takes no follow-up of a session. Each follow-up reads the yes again: your latest answer to that question, and the
list of the setting, still count. The sixth is refused (`follow-ups-spent`): only a new yes opens another conversation. A gate opens one, once
OpenCode has answered, and never a second one, also after `--forget`.

One turn is played at a time in a conversation (`busy`). A turn that fails counts as a follow-up only if OpenCode has answered.

A name stays taken (`name-taken`) until the conversation is forgotten, however many follow-ups it has left:

```sh
jorch delegate --forget OC-REVIEW
```

The session that opened it does that, or you, once no turn is played and no tab is open. It keeps only the number of the gate, as used.

**A conversation is no session of jorch**: no address, no slot, no report, no closure, and nothing in the registry but the gate. What names it is a
file of the state folder, `delegate/<NAME>.json`, mode 600: the id of the conversation of OpenCode, the repository, the model, the commit, the session,
the gate, the follow-ups sent, the first question, with its subject, by which the yes is read again, what the look for secrets of the first
turn found (file, rule, line and git id of the content, never a text) and whether the rules of the trunk could be used, and the process
that plays a turn. OpenCode keeps
the conversation itself, in its data folder, which `--forget` does not touch.

## Watch it in a tab

```sh
jorch delegate S12 --name OC-REVIEW --file brief.md --send --window
```

`--window`, with `--name` and `--send`, opens a tab `OC <NAME>` beside those of the sessions, in a systemd scope of its own: closing the session that
opened it does not stop it. It has the [limit of memory](getting-started.md#the-memory-of-the-sessions) of a session, and may end with
a command that goes over it. It needs tmux and a systemd user manager. The tab shows the work as it goes, then the answer, and waits.
The command prints the answer as without a tab; when the tab is closed, or does not start, it is refused (`opencode-failed`). Killed, the
command leaves the tab at work.

The same `--to` serves with a tab or without: while the tab is open, a follow-up is played there, in sight.

- **Enter** opens the conversation in the interface of OpenCode, in the same two boxes, on a copy of the commit of the last answer, and you write
  there. Until you quit it, a follow-up is refused (`human-writes`). What you write there counts as no follow-up, and the copy goes when you quit.
- **q** closes the tab. The conversation stays.

The first box of the interface has no file of the repository either: nothing that you open there shows or runs one. Its commands are played in the
second box, on the copy. It alone goes without the option `--new-session` of `bwrap`, so that it is drawn again when the window changes size, but only
where `/proc/sys/dev/tty/legacy_tiocsti` holds 0: the system then keeps a program from pushing keys into your terminal by itself. Elsewhere it
keeps the option, and keeps the size that it had when it was opened.

## Let OpenCode write the code of a plan

Claude leads the run as ever, and reviews the work. OpenCode writes it, with the model that you choose. The controls before a merge do not
change: a green check, a test that ran and a review of that very commit.

It needs what [`jorch delegate` needs](#what-it-needs), but for `gitleaks`; git 2.41 or later, where the rest of jorch takes 2.38; an
identity of git for the commit; and the repository in [the setting](#the-setting). The `model` of the setting is not used here: each go
names its own.

### The go

Say to the orchestrator that OpenCode writes a plan, or name the model. Or ask it yourself from the orchestrator:

```sh
jorch gate ask go docs/plans/my-plan.md --writer openai/gpt-6-luna
```

`--writer <provider/model[#variant]>` is for a plan or a brief, never for a talk or a framing, and goes without `--tier` and `--effort`: the
variant says the effort. The text of a plan never names a writer. The question says, in place of the level:

```
Writes the work: OpenCode, with openai/gpt-6-luna. The plan, all the files of greetings at its commit, what the run asks to correct and the output of a red check leave for this provider. Claude leads and reviews.
```

Just under it, when the repository has some, the line of its [programs](#the-programs-of-a-repository). The text of a go announced in
writing holds it too.

It is refused before you see it for a repository that is not listed (`not-listed`), and for a model that `opencode models` does not list
(`unknown-model`). A variant is listed nowhere: a wrong one shows at the first call, as a cut.

The last go given on the text of the plan counts whole: one without `--writer` gives the work back to Claude, also during a run.

### What leaves

Your yes to the go is the yes to send: no other question is asked. Each call sends to the provider of the model the authorized text of the
plan, what the run asks to correct, the output of a red check for a second try, and, through the commands and the
[pictures](#show-it-a-picture) of OpenCode, any file of the repository at the commit of the run, prepared as `jorch.json` says, and any file of the folder of a
[program](#the-programs-of-a-repository). No look for secrets is made on them. jorch looks for a few known
forms in the text of the run, and hides them in the output of a red.

### What a call does

The run types `jorch task write`, with `--file <text>` to say what to correct. OpenCode works in a copy of the head of the run, in the two
boxes [described below](#what-opencode-can-do), for 2 hours at most. What it has changed there comes back as one commit on the branch of the
run, named after the title of the plan: `Written by <model> with OpenCode, for <session>.` The first word of the answer is `written`, `cut` or
`nothing`, and the last line says what is next.

What git ignores, a `.gitattributes`, a `.git`, a file over 20 MiB and a file that a filter or a line end of git would convert stay out: the
answer names them. It does not see your files that are not committed. A try has one conversation, which corrections go on in; a second try
begins another one, which is given what was red.

### What the box lacks

No network, no login, no history of git, no tmux and no systemd, and no program beside the system and Node but
[those that you name](#the-programs-of-a-repository). A new dependency cannot be installed: the preparation of the commit of the
run is what there is. A test that needs one of these fails there. It takes no turn among the heavy commands, so it is told to play only the
tests close to its change. The check then plays the code that it has written with your rights, outside any box, as it does with the code of
Claude.

### A cut

A call that ends early, on a quota, a network or the 2 hours, is a cut: what was written comes back. A call that was killed is one too, but
brings nothing back. The run calls once more, and jorch sends the text of `--file` again when it gives no other. At the second cut of a try
it asks you: Claude finishes (`jorch task write --over`, which calls nobody), wait for OpenCode, or stop. A cut is no failed try.

### When it is refused

Before anything is sent: `not-listed`, `bad-config`, `no-program`, `no-writer`, `nothing-to-say`, `prompt-too-long`, `secret` (of the text of `--file`), `no-opencode`,
`opencode-rights`, `prepare-failed`, `dirty-worktree`, `task-not-running`, `in-progress`, `converted-files` (`core.autocrlf` is true, or a setting of attributes leads into the
worktree), `git-too-old` and `no-identity`.

After the work, when the commit is made and the branch cannot take it: `head-moved`, `dirty-worktree` and `merge-failed` name that commit.
The call counts as `written`: commit what is in the worktree and merge that commit, never call again for it. After `merge-failed`, find the
cause first: a plain `git merge` may delete an ignored file, such as a `.env`, that this refusal has protected. `git merge --ff-only
--no-overwrite-ignore` keeps it. `attributes-changed` makes no commit.

### To judge afterwards

After five plans delivered this way, at the earliest, a talk or a framing compares them with the runs closed before, of a like estimate. Five
say a tendency, not a proof.

| What | Where to read it |
| --- | --- |
| Claude, per run | the registry, `session.cost`: `jorch cost` shows the last ten only |
| Claude, by role | the transcripts |
| used against estimated, in dollars | the same, and the text of each plan |
| from the launch to the report | the registry, the event `launch` and the last `report` |
| runs with a failed try | the registry, `task` |
| runs with a critical or major finding | the reviews that each session keeps |
| calls cut, or finished by Claude | `task-written`, and the gates `writer-stops-<n>` |
| OpenCode | `task-written`: minutes, tokens, dollars; the share of the quota of OpenAI is not there: [`jorch eta`](getting-started.md#the-openai-quota) shows what is used now, if you have turned it on |

How to read it:

- It is worth going on if Claude costs clearly less for each estimated dollar, about a third at least, with no more failed tries and serious
  findings than before. If reviews and corrections eat what the writers save, it is not.
- OpenCode should lead only if writing goes well, and if what is left to save is in the part of the lead. Below a fifth of the cost, it does
  not pay for a second set of hooks, gates and closures.
- Many cuts by quota argue for another model, not for another lead.

## What OpenCode can do

It runs in a first box, with its program, its data folder, which holds your logins, the network, and an empty working folder. Your files are not there, nor
your environment, nor your own settings, agents and plugins of OpenCode.

It has two tools, the shell and [`look`](#show-it-a-picture), and each command is played in a second box: the copy, which it may change, the
system and Node, the [programs](#the-programs-of-a-repository) of the repository, an empty temporary folder, and the folder `/pictures`. There
is no network there, no login, and nothing of the first box. The copy is a commit prepared as `jorch.json` says, in a git repository of its own, of
one commit. All of it, `/pictures` included, is removed at the end of the turn, or of the interface.

Before anything leaves, jorch asks OpenCode what each of its agents may do, and refuses (`opencode-rights`) when one may do more than that.

## Show it a picture

The shell gives text. With the tool `look`, which the model calls `jorch_look`, it also sees a picture: it renders one, looks at it in the same
turn, and corrects. It works in `jorch delegate`, its follow-ups, tab and interface, and in `jorch task write`, with no setting. The preface
names it.

`jorch_look` takes one parameter, `path`: from the root of the copy, or absolute in the box. It shows a PNG, JPEG, WebP or GIF file of 5 MiB at
most, told by its first bytes and not by its name. Anything else gives the model an error in words, and its turn goes on: no such file, a folder,
another kind of file, a larger one, a picture that is cut short, such as one that is still being written, and a pipe or a device that gives nothing
for 10 seconds or never ends.

The file is read in the second box, as by a command of the shell: the first box still has no file of the copy, and a link shows only what the
second box has. No tool of OpenCode reads a file in the first box.

Each command has a `/tmp` of its own, so a picture drawn there is gone at the next call. `/pictures` is a folder of the second box for the
pictures that are only to be looked at: empty at the start of a turn, it lasts from one command to the next, until the turn or the interface ends.
Nothing of it comes back in the commit of `jorch task write`, as a picture written in the copy would.

**A picture that is shown leaves for the provider of the model**, as any file of the copy may: no look for secrets reads it, and jorch keeps no
copy of it. A model that takes no picture is told so by OpenCode, and its turn goes on.

## What to know

- **The whole commit and the diff may reach the provider of the model**, the files of the folders of its
  [programs](#the-programs-of-a-repository), and the [pictures](#show-it-a-picture) that it draws and looks at. The [look for secrets](#the-look-for-secrets) does not read all of the copy, nor those folders,
  and stops nothing on a first turn. In the brief, jorch refuses a few known forms.
- **The commit is prepared before any box**, by the `prepare` of `jorch.json`: it runs with your rights and with the network, the scripts of its dependencies
  included. Hand over no commit that you would not check with jorch.
- **The yes is as strong as the other gates of jorch**: they stop mistakes, not malice. An instruction that blocks `push` does not hold it back.
- **A tool installed in your home folder is not there**, Node and the [programs](#the-programs-of-a-repository) that you name apart. Node comes without `npm` when it is installed right in a folder such as `~/.local`,
  which holds much more.
- **A test that needs the network, tmux or systemd fails there.** So does a git command that needs the history.
- **Dependencies that share their files with a cache**, as pnpm makes them, are those of the cache: a command that changes one changes it there too.
- **OpenCode keeps the conversation** in its data folder, archived. jorch keeps no copy of the answer: what a tab gives to the command that waits is a
  file that goes once read, or with the next call.
- **It takes no turn** among the [heavy commands](getting-started.md#heavy-commands-take-turns), whatever OpenCode runs.
- **A call that is killed**, or a tab that is closed, stops both boxes. A call that waits for a tab is the exception: the tab goes on. The copy goes at
  the next check, merge or call; a small folder `/tmp/jorch-*` stays until the system cleans `/tmp`.

## MCP servers

The only MCP server that OpenCode has here is the one of jorch, for [`jorch_look`](#show-it-a-picture). No other one is given to it, and a right
to a tool of another name is refused (`opencode-rights`).

- A program first: most of what an MCP server does, a command of the box does.
- An MCP server that needs neither the network nor a login could run in the second box, named one by one in the setting as a program is.
  jorch does not do it yet: it waits for a real need.
- One that holds a login or reaches a service stays out: Claude reads there, and puts the text in the brief.
- Never the MCP servers of your own settings: the first box does not have them. The one of Blender drives an open Blender, with your rights
  and outside the box: not that one.

## When it is refused

| Refusal | What to do |
| --- | --- |
| `not-listed` | list the repository in the setting, if it may leave |
| `bad-config` | correct the key `opencode` of `config.json`, as the reason says |
| `no-program` | install the program or the card that the reason names, or take the program or `graphics` out of the setting |
| `brief-too-long` | shorten the brief; in a session, the limit of a first turn is for the whole question, brief included |
| `secret` | a brief: take the secret out; a follow-up: open another conversation, whose question shows what was found |
| `not-scanned` | open another conversation, or see that `gitleaks` works, or that the `.gitleaks.toml` of the trunk can be used, and send it again |
| `unknown-commit`, `no-merge-base` | name a commit of that repository, and one that shares its history with it for `--since` |
| `no-yes` | run the command without `--send`, and ask the question that it gives; for a follow-up, only the session that got the yes sends it |
| `name-taken` | go on with `--to`, or give another name; `q` closes a tab of that name that is still open |
| `no-conversation` | no conversation has this name: open one with `--name` |
| `follow-ups-spent` | open another conversation, under another name, or forget this one and ask a new yes |
| `busy` | wait for the end of the turn; before `--forget`, close the tab with `q` |
| `human-writes` | wait until the human has quit the interface in the tab |
| `human-only` | only the session that opened the conversation, or you, forgets it |
| `bad-conversation` | the file of the conversation is damaged: forget it from a terminal |
| `no-window` | see that tmux works |
| `no-session` | send it from a terminal |
| `no-folder` | the session has lost its folder: `jorch resume` it |
| `no-opencode` | install what is missing, see that `bwrap` can start a box, or sign in: `opencode auth login` |
| `opencode-rights` | nothing was sent: this version of OpenCode does not give up its tools as jorch asks |
| `opencode-failed` | read the end of what OpenCode has written, then send it again; for a tab that closed or never started, see that `systemd-run --user` works |
| `no-copy`, `prepare-failed` | see what the preparation does to the checkout |
