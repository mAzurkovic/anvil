# Rules for agents

- This repository is public. Put no local paths, email addresses, secrets or personal details in commits, issues, pull requests or pictures.
- Before the first commit, run `git config user.email`. It must end with `@users.noreply.github.com`. If it does not, stop and ask the user.
- Never open a visible Anvil window on the computer of a user, or take the focus. Start Anvil with `-r ./tests/hidden.cjs` and a temporary `--user-data-dir`, as `tests/anvil.ts` does. Do not run plain `npm run dev` or `npm run test:app`.
- `src/` must have nothing about hidden windows. The released app opens its window as normal.
- `npm run test:claude` and `npm run test:codex` use the plan of the user. Ask first.
- Anvil is only a wrapper. What Claude Code already decides or keeps stays with it. Each new part needs a reason.
- Write issues, docs and pull requests in short, simple English.
- `docs/design/index.html` is the design document. Do not build from `prototype/`.
