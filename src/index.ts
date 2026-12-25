#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

const readOnly = process.env.ONECLICK_MCP_READ_ONLY;
if (readOnly !== undefined && readOnly !== "true" && readOnly !== "false") {
  console.error('ONECLICK_MCP_READ_ONLY must be "true" or "false".');
  process.exitCode = 1;
} else {
  try {
    await createServer(undefined, { readOnly: readOnly === "true" }).connect(new StdioServerTransport());
  } catch {
    console.error("OneClick MCP server could not start.");
    process.exitCode = 1;
  }
}
