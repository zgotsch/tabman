import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { resolveMcpAddress } from "@tabman/shared";

export async function startMcpServer({
  callHost,
}: {
  callHost: (method: string, params: unknown) => Promise<unknown>;
}) {
  const { host, port } = resolveMcpAddress();

  const server = new McpServer({
    name: "tabman-mcp",
    version: "0.1.0",
  });

  const passthroughObject = z.object({}).passthrough();

  server.registerTool(
    "tabs.query",
    {
      description: "Query tabs (Chrome tabs.query)",
      inputSchema: passthroughObject,
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const result = await callHost("tabs.query", params);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.get",
    {
      description: "Get a tab by ID (Chrome tabs.get)",
      inputSchema: z.object({ tabId: z.number() }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const result = await callHost("tabs.get", params);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.update",
    {
      description: "Update a tab (Chrome tabs.update)",
      inputSchema: z.object({
        tabId: z.number(),
        updateProperties: passthroughObject,
      }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const result = await callHost("tabs.update", params);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.create",
    {
      description: "Create a tab (Chrome tabs.create)",
      inputSchema: z.object({ createProperties: passthroughObject }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const result = await callHost("tabs.create", params);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.remove",
    {
      description: "Remove/close tabs (Chrome tabs.remove)",
      inputSchema: z.object({
        tabIds: z.union([z.number(), z.array(z.number())]),
      }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const tabIds = Array.isArray(params.tabIds)
        ? params.tabIds
        : [params.tabIds];
      const result = await callHost("tabs.remove", { tabIds });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.move",
    {
      description: "Move tabs (Chrome tabs.move)",
      inputSchema: z.object({
        tabIds: z.union([z.number(), z.array(z.number())]),
        moveProperties: passthroughObject,
      }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const tabIds = Array.isArray(params.tabIds)
        ? params.tabIds
        : [params.tabIds];
      const result = await callHost("tabs.move", {
        tabIds,
        moveProperties: params.moveProperties,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.group",
    {
      description: "Group tabs (Chrome tabs.group)",
      inputSchema: z.object({
        tabIds: z.union([z.number(), z.array(z.number())]),
        groupId: z.number().optional(),
        createProperties: passthroughObject.optional(),
      }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const tabIds = Array.isArray(params.tabIds)
        ? params.tabIds
        : [params.tabIds];
      const result = await callHost("tabs.group", {
        tabIds,
        groupId: params.groupId,
        createProperties: params.createProperties,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  server.registerTool(
    "tabs.ungroup",
    {
      description: "Ungroup tabs (Chrome tabs.ungroup)",
      inputSchema: z.object({
        tabIds: z.union([z.number(), z.array(z.number())]),
      }),
      outputSchema: z.object({ result: z.unknown() }),
    },
    async (params) => {
      const tabIds = Array.isArray(params.tabIds)
        ? params.tabIds
        : [params.tabIds];
      const result = await callHost("tabs.ungroup", { tabIds });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    },
  );

  const transport = new WebStandardStreamableHTTPServerTransport();
  await server.connect(transport);

  Bun.serve({
    hostname: host,
    port,
    fetch: (request) => transport.handleRequest(request),
  });

  console.error(`MCP server listening on http://${host}:${port}/`);
}
