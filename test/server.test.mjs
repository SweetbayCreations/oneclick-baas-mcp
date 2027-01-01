import assert from "node:assert/strict";
import { createServer as createHTTPServer, request as httpRequest } from "node:http";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAPIRequest } from "../dist/api.js";
import { createServer } from "../dist/server.js";

async function connect(t, request) {
  const server = createServer(request);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  return client;
}

function text(result) {
  assert.equal(result.content[0].type, "text");
  return result.content[0].text;
}

test("missing API key is reported when a tool is invoked", async (t) => {
  const client = await connect(t, createAPIRequest({}));
  const response = await client.callTool({ name: "list_tables", arguments: {} });
  assert.equal(response.isError, true);
  assert.match(text(response), /ONECLICK_API_KEY/);
});

test("list_secret_keys returns only key names and descriptions", async (t) => {
  const calls = [];
  const client = await connect(t, async (path) => {
    calls.push(path);
    return { body: { secrets: [{ key_name: "EXAMPLE", description: "Example", value: "must-not-leak", id: "ignored" }], used: 1, max: 50 }, replayed: false };
  });
  const response = await client.callTool({ name: "list_secret_keys", arguments: {} });
  assert.deepEqual(calls, ["/v1/secrets"]);
  assert.deepEqual(JSON.parse(text(response)), { secrets: [{ key_name: "EXAMPLE", description: "Example" }] });
  assert.doesNotMatch(text(response), /must-not-leak/);
});

test("arbitrary SQL is unavailable, including when write is requested", async (t) => {
  const client = await connect(t, createAPIRequest({ ONECLICK_MCP_ALLOW_WRITE: "true" }));
  const tools = await client.listTools();
  assert.equal(tools.tools.some((tool) => tool.name === "execute_sql"), false);
  assert.equal(tools.tools.find((tool) => tool.name === "send_email").annotations.readOnlyHint, false);
  assert.equal(tools.tools.find((tool) => tool.name === "enqueue_job").annotations.destructiveHint, true);
  const response = await client.callTool({ name: "execute_sql", arguments: { query: "DROP TABLE users" } });
  assert.equal(response.isError, true);
});

test("all tools advertise explicit hints matching their behavior", async (t) => {
  const client = await connect(t, createAPIRequest({}));
  const tools = (await client.listTools()).tools;
  assert.ok(tools.some((tool) => tool.name === "send_email"));
  assert.ok(tools.some((tool) => tool.name === "enqueue_job"));
  for (const tool of tools) {
    const writes = tool.name === "send_email" || tool.name === "enqueue_job";
    assert.deepEqual(tool.annotations, {
      readOnlyHint: !writes,
      destructiveHint: writes,
      idempotentHint: !writes,
      openWorldHint: true,
    }, tool.name);
  }
});

test("the executable speaks MCP over stdio without a configured key", async (t) => {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env: { ...process.env, ONECLICK_API_KEY: "", ONECLICK_MCP_READ_ONLY: "false" },
    stderr: "pipe",
  });
  await client.connect(transport);
  t.after(() => client.close());
  const tools = await client.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === "list_tables"));
  const response = await client.callTool({ name: "list_tables", arguments: {} });
  assert.equal(response.isError, true);
  assert.match(text(response), /ONECLICK_API_KEY/);
});

test("read-only executable hides and rejects write tools", async (t) => {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env: { ...process.env, ONECLICK_API_KEY: "", ONECLICK_MCP_READ_ONLY: "true" },
    stderr: "pipe",
  });
  await client.connect(transport);
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  assert.ok(names.includes("list_secret_keys"));
  assert.ok(names.includes("list_tables"));
  for (const name of ["send_email", "enqueue_job"]) {
    assert.equal(names.includes(name), false);
    const response = await client.callTool({ name, arguments: {} });
    assert.equal(response.isError, true);
  }
});

test("invalid read-only configuration fails closed at startup", () => {
  const child = spawnSync(process.execPath, ["dist/index.js"], {
    env: { ...process.env, ONECLICK_MCP_READ_ONLY: "tru" },
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /ONECLICK_MCP_READ_ONLY/);
});

test("tool allowlist hides and rejects other tools and respects read-only mode", async (t) => {
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env: { ...process.env, ONECLICK_API_KEY: "", ONECLICK_MCP_READ_ONLY: "true",
      ONECLICK_MCP_ALLOWED_TOOLS: "list_tables, list_secret_keys,send_email" },
    stderr: "pipe",
  });
  await client.connect(transport);
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ["list_secret_keys", "list_tables"]);
  for (const name of ["send_email", "list_webhooks"]) {
    const response = await client.callTool({ name, arguments: {} });
    assert.equal(response.isError, true);
  }
});

