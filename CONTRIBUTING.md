# Maintaining this repository

The canonical source is [`packages/mcp-server` in the OneClick BaaS monorepository](https://github.com/SweetbayCreations/oneclick-baas/tree/main/packages/mcp-server).
Make package changes there first, then copy its tracked package files here,
including the README, changelog, tests and executable permissions. Add release
notes to the canonical changelog when preparing a package release.

Keep this repository's `.gitignore`, `glama.json`, `CONTRIBUTING.md` and
`.github` directory separate. The private monorepository's MCP mirror sync
workflow compares the remaining files when the canonical package changes and
daily; a mismatch fails the check until the package files are synchronized.
The workflow does not modify either repository.

Before submitting changes, run `npm ci`, `npm run typecheck` and `npm test`.
