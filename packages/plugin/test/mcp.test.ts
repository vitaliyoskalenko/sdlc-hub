import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { createHubMcp, type ToolContext } from "../src/index.ts";

const ctx = { open: () => ({ root: "", view: null as never, issues: [{ level: "error", file: ".hub/config.yaml", message: "The file is missing" }] }), user: () => "olena.k", assistant: "claude", saver: () => null as never, now: () => new Date() } as ToolContext;

async function connect(more: Partial<ToolContext> = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createHubMcp({ ...ctx, ...more }).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}

describe("the hub MCP server", () => {
  it("lists the tools with their inputs", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["hub_adopt_plan", "hub_adopt_save", "hub_bug", "hub_cases", "hub_cases_add", "hub_confirm", "hub_connected", "hub_contract", "hub_copy_plan", "hub_decide", "hub_link", "hub_new", "hub_next", "hub_push", "hub_qa", "hub_record", "hub_release", "hub_release_edit", "hub_reply", "hub_return", "hub_signoff", "hub_status", "hub_test", "hub_tools", "hub_tools_fix", "hub_update_branch", "hub_validation", "hub_verdicts"]);
    expect(tools.find((t) => t.name === "hub_return")!.inputSchema.required).toEqual(["step", "slug", "reason"]);
    expect(tools.find((t) => t.name === "hub_status")!.annotations?.readOnlyHint).toBe(true);
  });
  it("answers a call with the tool's text, marked as an error when it is one", async () => {
    const client = await connect();
    const r = await client.callTool({ name: "hub_status", arguments: {} });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]!.text).toContain(".hub/config.yaml: The file is missing");
  });
  it("takes the newest main before it says where a feature is, and says so when it could not", async () => {
    const order: string[] = [];
    const client = await connect({
      open: () => (order.push("read"), ctx.open()),
      refresh: async () => (order.push("pull"), "This answer may be old: the git host did not answer."),
    });
    const r = await client.callTool({ name: "hub_next", arguments: { slug: "a" } });
    expect(order).toEqual(["pull", "read"]);
    expect((r.content as { text: string }[])[0]!.text).toMatch(/The file is missing\n\nThis answer may be old: the git host did not answer\.$/);
  });
});
