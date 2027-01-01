# Changelog

## 0.3.2

- Report HTTP 429 and 503 with validated Retry-After delays in seconds.
- Preserve single-attempt writes and warn about potentially completed operations.

## 0.3.1 - 2026-12-26

- Added explicit idempotency hints to all MCP tools.

## 0.3.0 - 2026-12-25

- Added the optional `ONECLICK_MCP_ALLOWED_TOOLS` allowlist. Unknown, empty or
  duplicate tool names prevent startup; read-only mode still hides write tools.
- Added actionable, sanitized HTTP 401 and 403 diagnostics.
- Documented independently revocable MCP metadata keys, which require a
  compatible deployed OneClick BaaS backend.

## 0.2.0 - 2026-12-25

- Added opt-in `ONECLICK_MCP_READ_ONLY=true` mode, which hides and disables
  `send_email` and `enqueue_job`. The project API key still has full access.
- Invalid read-only settings prevent the server from starting; the default
  remains `false` for compatibility.

## 0.1.2 - 2026-12-25

- Added `list_secret_keys` for Env Vault key names and descriptions. Secret
  values are not requested or returned; a compatible backend is required.

## 0.1.1 - 2026-12-22

- Updated the server version and npm configuration examples.

## 0.1.0 - 2026-12-22

- Initial release with project connectivity, schema and storage metadata,
  email, cron jobs, webhooks and push queue tools.
