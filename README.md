<p align="center">
  <img src="design/logo/banner.svg" alt="Anvil: the ADE for modern engineering" width="100%">
</p>

<p align="center">
  <a href="https://github.com/mAzurkovic/anvil/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mAzurkovic/anvil/ci.yml?branch=main&label=build" alt="Build status"></a>
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="Status: pre-alpha">
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20ChatGPT-2F6FED" alt="Agents: Claude Code and ChatGPT">
</p>

<p align="center">
  <b>Run many Claude Code and ChatGPT sessions at the same time, in one Mac app.</b><br>
  Give each task its own tab, and answer the requests of the agent in the chat.
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Anvil with three sessions in tabs. Claude asks to edit a file, and shows the change with the buttons Allow and Deny." width="100%">
</p>

> [!WARNING]
> **Anvil is pre-alpha.** It keeps your open sessions after a restart. If you close a tab or a workspace, Anvil deletes its chats, and you cannot open them again. Anvil asks first if an agent works, also when you quit.

## Features

| Feature | Status |
|---|---|
| **Many sessions:** each tab has its own agent, folder and chat | ✅ Available |
| **Approvals:** when the agent asks, see the command or the file change, then allow or deny it | ✅ Available |
| **Stop:** stop the agent at any time, then continue the chat | ✅ Available |
| **Session states:** see which sessions work, need your answer or are ready | ✅ Available |
| **Search:** find an open session or workspace by its name | ✅ Available |
| **Inbox:** see which sessions wait for you | ✅ Available |
| **Alerts:** hear a sound when a different session starts to wait, and see the number of waiting sessions on the app icon | ✅ Available |
| **Settings:** set the model, effort and permission mode for new sessions, and turn the sound off | ✅ Available |
| **Themes:** use System, Light, Dark, Solarized, Nord or Dracula | ✅ Available |
| **Usage:** see how much of your Claude and ChatGPT plans is used, and when each limit resets | ✅ Available |
| **Workspaces:** group related sessions | 🚧 Planned |
| **History:** continue your open sessions after a restart | ✅ Available |
| **File panel:** read a file and its changes next to the chat | ✅ Available |
| **Pictures:** paste or drag a picture into a prompt | ✅ Available |
| **ChatGPT:** select an OpenAI model for a session. Anvil uses Codex for it. Nobody tested it with the real Codex yet | 🧪 Not tested |

Anvil is an Agentic Development Environment (ADE): a window around Claude Code and ChatGPT. It uses your sign-in and settings of each agent.

## Quick start

Anvil is an alpha: an early version that can have errors and can change.

You need a Mac with Apple silicon, macOS 13 or later, and [Claude Code](https://code.claude.com/docs/en/setup) with a sign-in. For ChatGPT, install [Codex](https://github.com/openai/codex) and run `codex login`. You can use one of them or both.

```sh
curl -fsSL https://raw.githubusercontent.com/mAzurkovic/anvil/main/install.sh | sh
```

The command puts Anvil in `/Applications`. Run it again to install a newer version.

Anvil reads the environment of your terminal when it starts. After a change to your shell files, quit Anvil and open it again.

| Shortcut | Action |
|---|---|
| `Command-K` | Open or close search |
| `Command-,` | Open or close Settings |
| `Command-T` | Open a new session |
| `Command-1` to `Command-9` | Go to a tab |
| `Command-W` | Close the tab, stop its session and delete its chat |

### If macOS blocks Anvil

Anvil is not signed with an Apple developer account. macOS can block a copy that you downloaded with a browser.

1. Try to open Anvil, then close the message.
2. Open System Settings, then Privacy & Security.
3. Select "Open Anyway" next to the message about Anvil, then confirm.

## Development

You also need [Node.js](https://nodejs.org).

```sh
git clone https://github.com/mAzurkovic/anvil.git
cd anvil
npm install
npm run dev           # opens Anvil
npm run typecheck
npm test              # tests the real app in hidden windows, with fixed replies in place of Claude Code and ChatGPT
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
| `main/agents` | The connection to Claude Code and to Codex, each in its own folder |
| `preload` | The link between the app process and the screen |
| `renderer` | The screen, with a folder for each area and the styles in `styles` |
| `shared` | The types and values that all parts use |

A development copy (`npm run dev`) saves its chats in a separate file, so it does not change the chats of the installed Anvil.

A push of a version tag, such as `v0.1.0`, builds the Mac app on Linux and publishes a release. Make the tag on a commit of `main` for which the CI and Mac checks passed. If not, the release stops.

`docs/design/index.html` is the design document. Open it in a browser. The [issues](https://github.com/mAzurkovic/anvil/issues) list the next tasks.

## License

The code of Anvil has the [MIT license](LICENSE). Claude Code, the Claude Agent SDK and Codex have their own terms.