test("invalid tool allowlists fail closed without echoing configuration", () => {
  for (const value of ["", "list_tables,", "list_tables,list_tables", "unknown-secret"]) {
    const child = spawnSync(process.execPath, ["dist/index.js"], {
      env: { ...process.env, ONECLICK_MCP_READ_ONLY: "false", ONECLICK_MCP_ALLOWED_TOOLS: value },
      encoding: "utf8", timeout: 5000,
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /ONECLICK_MCP_ALLOWED_TOOLS/);
    assert.doesNotMatch(child.stderr, /unknown-secret/);
  }
});

test("blocks unsafe base URLs and private DNS results before sending credentials", async () => {
  let sends = 0;
  for (const base of [
    "http://example.com", "https://localhost", "https://127.0.0.1", "https://[::1]",
    "https://10.2.3.4", "https://169.254.169.254", "https://[fc00::1]",
    "https://user:password@example.com", "https://example.com/path", "https://example.com/?token=secret",
  ]) {
    const request = createAPIRequest({ ONECLICK_API_KEY: "test-key", ONECLICK_BASE_URL: base }, {
      send: () => { sends++; throw new Error("unexpected request"); },
    });
    await assert.rejects(request("/v1/project/ping"));
  }
  const request = createAPIRequest({ ONECLICK_API_KEY: "test-key", ONECLICK_BASE_URL: "https://example.com" }, {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }, { address: "192.168.1.1", family: 4 }],
    send: () => { sends++; throw new Error("unexpected request"); },
  });
  await assert.rejects(request("/v1/project/ping"), /public IP/);
  const internalHost = createAPIRequest({
    ONECLICK_API_KEY: "test-key", ONECLICK_BASE_URL: "https://db.example.com",
    POSTGRES_HOST: "http://db.example.com:5432",
  }, { send: () => { sends++; throw new Error("unexpected request"); } });
  await assert.rejects(internalHost("/v1/project/ping"), /PostgreSQL host/);
  assert.equal(sends, 0);
});

