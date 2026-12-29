"use client";

import { CopyButton } from "@/components/ui";
import { IconCheck, IconLock, IconShield, IconWallet } from "@/components/icons";
import {
  CLAUDE_CODE_MCP_CONFIG,
  CURSOR_MCP_CONFIG,
  MCP_BOUNDED_CARD_EXAMPLE_REQUEST,
  MCP_BOUNDED_CARD_EXAMPLE_RESPONSE,
  MCP_CLAUDE_CLI_COMMAND,
  MCP_RUN_COMMAND,
  MCP_TOOL_DOCS,
  type McpToolDoc,
} from "@/lib/mcp-content";

const EXAMPLE_REQUEST_JSON = JSON.stringify(MCP_BOUNDED_CARD_EXAMPLE_REQUEST, null, 2);
const EXAMPLE_RESPONSE_JSON = JSON.stringify(MCP_BOUNDED_CARD_EXAMPLE_RESPONSE, null, 2);

function modeTone(mode: McpToolDoc["mode"]): string {
  if (mode === "Read-only") return "pill-info";
  if (mode === "Emergency") return "pill-danger";
  return "pill-gold";
}

export function McpView() {
  const exampleGuard = MCP_BOUNDED_CARD_EXAMPLE_RESPONSE.guard;

  return (
    <div className="mcp-page">
      <header className="page-head">
        <span className="eyebrow">Agents / MCP</span>
        <h1 className="page-title">
          Bounded virtual cards for <span className="gold-accent">zero-trust agents.</span>
        </h1>
        <p className="page-lead">
          stackcard-mcp is a stdio Model Context Protocol server for Claude Code, Cursor, and
          Hermes. Agents can quote cross-chain funding, request bounded virtual cards, inspect
          Spend Guard status, and freeze a virtual card. Caps and a merchant allowlist are
          required, micro-probe protection and the velocity burst breaker are forced on, and
          raw PAN/CVV is never returned. Spend Guard uses saved rules after an approved charge;
          the triggering charge still goes through.
        </p>
      </header>

      <section className="surface-panel mcp-run-panel" aria-label="Run stackcard-mcp">
        <div className="mcp-run-copy">
          <span className="meta-label">Run locally</span>
          <code className="mono">{MCP_RUN_COMMAND}</code>
          <CopyButton value={MCP_RUN_COMMAND} label="Copy command" className="btn-outline" />
        </div>
        <p className="field-hint">
          Use <code className="mono">npm run --silent mcp</code> in MCP client configs so
          npm&apos;s startup banner is not written to stdout and does not corrupt the JSON-RPC
          stream. The server reads <code className="mono">RELAY_API_KEY</code>,{" "}
          <code className="mono">VIBED_LIVE_API_KEY</code> (or{" "}
          <code className="mono">VIBED_TEST_API_KEY</code> with{" "}
          <code className="mono">STACKCARD_MCP_MODE=sandbox</code>), and{" "}
          <code className="mono">DATABASE_URL</code> from the process environment or a local{" "}
          <code className="mono">.env</code>; values are never logged or returned by tools.
        </p>
      </section>

      <section className="surface-panel mcp-zero-trust" aria-labelledby="zero-trust-title">
        <div className="panel-head">
          <div>
            <span className="section-kicker">Zero trust by construction</span>
            <h2 className="panel-title panel-title-lg" id="zero-trust-title">
              What the agent must supply — and what it never sees.
            </h2>
          </div>
          <IconShield width={18} height={18} className="panel-icon-gold" />
        </div>
        <div className="mcp-zero-trust-grid">
          <div className="mcp-zero-trust-item">
            <IconWallet width={18} height={18} />
            <strong>Caps are required</strong>
            <span>
              <code className="mono">perTxCapUsd</code> and{" "}
              <code className="mono">dailyCapUsd</code> must be explicit positive numbers.
              Missing, zero, negative, or infinite caps are rejected.
            </span>
          </div>
          <div className="mcp-zero-trust-item">
            <IconCheck width={18} height={18} />
            <strong>Allowlist is required</strong>
            <span>
              <code className="mono">allowedMerchants</code> must be a non-empty list of
              merchant names. Names ignore case, spaces, and punctuation; a whole-word or
              four-character prefix match is accepted. Empty lists and wildcard entries are rejected, so unrestricted virtual
              cards cannot be requested.
            </span>
          </div>
          <div className="mcp-zero-trust-item">
            <IconShield width={18} height={18} />
            <strong>Breakers are forced on</strong>
            <span>
              {`Micro-probe protection defaults to $${exampleGuard.microProbeThresholdUsd?.toFixed(2)}: one small purchase passes, then a second non-allowlisted charge within 10 minutes trips it. Velocity (${exampleGuard.velocityMaxTx} tx / ${exampleGuard.velocityWindowSec}s) is also on; callers cannot disable either breaker.`}
            </span>
          </div>
          <div className="mcp-zero-trust-item">
            <IconLock width={18} height={18} />
            <strong>No raw PAN/CVV</strong>
            <span>
              Responses return the virtual card id, funding deposit details, and guard summary
              only. Raw PAN/CVV, card number, expiry date, and security code are never returned.
            </span>
          </div>
        </div>
      </section>

      <section className="mcp-tools-section" aria-labelledby="tools-title">
        <div className="section-head">
          <span className="section-kicker">Tool surface</span>
          <h2 id="tools-title">The four stackcard-mcp tools.</h2>
          <p>
            Inputs and outputs mirror <code className="mono">src/mcp/server.ts</code>. Every tool
            description and response uses the term <strong>virtual card</strong>.
          </p>
        </div>

        <div className="mcp-tools-list">
          {MCP_TOOL_DOCS.map((tool) => (
            <article className="surface-panel mcp-tool-card" key={tool.name}>
              <div className="mcp-tool-head">
                <div className="mcp-tool-head-copy">
                  <code className="mono mcp-tool-name">{tool.name}</code>
                  <h3 className="panel-title">{tool.title}</h3>
                </div>
                <span className={`pill ${modeTone(tool.mode)}`}>{tool.mode}</span>
              </div>
              <p className="panel-sub">{tool.description}</p>

              <div className="mcp-tool-io-grid">
                <div className="mcp-io-panel">
                  <span className="meta-label">Inputs</span>
                  <div className="mcp-input-list">
                    {tool.inputs.map((input) => (
                      <div className="mcp-input-row" key={input.name}>
                        <div className="mcp-input-head">
                          <code className="mono">{input.name}</code>
                          <span className={`mcp-req mcp-req-${input.requirement}`}>
                            {input.requirement}
                          </span>
                        </div>
                        <code className="mono mcp-input-type">{input.type}</code>
                        <span className="field-hint">{input.description}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mcp-io-panel">
                  <span className="meta-label">Outputs</span>
                  <ul className="mcp-output-list">
                    {tool.outputs.map((output) => (
                      <li key={output.name}>
                        <code className="mono">{output.name}</code>
                        <span>{output.description}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mcp-config-section" aria-labelledby="connect-title">
        <div className="section-head">
          <span className="section-kicker">Connect</span>
          <h2 id="connect-title">Plug stackcard-mcp into Claude Code or Cursor.</h2>
          <p>
            Copy the config into your project. Set{" "}
            <code className="mono">STACKCARD_MCP_MODE=live</code> (or omit it) only when you
            intend the agent to create live virtual card funding orders.
          </p>
        </div>

        <div className="mcp-config-grid">
          <article className="surface-panel mcp-config-card">
            <div className="panel-head">
              <div>
                <h3 className="panel-title">Claude Code</h3>
                <p className="panel-sub">
                  Add a project-scoped <code className="mono">.mcp.json</code> in the repository
                  root, or register it from the CLI.
                </p>
              </div>
              <CopyButton
                value={CLAUDE_CODE_MCP_CONFIG}
                label="Copy JSON"
                className="btn-outline"
              />
            </div>
            <pre className="code-block">
              <code>{CLAUDE_CODE_MCP_CONFIG}</code>
            </pre>
            <div className="mcp-cli-row">
              <code className="mono">{MCP_CLAUDE_CLI_COMMAND}</code>
              <CopyButton
                value={MCP_CLAUDE_CLI_COMMAND}
                label="Copy command"
                className="btn-outline"
              />
            </div>
          </article>

          <article className="surface-panel mcp-config-card">
            <div className="panel-head">
              <div>
                <h3 className="panel-title">Cursor</h3>
                <p className="panel-sub">
                  Add to <code className="mono">.cursor/mcp.json</code> with the StackCard
                  repository open as the workspace.
                </p>
              </div>
              <CopyButton value={CURSOR_MCP_CONFIG} label="Copy JSON" className="btn-outline" />
            </div>
            <pre className="code-block">
              <code>{CURSOR_MCP_CONFIG}</code>
            </pre>
          </article>
        </div>
      </section>

      <section className="surface-panel mcp-example-section" aria-labelledby="example-title">
        <div className="panel-head">
          <div>
            <span className="section-kicker">Example</span>
            <h2 className="panel-title panel-title-lg" id="example-title">
              request_bounded_virtual_card · example
            </h2>
            <p className="panel-sub">
              An agent asks for a bounded virtual card with explicit caps and a single allowed
              merchant. The response contains the virtual card id and funding deposit details
              only — never raw PAN/CVV, card number, expiry, or security code.
            </p>
          </div>
          <span className="pill pill-gold">Example</span>
        </div>

        <div className="mcp-example-grid">
          <div>
            <div className="mcp-example-head">
              <span className="meta-label">Request · example</span>
              <CopyButton
                value={EXAMPLE_REQUEST_JSON}
                label="Copy"
                className="btn-outline"
              />
            </div>
            <pre className="code-block">
              <code>{EXAMPLE_REQUEST_JSON}</code>
            </pre>
          </div>
          <div>
            <div className="mcp-example-head">
              <span className="meta-label">Response · example</span>
              <CopyButton
                value={EXAMPLE_RESPONSE_JSON}
                label="Copy"
                className="btn-outline"
              />
            </div>
            <pre className="code-block">
              <code>{EXAMPLE_RESPONSE_JSON}</code>
            </pre>
          </div>
        </div>

        <ul className="mcp-example-points">
          <li>
            <IconCheck width={15} height={15} />
            <span>
              <code className="mono">cardId</code> identifies the bounded virtual card.
            </span>
          </li>
          <li>
            <IconCheck width={15} height={15} />
            <span>
              <code className="mono">funding</code> returns the payment id, pay amount, currency,
              network, Solana pay address, checkout links, and expiry.
            </span>
          </li>
          <li>
            <IconLock width={15} height={15} />
            <span>
              No raw PAN/CVV, card number, expiry date, or security code appears in the example
              response.
            </span>
          </li>
        </ul>
      </section>
    </div>
  );
}
