# Contributing to FitLimit

Thanks for your interest in contributing to **FitLimit**!

> **Branch note:** the full extension implementation lives on the `main` branch.
> The `master` branch currently holds only the initial README and standard
> project files, so base code contributions on `main`.

## Workflow

1. Fork the repository and create a topic branch from `main`.
2. Keep pull requests focused on a single bug fix or enhancement.
3. Run the local verification checks before opening a pull request:

```bash
npm install
npm test          # Vitest unit tests (pipeline, recipeParser, solver)
npm run typecheck # tsc --noEmit
npm run build     # tsc --noEmit && vite build -> dist/
```

## Reporting issues

- Search existing issues first to avoid duplicates.
- Include reproduction steps, expected vs. actual behaviour, and your
  environment (OS, Chrome version, and the file type/size involved — please do
  not attach private media; a synthetic sample that reproduces the problem is
  ideal).
