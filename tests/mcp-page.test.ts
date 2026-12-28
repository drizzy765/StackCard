import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import McpPage from "@/app/mcp/page";
import {
  CLAUDE_CODE_MCP_CONFIG,
  CURSOR_MCP_CONFIG,
  MCP_BOUNDED_CARD_EXAMPLE_REQUEST,
  MCP_BOUNDED_CARD_EXAMPLE_RESPONSE,
  MCP_CLAUDE_CLI_COMMAND,
  MCP_RUN_COMMAND,
  MCP_TOOL_DOCS,
} from "@/lib/mcp-content";

const SENSITIVE_FIELD = /^(pan|cvv|cvc|card_?number|number|expiry|exp|track1|track2)$/i;
const SENSITIVE_FIELD_KEYS = [
  "pan",
  "cvv",
  "cvc",
  "card_number",
  "cardNumber",
  "number",
  "expiry",
  "exp",
  "track1",
  "track2",
];

function renderPage(): string {
  return renderToStaticMarkup(createElement(McpPage));
}

function decodeMarkup(html: string): string {
  return html
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      keys.push(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

describe("/mcp page", () => {
  it("documents all four stackcard-mcp tools with inputs and outputs", () => {
    const html = renderPage();
    const text = decodeMarkup(html);

    expect(MCP_TOOL_DOCS).toHaveLength(4);
    for (const tool of MCP_TOOL_DOCS) {
      expect(text).toContain(tool.name);
      expect(text).toContain(tool.title);
      expect(text).toContain(tool.description);
      for (const input of tool.inputs) {
        expect(text).toContain(input.name);
        expect(text).toContain(input.description);
      }
      for (const output of tool.outputs) {
        expect(text).toContain(output.name);
        expect(text).toContain(output.description);
      }
    }
    expect(text).toContain("quote_cross_chain_funding");
    expect(text).toContain("request_bounded_virtual_card");
    expect(text).toContain("get_spend_guard_status");
    expect(text).toContain("freeze_virtual_card");
    expect(text).toContain("Claude Code");
    expect(text).toContain("Cursor");
    expect(text).toContain("Hermes");
    expect(text).toMatch(/caps and a merchant allowlist are required/i);
    expect(text).toMatch(/micro-probe protection and the velocity burst breaker are forced on/i);
    expect(text).toMatch(/raw PAN\/CVV is never returned/i);
  });

  it("renders accurate copyable config snippets and the run command from the README", () => {
    const html = renderPage();
    const text = decodeMarkup(html);

    expect(text).toContain(MCP_RUN_COMMAND);
    expect(MCP_RUN_COMMAND).toBe("npm run --silent mcp");
    expect(text).toContain("npm run --silent mcp");
    expect(text).toContain(CLAUDE_CODE_MCP_CONFIG);
    expect(text).toContain(CURSOR_MCP_CONFIG);
    expect(text).toContain(MCP_CLAUDE_CLI_COMMAND);
    expect(CLAUDE_CODE_MCP_CONFIG).toContain('"args": ["run", "--silent", "mcp"]');
    expect(CLAUDE_CODE_MCP_CONFIG).toContain('"STACKCARD_MCP_MODE": "sandbox"');

    // Copy buttons are present for the run command and config snippets.
    expect(html).toContain("Copy command");
    expect(html).toContain("Copy JSON");
  });

  it("shows an example response with cardId and funding details and no PAN/CVV fields", () => {
    const html = renderPage();
    const text = decodeMarkup(html);

    expect(text).toContain("Example");
    expect(text).toContain("example");
    expect(text).toContain("cardId");
    expect(text).toContain(MCP_BOUNDED_CARD_EXAMPLE_RESPONSE.cardId);
    expect(text).toContain(MCP_BOUNDED_CARD_EXAMPLE_RESPONSE.funding.paymentId);
    expect(text).toContain(MCP_BOUNDED_CARD_EXAMPLE_RESPONSE.funding.payAddress);
    expect(text).toContain("funding");
    expect(text).toContain(JSON.stringify(MCP_BOUNDED_CARD_EXAMPLE_REQUEST.perTxCapUsd));
    expect(text).toContain(MCP_BOUNDED_CARD_EXAMPLE_REQUEST.allowedMerchants[0]);

    // Neither the example payload nor any documented output lists PAN/CVV fields.
    const exampleKeys = collectKeys(MCP_BOUNDED_CARD_EXAMPLE_RESPONSE);
    expect(exampleKeys.filter((key) => SENSITIVE_FIELD.test(key))).toEqual([]);
    for (const tool of MCP_TOOL_DOCS) {
      for (const output of tool.outputs) {
        for (const part of output.name.split(/[\/\s,]+/)) {
          expect(part).not.toMatch(SENSITIVE_FIELD);
        }
      }
    }

    // The rendered page never exposes a sensitive field or a 16-digit PAN value.
    for (const field of SENSITIVE_FIELD_KEYS) {
      expect(text).not.toMatch(new RegExp(`"${field}"\\s*:`, "i"));
    }
    expect(text).not.toMatch(/\b\d{16}\b/);
    expect(text).toMatch(/raw PAN\/CVV is never returned/i);
    expect(text).toContain("No raw PAN/CVV");
  });
});
