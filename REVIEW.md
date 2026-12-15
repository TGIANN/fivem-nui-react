# Review instructions

fivem-nui-react: a TypeScript React library for FiveM NUI (`fetchNui`, `useNuiEvent`, the typed contract, browser mocks), published to npm with ESM and CJS `exports`; about 35 scripts depend on it. Releases come from release-please.

## What Important means here

- Important: a change to an exported name, signature or default behaviour that breaks a script built against the current major version, a bug in a request or event path, a browser-only API that FiveM's Chromium 144 NUI does not have, or a broken rule from "Always check".
- Everything else is a Nit at most. Report at most five Nits per review.
- A behaviour claim needs a `file:line` in the source, not an inference from a name.

## Always check

- Requests are never cancelled behind the caller's back (README "requests are never cancelled"); with `timeout`, a slow callback may run once per attempt, and that stays documented.
- An empty contract interface keeps accepting any name.
- Peer dependency stays `react >=18`; nothing in the runtime code needs a newer React.
- Both the ESM and the CJS entries in `exports` keep working.
- Fixes go into the code path that owns the behaviour. Report as Important a fix that only hides the symptom: a delay or retry sized to win a race, a guard that hides why a value is wrong. Name the function that owns the real fix.

## Do not report

- `dist/`, `package-lock.json`, `CHANGELOG.md`, the fixture `test/typed/contract.ts`.
- Style, naming and comments.
