# anvil

Anvil runs on a Mac with Apple silicon and macOS 13 or later.

## Install

First install [Claude Code](https://code.claude.com/docs/en/setup) and sign in to it. Then run this command. Run it again to install a newer version.

```sh
curl -fsSL https://raw.githubusercontent.com/mAzurkovic/anvil/main/install.sh | sh
```

The command puts Anvil in `/Applications`. Anvil reads the environment of your terminal when it starts. After a change to your shell files, quit Anvil and open it again.

### If macOS blocks Anvil

Anvil is not signed with an Apple developer account. macOS can block a copy that you downloaded with a browser.

1. Try to open Anvil, then close the message.
2. Open System Settings, then Privacy & Security.
3. Select "Open Anyway" next to the message about Anvil, then confirm.

## Develop

```sh
npm install
npm run dev       # opens Anvil
npm test          # tests the real app in hidden windows, with fixed replies in place of Claude Code
npm run package   # builds dist/Anvil.zip, and publishes nothing
npm run test:app  # builds the Mac app and tests it. Two tests run only on GitHub, because they show a window
```

`npm run test:claude` sends one short prompt to the real Claude Code. It also tests Stop with no network connection. It needs a Claude Code sign-in and uses your Claude usage.

A push of a version tag, such as `v0.1.0`, runs `npm test` and the tests of the Mac app on GitHub, and then publishes a release.
