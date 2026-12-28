<p align="center">
  <img src="design/logo/banner.svg" alt="Anvil: the ADE for modern engineering" width="100%">
</p>

<p align="center">
  <a href="https://github.com/mAzurkovic/anvil/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mAzurkovic/anvil/ci.yml?branch=main&label=build" alt="Build status"></a>
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="Status: pre-alpha">
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/agent-Claude%20Code-2F6FED" alt="Agent: Claude Code">
</p>

<p align="center">
  <b>Run many Claude Code sessions at the same time, in one Mac app.</b><br>
  Give each task its own tab, and answer Claude's requests in the chat.
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Anvil with three sessions in tabs. Claude asks to edit a file, and shows the change with the buttons Allow and Deny." width="100%">
</p>

> [!WARNING]
> **Anvil is pre-alpha.** It does not save your sessions yet. If you close a tab or quit Anvil, that chat is lost.

## Features

| Feature | Status |
|---|---|
| **Many sessions:** each tab has its own Claude Code, folder and chat | ✅ Available |
| **Approvals:** when Claude asks, see the command or the file change, then allow or deny it | ✅ Available |
| **Stop:** stop Claude at any time, then continue the chat | ✅ Available |
| **Inbox:** see which sessions wait for you | 🚧 Planned |
| **Workspaces:** group related sessions | 🚧 Planned |
| **History:** continue your sessions after a restart | 🚧 Planned |
| **Codex:** use a different agent | 🚧 Planned, after the first version |

Anvil is an Agentic Development Environment (ADE): a window around Claude Code. It uses your Claude Code sign-in and settings.

## Quick start

You need a Mac, [Node.js](https://nodejs.org), and [Claude Code](https://code.claude.com/docs/en/setup) with a sign-in.

```sh
git clone https://github.com/mAzurkovic/anvil.git
cd anvil
npm install
npm run dev
```

| Shortcut | Action |
|---|---|
| `Command-T` | Open a new session |
| `Command-1` to `Command-9` | Go to a tab |
| `Command-W` | Close the tab and stop its session |

## Development

```sh
npm run typecheck
npm test              # tests the real app in hidden windows, with fixed replies in place of Claude Code
npm run test:claude   # sends one short prompt to the real Claude Code, and uses your Claude usage
```

`docs/design/index.html` is the design document. Open it in a browser. The [issues](https://github.com/mAzurkovic/anvil/issues) list the next tasks.
