# anvil

Anvil runs on a Mac.

```sh
npm install
npm run dev   # opens Anvil
npm test      # tests the real app in hidden windows, with fixed replies in place of Claude Code
```

`npm run test:claude` sends one short prompt to the real Claude Code. It also tests Stop with no network connection. It needs a Claude Code sign-in and uses your Claude usage.