test("MCP tools map requests and responses through a local mock API", async (t) => {
  const calls = [];
  let fail = 0;
  let retryHeader;
  let redirect = false;
  const mock = createHTTPServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = Buffer.concat(chunks).toString();
    calls.push({ method: req.method, path: req.url, headers: req.headers, body: data ? JSON.parse(data) : null });
    if (retryHeader !== undefined) res.setHeader("Retry-After", retryHeader);
    if (fail) { res.writeHead(fail).end('{"error":"test-key"}'); return; }
    if (redirect) { res.writeHead(302, { Location: "http://127.0.0.1/redirected" }).end(); return; }
    const bodies = {
      "/v1/project/ping": { status: "authenticated", project_id: "project-1" },
      "/v1/database/schema": { tables: [{ name: "notes", columns: [{ name: "id", data_type: "integer", nullable: false }] }], truncated: false },
      "/v1/storage/files?limit=2&offset=1": { files: [{ file_id: "file-1" }], next_offset: null },
      "/v1/cron": { jobs: [{ name: "daily" }] },
      "/v1/webhooks": { webhooks: [{ name: "events" }] },
      "/v1/jobs/queues": { queues: [{ name: "work" }] },
      "/v1/jobs/enqueue": { job: { id: "job-1" }, replayed: false },
      "/v1/email/send": { status: "sent", quota_remaining: 3 },
      "/v1/secrets": { secrets: [{ key_name: "EXAMPLE", description: "Example", value: "must-not-leak" }], used: 1, max: 50 },
    };
    if (!(req.url in bodies)) { res.writeHead(404).end(); return; }
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/email/send") res.setHeader("Idempotency-Replayed", "true");
    res.end(JSON.stringify(bodies[req.url]));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(() => new Promise((resolve) => mock.close(resolve)));
  const port = mock.address().port;
  const request = createAPIRequest({ ONECLICK_API_KEY: "test-key", ONECLICK_BASE_URL: "https://mock.example" }, {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    send: (options, callback) => {
      options.lookup("mock.example", {}, (error, address) => {
        assert.ifError(error);
        assert.equal(address, "8.8.8.8");
      });
      return httpRequest({ host: "127.0.0.1", port, path: options.path, method: options.method, headers: options.headers }, callback);
    },
  });
  const client = await connect(t, request);
  const cases = [
    ["get_project_overview", {}, { status: "authenticated", project_id: "project-1" }],
    ["list_tables", {}, { tables: [{ name: "notes", columns: [{ name: "id", data_type: "integer", nullable: false }] }], truncated: false }],
    ["list_storage_files", { limit: 2, offset: 1 }, { files: [{ file_id: "file-1" }], next_offset: null }],
    ["list_cron_jobs", {}, { jobs: [{ name: "daily" }] }],
    ["list_webhooks", {}, { webhooks: [{ name: "events" }] }],
    ["list_job_queues", {}, { queues: [{ name: "work" }] }],
    ["enqueue_job", { queue: "work", payload: { id: 2 }, delay_seconds: 60, idempotency_key: "job-1" }, { job: { id: "job-1" }, replayed: false }],
    ["send_email", { to: "ada@example.com", subject: "Hello", text: "Welcome", idempotencyKey: "email-1" }, { result: { status: "sent", quota_remaining: 3 }, replayed: true }],
    ["list_secret_keys", {}, { secrets: [{ key_name: "EXAMPLE", description: "Example" }] }],
  ];
  for (const [name, args, expected] of cases) {
    const response = await client.callTool({ name, arguments: args });
    assert.notEqual(response.isError, true, text(response));
    assert.deepEqual(JSON.parse(text(response)), expected);
  }
  assert.ok(calls.every((call) => call.headers.authorization === "Bearer test-key"));
  assert.deepEqual(calls[6].body, { queue: "work", payload: { id: 2 }, delay_seconds: 60, idempotency_key: "job-1" });
  assert.equal(calls[6].method, "POST");
  assert.equal(calls[7].headers["idempotency-key"], "email-1");
  assert.deepEqual(calls[7].body, { to: "ada@example.com", subject: "Hello", text: "Welcome" });
  redirect = true;
  const before = calls.length;
  const redirected = await client.callTool({ name: "list_tables", arguments: {} });
  assert.equal(redirected.isError, true);
  assert.match(text(redirected), /HTTP 302/);
  assert.equal(calls.length, before + 1);
  redirect = false;
  for (const code of [401, 403]) {
    fail = code;
    const response = await client.callTool({ name: "list_tables", arguments: {} });
    assert.equal(response.isError, true);
    assert.match(text(response), new RegExp(`HTTP ${code}`));
    assert.match(text(response), code === 401 ? /ONECLICK_API_KEY/ : /may not permit/);
    assert.doesNotMatch(text(response), /test-key/);
  }
  for (const [status, header, delay] of [
    [429, "60", 60], [503, "Thu, 01 Jan 1970 00:00:00 GMT", 0],
    [503, "test-key", undefined], [429, "-1", undefined],
    [503, "99999999999999999999", undefined], [429, undefined, undefined],
  ]) {
    fail = status;
    retryHeader = header;
    const before = calls.length;
    const result = await client.callTool({ name: "list_tables", arguments: {} });
    assert.equal(result.isError, true);
    assert.equal(calls.length, before + 1);
    assert.match(text(result), new RegExp(`HTTP ${status}`));
    assert.doesNotMatch(text(result), /test-key/);
    if (delay === undefined) assert.doesNotMatch(text(result), /Retry-After/);
    else assert.ok(text(result).includes(`Retry-After: ${delay} seconds`));
  }
  const beforeWrite = calls.length;
  retryHeader = "5";
  fail = 503;
  const failure = await client.callTool({ name: "send_email", arguments: { to: "ada@example.com", subject: "Hello", text: "Welcome" } });
  assert.equal(failure.isError, true);
  assert.equal(calls.length, beforeWrite + 1);
  assert.match(text(failure), /Retry-After: 5 seconds/);
  assert.match(text(failure), /HTTP 503.*may have taken effect/);
  assert.doesNotMatch(text(failure), /test-key/);
});
