# @oneclick-baas/mcp-server

[![M8ven Score](https://m8ven.ai/badge/mcp/sweetbaycreations/oneclick-baas-mcp)](https://m8ven.ai/mcp/sweetbaycreations/oneclick-baas-mcp?s=readme)
[![Glama MCP server score](https://glama.ai/mcp/servers/SweetbayCreations/oneclick-baas-mcp/badges/score.svg)](https://glama.ai/mcp/servers/SweetbayCreations/oneclick-baas-mcp)

Official MCP server for OneClick BaaS, available on
[npm](https://www.npmjs.com/package/@oneclick-baas/mcp-server). Requires Node.js
20+ and npm. Although the MCP
SDK supports Node 18, its current security-patched dependency tree requires
Node 20.

See the [changelog](https://github.com/SweetbayCreations/oneclick-baas-mcp/blob/main/CHANGELOG.md) for release history.

> **Security:** A standard project API key grants project-wide access. Use an
> MCP metadata key when write tools are not needed. Keep either key in a trusted
> MCP host, never in source control or an untrusted client. Tool
> responses can contain project metadata; only use AI providers and clients
> authorized to receive it. `send_email` and `enqueue_job` perform real writes:
> require client-side confirmation before calling them.

## Configuration

`ONECLICK_API_KEY` is required when invoking a tool. A compatible OneClick BaaS
backend can issue an independent MCP metadata key from **API Keys & SDK** in
the dashboard. It permits only project connectivity, schema, secret key names
and descriptions, storage file metadata, cron jobs, webhooks and queue
metadata. It cannot read secret values or perform writes. Creating another MCP
key immediately invalidates the previous MCP key, but does not rotate the main
API key. Revoke it from the dashboard when it is no longer needed; emergency
lockdown also invalidates it. The raw key is shown once.

MCP metadata keys omit cron target URLs, headers and bodies, and webhook and
queue target URLs. Names, descriptions, database schema and file names may
still contain sensitive information. Use only a trusted MCP host and authorized
AI clients. An older backend cannot authenticate an MCP metadata key; deploy a
compatible backend before creating or using one.

`ONECLICK_BASE_URL` is
optional and defaults to `https://oneclick-baas.com`; it must be a public HTTPS
origin without credentials, path, query or fragment. Localhost, private and
other non-public addresses are rejected, including DNS answers resolving to
them. Redirects are not followed. The destination is resolved and pinned per
request, and errors do not include the API key or remote response body.

Set `ONECLICK_MCP_READ_ONLY=true` to disable and hide `send_email` and
`enqueue_job` (MCP server 0.2.0 or later). It defaults to `false` for backwards
compatibility; the only accepted values are `true` and `false`. This limits
MCP tools, not the API key's permissions: a standard key still grants full
project access and must remain in a trusted environment.

To enable read-only mode in a client configuration, add
`"ONECLICK_MCP_READ_ONLY": "true"` to the server's `env` object alongside
`ONECLICK_API_KEY`, then restart the MCP server. Other project metadata is
still exposed to the client through the remaining tools.

Set `ONECLICK_MCP_ALLOWED_TOOLS` to a comma-separated list of tool names to
expose only those tools to the client, for example
`"get_project_overview,list_tables,list_secret_keys"`. It defaults to all
tools; an empty list, duplicate or unknown name prevents startup. When combined
with read-only mode, write tools remain disabled even if listed. This is a
host-side filter, not an API key permission or a resource-level filter.

Replace `YOUR_PROJECT_API_KEY` locally; do not commit configuration containing keys.
The examples use the latest npm release; pin an exact version for production.

### Claude Desktop

Add to the Claude Desktop configuration under `mcpServers`:

```json
{
  "mcpServers": {
    "oneclick-baas": {
      "command": "npx",
      "args": ["-y", "@oneclick-baas/mcp-server@latest"],
      "env": { "ONECLICK_API_KEY": "YOUR_PROJECT_API_KEY" }
    }
  }
}
```

### Claude Code

With `ONECLICK_API_KEY` already set in your shell:

```sh
claude mcp add --transport stdio --scope local --env "ONECLICK_API_KEY=$ONECLICK_API_KEY" oneclick-baas -- npx -y @oneclick-baas/mcp-server@latest
```

On Windows PowerShell, use `"ONECLICK_API_KEY=$env:ONECLICK_API_KEY"` instead.
Local MCP configuration and process arguments may contain the key; protect them.

### Cursor

Add to your private Cursor `mcp.json`:

```json
{
  "mcpServers": {
    "oneclick-baas": {
      "command": "npx",
      "args": ["-y", "@oneclick-baas/mcp-server@latest"],
      "env": { "ONECLICK_API_KEY": "YOUR_PROJECT_API_KEY" }
    }
  }
}
```

### VS Code

In `.vscode/mcp.json`, use a password prompt rather than storing the key:

```json
{
  "inputs": [
    { "type": "promptString", "id": "oneclickApiKey", "description": "OneClick project API key", "password": true }
  ],
  "servers": {
    "oneclick-baas": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@oneclick-baas/mcp-server@latest"],
      "env": { "ONECLICK_API_KEY": "${input:oneclickApiKey}" }
    }
  }
}
```

On Windows, if your client cannot launch `npx`, use the absolute path to
`npx.cmd` as the command.

## Tools and limitations

`list_secret_keys` requires MCP server 0.1.2 or later and a backend that
supports Env Vault.

| Tool | Project API | Effect |
| --- | --- | --- |
| `get_project_overview` | `GET /v1/project/ping` | Authentication and database connectivity only |
| `list_tables` | `GET /v1/database/schema` | Public base-table/column metadata, capped at 1,000 entries |
| `list_secret_keys` (0.1.2) | `GET /v1/secrets` | Only key names and descriptions; never secret values |
| `list_storage_files` | `GET /v1/storage/files` | Paginated file metadata |
| `send_email` | `POST /v1/email/send` | Sends email; optional `idempotencyKey` is sent as an HTTP header |
| `list_cron_jobs` | `GET /v1/cron` | Lists cron jobs |
| `list_webhooks` | `GET /v1/webhooks` | Lists webhooks |
| `list_job_queues` | `GET /v1/jobs/queues` | Lists queues |
| `enqueue_job` | `POST /v1/jobs/enqueue` | Enqueues a job; optional `idempotency_key` is sent in JSON |

Schema access requires a backend version that provides the new endpoint.
Metadata may include internal table and column names. A `truncated` response
means the 1,000-entry cap was reached, potentially within a table.

There is **no arbitrary SQL tool or query endpoint** in this release, even if
`ONECLICK_MCP_ALLOW_WRITE=true`: database access is limited to fixed read-only
schema metadata. This avoids treating a PostgreSQL read-only transaction as a
complete guarantee against SQL function side effects. Quotas, Advisors, recent
webhook deliveries and exact queue/DLQ counters are not provided because the
existing project API does not expose them.

No automatic retries are performed. A failed or timed-out email/job request may
have taken effect; check its status before retrying and use the same
idempotency key and payload when supported.

For HTTP 401, verify the project key, its active status, the project and the
subscription. A one-use sharing link is not itself an API key. For HTTP 403,
check whether the key permits the requested operation. Do not paste keys into
logs, issues or AI conversations, and do not rotate a key just to diagnose an
error without understanding the impact on existing clients.

## Handling temporary failures (0.3.2+)

HTTP 429 can indicate a rate or quota limit. Check the project quota before
trying again. HTTP 503 indicates unavailable service. When the API supplies
a valid Retry-After delay or GMT date, the tool error reports seconds to wait.
For example, after a failed list_tables call with `Retry-After: 5 seconds`,
wait at least five seconds before requesting metadata again.

The server sends each tool request once. If send_email or enqueue_job fails,
verify the outcome before resubmitting. A delay is not proof of failed delivery.
Never include project keys or raw response bodies in prompts.

## Development

```sh
npm ci
npm run build
npm run typecheck
npm test
```
