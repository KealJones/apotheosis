// Wire protocol between /api/chat (NDJSON stream, one event per line) and the
// chat UI. Client-safe: no server imports.

export type ChatEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; content: string; isError: boolean }
  | { type: "permission_request"; requestId: string; toolCallId: string; name: string; input: unknown }
  | { type: "permission_resolved"; requestId: string; allowed: boolean }
  | { type: "error"; message: string; authProblem?: boolean }
  | { type: "done" };

// Which tools run without a confirmation: shared with background runs in core.
export { displayToolName, isReadOnlyConnectorTool, isReadOnlyTool } from "@apotheosis/core/tool-policy";
