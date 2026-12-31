# GRAFITE Mezzoforte contributor instructions

Read [docs/STATUS.md](docs/STATUS.md) for the present state, [docs/ROADMAP.md](docs/ROADMAP.md)
for what comes next and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the workflow, the rules
of the code and what the GRAFITE tools share.

- Work on `develop`. Never push, move `main`, rewrite history or publish a release without the
  owner's approval.
- English for code, interface and documents. Few files, short functions, comments only for reasons.
- No libraries and no build step in `web/`. Only the Python standard library in `python/`.
- `web/model`, `web/layout` and `web/exchange` never touch the browser.
- Run `npm test` and `git diff --check`; before closing a block, also the browser check and the
  corpus check. Report what was not run.
- Nothing in `local/` may reach the repository.
- Update STATUS and the document that a change makes untrue, in the same commit.
