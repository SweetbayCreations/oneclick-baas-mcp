# Maintaining this repository

The canonical source is [`packages/mcp-server` in the OneClick BaaS monorepository](https://github.com/SweetbayCreations/oneclick-baas/tree/main/packages/mcp-server).
Make package changes there first, then copy its tracked package files here,
including the README, tests and executable permissions.

Keep this repository's `.gitignore`, `glama.json`, `CONTRIBUTING.md` and
`.github` directory separate. CI compares the remaining files with the
monorepository on pushes, pull requests and daily; a mismatch fails the
canonical-source job until the package files are synchronized. It does not
modify either repository.

Before submitting changes, run `npm ci`, `npm run typecheck` and `npm test`.
