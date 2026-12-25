#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, toolNames } from "./server.js";

const readOnly = process.env.ONECLICK_MCP_READ_ONLY;
const allowed = process.env.ONECLICK_MCP_ALLOWED_TOOLS;
const allowedNames = allowed === undefined ? undefined : allowed.split(",").map((name) => name.trim());
const supportedNames: readonly string[] = toolNames;
if (readOnly !== undefined && readOnly !== "true" && readOnly !== "false") {
  console.error('ONECLICK_MCP_READ_ONLY must be "true" or "false".');
  process.exitCode = 1;
} else if (allowedNames !== undefined && (
  allowedNames.some((name) => !supportedNames.includes(name)) ||
  new Set(allowedNames).size !== allowedNames.length
)) {
  console.error("ONECLICK_MCP_ALLOWED_TOOLS must be a comma-separated list of distinct supported tool names.");
  process.exitCode = 1;
} else {
  try {
    await createServer(undefined, {
      readOnly: readOnly === "true",
      ...(allowedNames === undefined ? {} : { allowedTools: new Set(allowedNames) }),
    }).connect(new StdioServerTransport());
  } catch {
    console.error("OneClick MCP server could not start.");
    process.exitCode = 1;
  }
}
