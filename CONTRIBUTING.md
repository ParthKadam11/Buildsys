# Contributing to Buildsys

Thanks for helping improve Buildsys. You can report bugs, suggest features, improve documentation, or send code changes.

## Report a bug or suggest a feature

Open a [GitHub issue](https://github.com/ParthKadam11/Archflow/issues). For a simulation bug, include the exported workspace JSON, the traffic level, and the seed if you know it. Remove anything private from the design first.

Report security vulnerabilities privately; see [SECURITY.md](SECURITY.md).

## Set up

Follow [Getting started](README.md#getting-started). No database or API keys are needed.

## Submit a change

1. Fork the repository and create a branch in your fork.
2. Make one focused change. For larger changes, open an issue first to discuss the approach.
3. Add or update tests when behavior changes, and update the relevant documentation.
4. Run the checks below.
5. Open a pull request against `main`. The maintainers can test changes on `staging` before releasing them to production.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Use lowercase conventional commit subjects without a trailing period, for example `fix: drain waiting sandbox checks`.

## Project conventions

- Keep the workspace canvas as the primary surface.
- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing how modules interact.
- For interface changes, follow [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) and check desktop and narrow layouts, including keyboard use.
- Simulation changes must remain deterministic: the same design and seed must produce the same results.
- Mark changes to `src/vendor/sim/` with a `Buildsys patch` comment and list them in [docs/SIMULATION.md](docs/SIMULATION.md).
- [AGENTS.md](AGENTS.md) contains additional rules for coding agents.

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
