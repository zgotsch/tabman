import Anthropic from "@anthropic-ai/sdk";
import { resolveClaudeApiKey } from "@tabman/shared";

type ChatMessage = { role: "user" | "assistant"; content: string };

type ToolDefinition = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
};

const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "tabs__list",
    description: "List tabs (optionally for a window)",
    input_schema: {
      type: "object",
      properties: { windowId: { type: "number" } },
      additionalProperties: false
    }
  },
  {
    name: "tabs__get",
    description: "Get a tab by id",
    input_schema: {
      type: "object",
      properties: { tabId: { type: "number" } },
      required: ["tabId"],
      additionalProperties: false
    }
  },
  {
    name: "windows__list",
    description: "List windows",
    input_schema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: "groups__list",
    description: "List tab groups (optionally for a window)",
    input_schema: {
      type: "object",
      properties: { windowId: { type: "number" } },
      additionalProperties: false
    }
  },
  {
    name: "tabs__activate",
    description: "Activate a tab",
    input_schema: {
      type: "object",
      properties: { tabId: { type: "number" } },
      required: ["tabId"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__open",
    description: "Open a new tab",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string" },
        windowId: { type: "number" },
        active: { type: "boolean" }
      },
      required: ["url"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__close",
    description: "Close tabs",
    input_schema: {
      type: "object",
      properties: { tabIds: { type: "array", items: { type: "number" } } },
      required: ["tabIds"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__move",
    description: "Move tabs to window/index",
    input_schema: {
      type: "object",
      properties: {
        tabIds: { type: "array", items: { type: "number" } },
        windowId: { type: "number" },
        index: { type: "number" }
      },
      required: ["tabIds"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__pin",
    description: "Pin or unpin tabs",
    input_schema: {
      type: "object",
      properties: {
        tabIds: { type: "array", items: { type: "number" } },
        pinned: { type: "boolean" }
      },
      required: ["tabIds", "pinned"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__ungroup",
    description: "Ungroup tabs",
    input_schema: {
      type: "object",
      properties: { tabIds: { type: "array", items: { type: "number" } } },
      required: ["tabIds"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__group__ensure",
    description: "Ensure a group exists and add tabs",
    input_schema: {
      type: "object",
      properties: {
        tabIds: { type: "array", items: { type: "number" } },
        title: { type: "string" },
        color: { type: "string" },
        windowId: { type: "number" }
      },
      required: ["tabIds", "title"],
      additionalProperties: false
    }
  },
  {
    name: "tabs__group__move",
    description: "Move tabs to a group (groupId: -1 to ungroup)",
    input_schema: {
      type: "object",
      properties: {
        tabIds: { type: "array", items: { type: "number" } },
        groupId: { type: "number" }
      },
      required: ["tabIds", "groupId"],
      additionalProperties: false
    }
  },
  {
    name: "groups__update",
    description: "Update a tab group",
    input_schema: {
      type: "object",
      properties: {
        groupId: { type: "number" },
        title: { type: "string" },
        color: { type: "string" },
        collapsed: { type: "boolean" }
      },
      required: ["groupId"],
      additionalProperties: false
    }
  },
  {
    name: "groups__delete",
    description: "Delete a group",
    input_schema: {
      type: "object",
      properties: { groupId: { type: "number" } },
      required: ["groupId"],
      additionalProperties: false
    }
  }
];

const TOOL_NAME_MAP: Record<string, string> = {
  tabs__list: "tabs.list",
  tabs__get: "tabs.get",
  windows__list: "windows.list",
  groups__list: "groups.list",
  tabs__activate: "tabs.activate",
  tabs__open: "tabs.open",
  tabs__close: "tabs.close",
  tabs__move: "tabs.move",
  tabs__pin: "tabs.pin",
  tabs__ungroup: "tabs.ungroup",
  tabs__group__ensure: "tabs.group.ensure",
  tabs__group__move: "tabs.group.move",
  groups__update: "groups.update",
  groups__delete: "groups.delete"
};

export async function runChatAgent({
  systemPrompt,
  userPrompt,
  history,
  model,
  callTool,
  onEvent
}: {
  systemPrompt: string;
  userPrompt: string;
  history: ChatMessage[];
  model: string;
  callTool: (name: string, params: unknown) => Promise<unknown>;
  onEvent?: (event: { type: "tool_call" | "tool_result"; name: string; payload: unknown }) => void;
}): Promise<{ responseText: string; toolTrace: string[] }>
{
  const apiKey = resolveClaudeApiKey(process.env);
  if (!apiKey) {
    const error = new Error("Claude API key is required");
    (error as Error & { code?: string }).code = "CLAUDE_UNAVAILABLE";
    throw error;
  }

  const client = new Anthropic({ apiKey });

  const messages: Anthropic.MessageParam[] = [];
  for (const entry of history) {
    messages.push({ role: entry.role, content: entry.content });
  }
  messages.push({ role: "user", content: userPrompt });

  const toolTrace: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 1024,
      system: systemPrompt,
      messages,
      betas: ["structured-outputs-2025-11-13"],
      tools: TOOL_DEFINITIONS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        strict: true,
        input_schema: tool.input_schema
      }))
    });

    const toolUses = response.content.filter((block) => block.type === "tool_use");
    if (toolUses.length === 0) {
      const text = response.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("")
        .trim();
      return { responseText: text, toolTrace };
    }

    messages.push({
      role: "assistant",
      content: response.content
    });

    for (const toolUse of toolUses) {
      if (toolUse.type !== "tool_use") {
        continue;
      }
      const mappedName = TOOL_NAME_MAP[toolUse.name] ?? toolUse.name;
      toolTrace.push(`tool: ${mappedName}(${JSON.stringify(toolUse.input)})`);
      if (onEvent) {
        onEvent({ type: "tool_call", name: mappedName, payload: toolUse.input });
      }
      let result: unknown;
      let isError = false;
      try {
        result = await callTool(mappedName, toolUse.input);
      } catch (error) {
        isError = true;
        const err = error as Error & { code?: string };
        result = { error: { code: err.code || "INTERNAL", message: err.message } };
      }
      toolTrace.push(`result: ${mappedName} -> ${JSON.stringify(result)}`);
      if (onEvent) {
        onEvent({ type: "tool_result", name: mappedName, payload: result });
      }
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: toolUse.id,
            is_error: isError,
            content: JSON.stringify(result)
          }
        ]
      });
    }
  }

  return { responseText: "Done.", toolTrace };
}
