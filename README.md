<p align="center">
  <img src="design/logo/banner.svg" alt="Anvil: the ADE for modern engineering" width="100%">
</p>

<p align="center">
  <a href="https://github.com/mAzurkovic/anvil/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mAzurkovic/anvil/ci.yml?branch=main&label=build" alt="Build status"></a>
  <img src="https://img.shields.io/badge/status-alpha-orange" alt="Status: alpha">
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20ChatGPT%20%7C%20Antigravity-2F6FED" alt="Agents: Claude Code, ChatGPT and Antigravity">
</p>

<p align="center">
  <b>Run many Claude Code, ChatGPT and Antigravity sessions at the same time, in one Mac app.</b><br>
  Group them in workspaces, and see in the Inbox which ones wait for you.
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Anvil with four sessions in two workspaces. Claude asks to edit a file, and shows the change with the buttons Allow and Deny. The Inbox lists two sessions that wait." width="100%">
</p>

Anvil is an Agentic Development Environment (ADE): a Mac app around Claude Code, ChatGPT and Google Antigravity. It uses the sign-in and the settings that you already have for each agent.

> [!WARNING]
> **Anvil is an alpha.** It can have errors, and it can change.
> If you close a tab or a workspace, Anvil permanently deletes its chats. Anvil asks first only if an agent works. Your project files do not change.

## Features

- **Sessions:** run many agents at the same time. Each session has its own tab, folder and chat.
- **Workspaces:** group related sessions, and give each group a name and a color.
- **Approvals:** see the command or the file change before it occurs, then allow or deny it.
- **Inbox:** see which sessions need an answer or are ready, and what each one needs.
- **Alerts:** hear a sound when a different session starts to wait. The app icon shows the number of waiting sessions.
- **Control:** send a message while the agent works, or stop the agent and continue the chat later.
- **Options:** select the agent, model, effort and permission mode of each session. Set the defaults in Settings.
- **File panel:** read a file and its changes next to the chat.
- **Pictures:** paste or drag a picture into a prompt.
- **Search:** find an open session or workspace by its name.
- **Restart:** continue your open sessions after you quit Anvil and open it again.
- **Usage:** see how much of your Claude, ChatGPT and Antigravity plans is used, and when each limit resets.
- **Themes:** use System, Light, Dark, Solarized, Nord or Dracula.

With Claude Code, you can also type `/` for commands, `@` for files, and `/btw` for a side question while Claude works.

## Permission modes

The permission mode sets what an agent can do without a question. Each agent has its own modes:

| Agent | Modes |
|---|---|
| Claude Code | Ask, Accept edits, Plan, Auto |
| ChatGPT | Ask, Accept edits, Plan, Auto, Full access |
| Antigravity | Request Review, Auto, Turbo |

Anvil shows Auto for Claude Code and Antigravity only if they support it. The same name can permit different things. For example, "Accept edits" in ChatGPT also lets it run commands in the folder without a question.

> [!CAUTION]
> **Full access** and **Turbo** let the agent change files and run commands without a question. Full access also removes the limits of Codex on files and the network.

## Known limits

- **ChatGPT and Antigravity are experimental.** Anvil uses Codex for ChatGPT sessions, and the Antigravity CLI (`agy`) for Antigravity sessions. The tests use fake copies of these programs. Nobody tested Anvil with the real ones yet.
- **A ChatGPT session can show as ready too early**, while its work continues in the background ([#86](https://github.com/mAzurkovic/anvil/issues/86)).
- **Recovery after a crash is not complete.** An old approval can stay open, and its buttons do nothing ([#9](https://github.com/mAzurkovic/anvil/issues/9)).
- **You can attach only pictures**, not other files ([#21](https://github.com/mAzurkovic/anvil/issues/21)).
- **Anvil does not update itself.** Run the install command again to get a new version.

## Quick start

You need a Mac with Apple silicon and macOS 13 or later. You also need one or more of these agents:

- **Claude Code:** [install it](https://code.claude.com/docs/en/setup) and sign in.
- **ChatGPT:** install [Codex](https://github.com/openai/codex) and run `codex login`.
- **Antigravity:** install the [Antigravity CLI](https://antigravity.google/docs/cli), then run `agy` and sign in.

Then install Anvil:

```sh
curl -fsSL https://raw.githubusercontent.com/mAzurkovic/anvil/main/install.sh | sh
```

The command puts Anvil in `/Applications`. To install a newer version, quit Anvil and run the command again.

To start, open Anvil, select a folder below the prompt, and send a prompt.

Anvil reads the environment of your terminal when it starts. After a change to your shell files, quit Anvil and open it again.

### Shortcuts

| Shortcut | Action |
|---|---|
| `Command-K` | Open or close search |
| `Command-,` | Open or close Settings |
| `Command-T` | Open a new session |
| `Command-1` to `Command-9` | Go to tab 1 to 9 |
| `Command-W` | Close the tab, stop its session and delete its chat |

### If macOS blocks Anvil

Anvil is not signed with an Apple developer account. macOS can block a copy that you downloaded with a browser.

1. Try to open Anvil, then close the message.
2. Open System Settings, then Privacy & Security.
3. Select "Open Anyway" next to the message about Anvil, then confirm.

## Development

You need [Node.js](https://nodejs.org) 22.12 or later.

```sh
git clone https://github.com/mAzurkovic/anvil.git
cd anvil
npm install
npm run dev           # opens Anvil
npm run lint          # checks the rules for the code
npm run typecheck
npm test              # tests the real app in hidden windows, with fake agents
npm run test:slow     # runs the same tests with a delay of the screen, as on a slow machine
npm run package       # builds dist/Anvil.zip, and publishes nothing
npm run test:app      # builds the Mac app and tests it. Two tests run only on GitHub, because they show a window
npm run test:claude   # sends one short prompt to the real Claude Code, and uses your Claude usage
npm run test:codex    # sends one short prompt to the real Codex, and uses your OpenAI usage
```

The code is in `src/`:

| Folder | Content |
|---|---|
| `main` | The app process: the window, the state, the saved data and the requests from the screen |
| `main/agents` | The connection to Claude Code, Codex and Antigravity, each in its own folder |
| `preload` | The link between the app process and the screen |
| `renderer` | The screen, with a folder for each area and the styles in `styles` |
| `shared` | The types and values that all parts use |

A development copy (`npm run dev`) saves its chats in a separate file, so it does not change the chats of the installed Anvil.

A push of a version tag, such as `v0.1.0`, builds the Mac app on Linux and publishes a release. Make the tag on a commit of `main` for which the CI and Mac checks passed. If not, the release stops.

`docs/design/index.html` is the design document. Open it in a browser. The [issues](https://github.com/mAzurkovic/anvil/issues) list the next tasks.

## License

The code of Anvil has the [MIT license](LICENSE). Claude Code, the Claude Agent SDK, Codex and Antigravity have their own terms.
