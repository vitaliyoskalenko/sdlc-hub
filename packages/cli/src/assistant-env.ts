// The environment of an assistant the hub starts: the console's, a headless validation, the checks and setup of the
// person's tools. When the hub itself runs inside a Claude Code session (hub serve typed in Claude Code's terminal, or
// in an IDE's), that session's markers are in the hub's environment. A Claude Code started with them takes itself for
// a sub-session of it and saves no transcript, so the hub's hooks record no usage; it also talks to the parent's
// socket. The markers go; the person's own settings (CLAUDE_CODE_USE_BEDROCK, ANTHROPIC_MODEL and the like) stay.

const MARKERS = new Set([
  "CLAUDECODE",
  "CLAUDE_PID",
  "AI_AGENT",
  "CLAUDE_EFFORT",
  "CLAUDE_AGENT_SDK_VERSION",
  "MCP_CONNECTION_NONBLOCKING",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_CODE_ENABLE_TASKS",
  "CLAUDE_CODE_EMIT_STARTUP_TIMING",
  "CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING",
  "CLAUDE_CODE_QUESTION_PREVIEW_FORMAT",
]);

export function assistantEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !MARKERS.has(k)));
}
