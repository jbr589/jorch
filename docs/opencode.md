# Hand a task to OpenCode

[OpenCode](https://opencode.ai) is another coding agent, which works with the models of many providers. `jorch delegate` gives it a brief about one
of your repositories, and prints its answer: a review by another model, a question, a trial. OpenCode reads a throwaway copy, and runs commands
there, such as the tests. Nothing comes back from that copy, and the answer gives no right: it blocks nothing, and never stands for the review
that a merge needs.

## What it needs

- **OpenCode**, tried with version 2.5.1, with a login: `opencode auth login` makes one. Another version only gives a `warning:`.
  jorch takes the program alone, as its own installer puts it: one that needs files beside it does not start.
- **bubblewrap**, the command `bwrap`: `sudo apt install bubblewrap`.
- A `jorch.json` on the trunk of the repository, as for a plan.

## The setting

No repository leaves before you list it. Add the key `opencode` to `config.json`, in the state folder (`~/.local/state/jorch/config.json`), and
keep its other keys:

```json
{
  "opencode": { "model": "openai/gpt-6-luna", "repos": ["greetings"] }
}
```

- `model`: the one that is asked, unless `--model` names another: `<provider>/<model>`, with `#<variant>` if it has some. `opencode models` lists them.
- `repos`: the repositories that may leave, by the names that `jorch repo list` shows.

## Use it

Write the brief in a file, 3,000 characters at most, then look at what would leave:

```sh
jorch delegate --file brief.md
jorch delegate S12 --since dev --file brief.md
```

The first one gives the tip of the trunk. The second one gives the commit of the branch `S12`, with what it changes since it left `dev`, in a file that
the prompt names. A commit is a full id or the name of a branch; `HEAD` is the one of the main checkout, not of a session. `--repo <name>` says which
repository, when jorch cannot tell.

Nothing is sent yet: it shows the repository, the full id of the commit, the number of its files, the range, the model and the whole brief. It also
prints the same command with `--send` and full ids, since the trunk moves. In your terminal, this one sends at once. The answer comes on the standard
output, after one line that names the model and the commit. OpenCode has 30 minutes.

**From a session**, the first command also prints the question to ask you. `--send` is refused (`no-yes`) until you have chosen `Send it`, and only for what
you have read: another commit, range, model, brief or repository is another question. The same yes serves again for the very same thing, after a failure
for example, until you answer otherwise. A Claude Code session that jorch did not start sends nothing (`no-session`).

jorch adds a preface to the brief: that this is a throwaway copy without network, how to run a command there, and to say what was not checked.

## What OpenCode can do

It runs in a first box, with its program, its data folder, which holds your logins, the network, and an empty working folder. Your files are not there, nor
your environment, nor your own settings, agents and plugins of OpenCode.

Its only tool is the shell, and each command is played in a second box: the copy, which it may change, the system and Node, and an empty temporary folder. There
is no network there, no login, and nothing of the first box. The copy is a commit prepared as `jorch.json` says, in a git repository of its own, of
one commit. All of it is removed at the end.

Before anything leaves, jorch asks OpenCode what each of its agents may do, and refuses (`opencode-rights`) when one may do more than that.

## What to know

- **The whole commit and the diff may reach the provider of the model.** No scanner looks at them for a secret. jorch only looks at the brief, for
  a few known forms.
- **The commit is prepared before any box**, by the `prepare` of `jorch.json`: it runs with your rights and with the network, the scripts of its dependencies
  included. Hand over no commit that you would not check with jorch.
- **The yes is as strong as the other gates of jorch**: they stop mistakes, not malice. An instruction that blocks `push` does not hold it back.
- **A tool installed in your home folder is not there**, Node apart. Node comes without `npm` when it is installed right in a folder such as `~/.local`,
  which holds much more.
- **A test that needs the network, tmux or systemd fails there.** So does a git command that needs the history.
- **Dependencies that share their files with a cache**, as pnpm makes them, are those of the cache: a command that changes one changes it there too.
- **OpenCode keeps the conversation** in its data folder, archived. jorch keeps no copy of the answer.
- **It takes no turn** among the [heavy commands](getting-started.md#heavy-commands-take-turns), whatever OpenCode runs.
- **A call that is killed** stops both boxes. Its copy goes at the next check, merge or call; a small folder `/tmp/jorch-*` stays until the system cleans `/tmp`.

## When it is refused

| Refusal | What to do |
| --- | --- |
| `not-listed` | list the repository in the setting, if it may leave |
| `bad-config` | correct the key `opencode` of `config.json` |
| `brief-too-long` | shorten the brief: you read it whole in a question |
| `unknown-commit`, `no-merge-base` | name a commit of that repository, and one that shares its history with it for `--since` |
| `no-yes` | run the command without `--send`, and ask the question that it gives |
| `no-session` | send it from a terminal |
| `no-folder` | the session has lost its folder: `jorch resume` it |
| `no-opencode` | install what is missing, or sign in: `opencode auth login` |
| `opencode-rights` | nothing was sent: this version of OpenCode does not give up its tools as jorch asks |
| `opencode-failed` | read the end of what OpenCode has written, then send it again |
| `no-copy`, `prepare-failed` | see what the preparation does to the checkout |
