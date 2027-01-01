# Contribute to Anvil

Thank you for your help. Bug reports, ideas, docs and code are all welcome.

## Find something to do

- Start with an issue that has the label [good first issue](https://github.com/mAzurkovic/anvil/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22). Write a comment on it, so that two people do not do the same work.
- For a small fix, open a pull request directly.
- For a new feature or a large change, open an issue first. Then we can agree before you spend time on it.
- For a question, use [Discussions](https://github.com/mAzurkovic/anvil/discussions).

## What fits Anvil

Anvil is only a wrapper around the agents. What an agent already decides or keeps stays with the agent. Each new part needs a reason, so a simple change has the best chance.

[`docs/design/index.html`](docs/design/index.html) is the design document. It gives the rules of Anvil and the reason for each one.

## Set up

You need a Mac and [Node.js](https://nodejs.org) 22.12 or later. The tests also run on Linux, as in [`ci.yml`](.github/workflows/ci.yml).

```sh
git clone https://github.com/mAzurkovic/anvil.git
cd anvil
npm install
npm run dev
```

The [Development](README.md#development) section of the README lists all commands and the folders of the code.

## Test

```sh
npm run lint
npm run typecheck
npm test
```

`npm test` starts the real app in hidden windows, with fake agents. You do not need an account, and it does not use your plan. To run one file, build first:

```sh
npx electron-vite build
npx playwright test tests/search.test
```

- Add a test for each change in behavior. The tests are in `tests/`, and `tests/anvil.ts` has the helpers.
- `npm run test:claude` and `npm run test:codex` use your own plan. You do not have to run them.

## Code

- Look at the code near your change, and write yours in the same way.
- Use clear names in place of comments. `npm run lint` refuses new comments in `src/` and `tests/`.
- A file in `src/` can have 360 lines at most.
- If you change a rule of Anvil, also change the design document.

## Open a pull request

1. Keep it to one change.
2. Fill in the template: Purpose, What Changed, Testing and Evidence.
3. For a change on the screen, add pictures from before and after.
4. Use short, simple English.

This repository is public. Put no secrets, local paths or personal details in commits or pictures. Commits also show your email address. GitHub can give you a [private one](https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-email-preferences/setting-your-commit-email-address).

You can use a coding agent. [`CLAUDE.md`](CLAUDE.md) has the rules for agents. Read and test the result yourself before you open the pull request.

By contributing, you agree that your work has the [MIT license](LICENSE) of Anvil.
