import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { APIError, createAPIRequest } from "./api.js";
import type { APIRequest } from "./api.js";

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const write = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
const idempotencyKey = z.string().regex(/^[\x21-\x7e]{1,128}$/).optional();

export const toolNames = [
  "get_project_overview", "list_tables", "list_secret_keys", "list_storage_files",
  "send_email", "list_cron_jobs", "list_webhooks", "list_job_queues", "enqueue_job",
] as const;

export function createServer(request: APIRequest = createAPIRequest(), options: { readOnly?: boolean; allowedTools?: ReadonlySet<string> } = {}): McpServer {
  const server = new McpServer({ name: "oneclick-baas", version: "0.3.1" }, { maxToolInputElements: 10000 });
  const enabled = (name: string) => options.allowedTools === undefined || options.allowedTools.has(name);

  async function result(operation: () => Promise<unknown>) {
    try {
      return { content: [{ type: "text" as const, text: JSON.stringify(await operation()) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: error instanceof APIError ? error.message : "The OneClick request could not be completed." }] };
    }
  }

  if (enabled("get_project_overview")) server.registerTool("get_project_overview", {
    description: "Check project authentication and database connectivity. Quotas and advisors are not available through the project API.",
    inputSchema: {}, annotations: readOnly,
  }, () => result(async () => (await request("/v1/project/ping")).body));

  if (enabled("list_tables")) server.registerTool("list_tables", {
    description: "List public PostgreSQL base-table and column metadata, up to 1000 entries. No SQL or row data is exposed.",
    inputSchema: {}, annotations: readOnly,
  }, () => result(async () => (await request("/v1/database/schema")).body));

  if (enabled("list_secret_keys")) server.registerTool("list_secret_keys", {
    description: "List secret key names and descriptions only. Secret values are never requested or returned.",
    inputSchema: {}, annotations: readOnly,
  }, () => result(async () => {
    const body = z.object({
      secrets: z.array(z.object({ key_name: z.string(), description: z.string() })),
    }).parse((await request("/v1/secrets")).body);
    return { secrets: body.secrets.map(({ key_name, description }) => ({ key_name, description })) };
  }));

  if (enabled("list_storage_files")) server.registerTool("list_storage_files", {
    description: "List stored files with pagination.",
    inputSchema: { limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).optional() },
    annotations: readOnly,
  }, ({ limit, offset }) => result(async () => {
    const query = new URLSearchParams();
    if (limit !== undefined) query.set("limit", String(limit));
    if (offset !== undefined) query.set("offset", String(offset));
    const encoded = query.toString();
    return (await request(`/v1/storage/files${encoded ? `?${encoded}` : ""}`)).body;
  }));

  if (!options.readOnly && enabled("send_email")) server.registerTool("send_email", {
    description: "Send a transactional email. This changes external state; supply an idempotency key to safely identify retries.",
    inputSchema: {
      to: z.string().email(), subject: z.string().min(1), text: z.string().optional(), html: z.string().optional(),
      from_name: z.string().optional(), reply_to: z.string().email().optional(), idempotencyKey,
    }, annotations: write,
  }, ({ idempotencyKey: key, ...body }) => result(async () => {
    if (!body.text && !body.html) throw new APIError("Provide text or html for the email.");
    const response = await request("/v1/email/send", { method: "POST", body, ...(key === undefined ? {} : { idempotencyKey: key }) });
    return { result: response.body, replayed: response.replayed };
  }));

  if (enabled("list_cron_jobs")) server.registerTool("list_cron_jobs", {
    description: "List configured HTTP cron jobs and their state.",
    inputSchema: {}, annotations: readOnly,
  }, () => result(async () => (await request("/v1/cron")).body));

  if (enabled("list_webhooks")) server.registerTool("list_webhooks", {
    description: "List configured webhooks and their state. Recent deliveries are not available through the project API.",
    inputSchema: {}, annotations: readOnly,
  }, () => result(async () => (await request("/v1/webhooks")).body));

  if (enabled("list_job_queues")) server.registerTool("list_job_queues", {
    description: "List configured push queues. Exact pending and DLQ counters are not available through the project API.",
    inputSchema: {}, annotations: readOnly,
  }, () => result(async () => (await request("/v1/jobs/queues")).body));

  if (!options.readOnly && enabled("enqueue_job")) server.registerTool("enqueue_job", {
    description: "Enqueue a push job. This changes project state; supply an idempotency key to safely identify retries.",
    inputSchema: {
      queue: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,62}$/),
      payload: z.record(z.string(), z.json()),
      delay_seconds: z.number().int().min(0).max(2592000).optional(),
      idempotency_key: idempotencyKey,
    }, annotations: write,
  }, (body) => result(async () => (await request("/v1/jobs/enqueue", { method: "POST", body })).body));

  return server;
}
