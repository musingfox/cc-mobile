# AGENTS.md

CCMobile: a touch PWA that drives Claude Code panes through herdr. Setup, ports, env vars and layout are in `README.md`.

## Working here

- Gate: `just check`, the same four checks the pre-commit hook runs. `bun run test:build` rewrites `dist/client`, which the live prod server serves, so leave it to CI.
- After upgrading herdr, omp or claude, run `bun run test:herdr`. Screen parsing breaks silently, and the unit fixtures stay green (ADR-015 §2026-08-25).
- Before moving or adding a test, read `docs/spec/test-tier-by-dependency.md`.
- Decisions are in `docs/adr/`. 001, 005, 008 and 015 onward describe the current code; the others record the path before herdr. Two files are numbered 011.
- The wire contract is `server/protocol.ts` plus the two replies in `server/terminal-control.ts`.

## Constraints

- Prod binds 127.0.0.1:7701 and is reached only at https://nick-mac-mini.tail361ef.ts.net/ through `tailscale serve` (not funnel). A plain-http LAN address is not a secure context, so it has no service worker and no push. Do not open one beside it.
- When answering a prompt, the only key cc-mobile presses by itself is `esc`, after 90 s, and only on a cockpit pane it launched, never on a parsed question, and after re-reading status and screen (`server/herdr/permission/native-permission.ts`, ADR-015); apart from that, a launch presses Enter again, at most twice, when its prompt sits unsent in claude's composer (`server/herdr/send-routing.ts`).
- There is no session history, listing or resume (#26). `transcript_page` reads one live session's own backlog.
- cc-mobile's own argv (`argvFor`) carries no gating flag: an agent's posture is its own setting. An operator-declared profile (a launch profile in `~/.claude-mobile/agent-profiles.json`) may carry any argv and is passed through unfiltered (ruling 2026-08-28), because its author could run the same thing in a shell. The phone sends a profile id and never sees or names argv.
- A push names the project, never the work: it transits Apple and shows on a locked screen (ADR-017).
- Cockpit push scope is `CC_MOBILE_PUSH_SCOPE` (`phone-last` by default, or `all`); hangar panes always push (ADR-018). A pane focused in the herdr TUI never reports `done`, so its finished turns do not push. That is accepted.
- The write audit never records prompt or reply text. Its action and outcome names are the on-disk format, so renaming one is a format change. A failed audit write never blocks a keystroke.
- cc-mobile only reads the vault. Writeback, closing and archiving a card belong to obw.
- A launched card's worktree sits inside its repo so obw's walk up from the cwd still finds the repo. An existing branch or path is refused, never reused: two agents must not share a checkout.
- `POST /api/launch` has no upper time bound, because git hooks run without a timeout. Callers must allow for that.
- Exposing the server through a Cloudflare Tunnel requires adding auth first.
