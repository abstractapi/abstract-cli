import { isErrorCode, lookupError, type CliError } from "../errors.js";
import type { Io } from "../io.js";
import { VERSION } from "../version.js";
import { notSignedIn } from "./oauth.js";
import { accountSession, type AccountSession } from "./session.js";

/**
 * Account mode's transport: MCP tool calls over Streamable HTTP, with the Account's bearer token.
 * The Abstract MCP is stateless and answers JSON, so this client is a few JSON-RPC requests; it
 * reads an event stream too, in case the server sends one.
 */

const PROTOCOL_VERSION = "2025-06-18";
/** A list of 10 email addresses can take a while: the MCP looks them up at once, each up to 20 s. */
const TIMEOUT_MS = 60_000;
/** Where a failed tool call names its error code. */
const ERROR_CODE_META = "com.abstractapi/error_code";
const UPDATE = "Update it with `npm install -g @abstractapi/cli@latest` (or your package manager), then try again.";

export type ToolResult = { content?: { type: string; text?: string }[]; isError?: boolean; _meta?: Record<string, unknown> };

type JsonRpcMessage = { jsonrpc: "2.0"; id?: number; result?: unknown; error?: { code: number; message: string } };

export class McpClient {
  private nextId = 1;
  private ready: Promise<void> | undefined;
  private protocolVersion: string | undefined;
  private sessionId: string | undefined;
  private tools: Promise<Map<string, ReadonlySet<string>>> | undefined;

  constructor(
    private readonly session: AccountSession,
    private readonly userAgent: string,
  ) {}

  /**
   * Call a tool, and give its text. A failed call (`isError`, or a result the CLI cannot use) is a
   * CliError with the MCP's code when it names one the CLI knows.
   */
  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    this.ready ??= this.initialize();
    await this.ready;
    const result = (await this.request("tools/call", { name, arguments: args })) as ToolResult;
    const text = (result.content ?? []).flatMap((item) => (item.type === "text" && typeof item.text === "string" ? [item.text] : [])).join("\n");
    const code = result._meta?.[ERROR_CODE_META];
    if (result.isError || code !== undefined) throw toolError(typeof code === "string" ? code : undefined, text);
    return text;
  }

  /**
   * The input names a tool lists (`inputSchema.properties`), from one `tools/list` per run. The
   * MCP drops an argument it does not list without an error, so the CLI sends `fields` or
   * `country` only to a tool that lists it. Empty for a tool the MCP does not list.
   */
  async toolInputs(name: string): Promise<ReadonlySet<string>> {
    this.tools ??= this.listTools();
    return (await this.tools).get(name) ?? new Set();
  }

  private async listTools(): Promise<Map<string, ReadonlySet<string>>> {
    this.ready ??= this.initialize();
    await this.ready;
    const tools = new Map<string, ReadonlySet<string>>();
    let cursor: string | undefined;
    // A few pages at most: the Abstract MCP lists five tools on one.
    for (let page = 0; page < 10; page++) {
      const result = (await this.request("tools/list", cursor === undefined ? {} : { cursor })) as {
        tools?: { name?: unknown; inputSchema?: { properties?: unknown } }[];
        nextCursor?: unknown;
      };
      for (const tool of Array.isArray(result?.tools) ? result.tools : []) {
        const properties = tool?.inputSchema?.properties;
        if (typeof tool?.name === "string")
          tools.set(tool.name, new Set(properties && typeof properties === "object" ? Object.keys(properties) : []));
      }
      if (typeof result?.nextCursor !== "string" || result.nextCursor === "") break;
      cursor = result.nextCursor;
    }
    return tools;
  }

  private async initialize(): Promise<void> {
    const result = (await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "abstractapi-cli", version: VERSION },
    })) as { protocolVersion?: unknown };
    this.protocolVersion = typeof result?.protocolVersion === "string" ? result.protocolVersion : PROTOCOL_VERSION;
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  private async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++;
    const message = await this.post({ jsonrpc: "2.0", id, method, params });
    if (message?.error) {
      // The server no longer knows the tool or its arguments: this CLI is older than the server.
      if (message.error.code === -32602 || message.error.code === -32601)
        throw lookupError("cli_outdated", `This version of the Abstract CLI (${VERSION}) no longer matches the Abstract API server. ${UPDATE}`);
      throw lookupError("upstream_error", `The Abstract API server failed (${message.error.message}). Try again in a moment.`);
    }
    if (!message || !("result" in message)) throw lookupError("upstream_error", "The Abstract API server gave no answer. Try again in a moment.");
    return message.result;
  }

  /** POST one JSON-RPC message. A 401 refreshes the access token, then tries once more. */
  private async post(body: Record<string, unknown>): Promise<JsonRpcMessage | undefined> {
    for (let attempt = 1; ; attempt++) {
      const token = await this.session.accessToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "User-Agent": this.userAgent,
      };
      if (this.protocolVersion) headers["MCP-Protocol-Version"] = this.protocolVersion;
      if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
      let response: Response;
      try {
        response = await fetch(this.session.resource, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        const timedOut = error instanceof DOMException && error.name === "TimeoutError";
        throw lookupError(
          "network_error",
          timedOut
            ? `The Abstract API server did not answer in ${TIMEOUT_MS / 1000} seconds. Try again in a minute.`
            : "Could not reach the Abstract API server. Check your network connection, then try again.",
        );
      }
      if (response.status === 401) {
        if (attempt === 1) {
          await this.session.refresh(token);
          continue;
        }
        throw notSignedIn("The Abstract API server refused your sign-in. Run `abstractapi login` to sign in again.");
      }
      if (response.status === 403)
        throw notSignedIn("Your sign-in does not allow this. Run `abstractapi login` to sign in again and allow it.");
      if (response.status === 429) throw lookupError("too_many_requests", "The Abstract API server is rate limiting you. Try again in a moment.");
      if (!response.ok) throw lookupError("upstream_error", `The Abstract API server answered HTTP ${response.status}. Try again in a moment.`);

      const sessionId = response.headers.get("mcp-session-id");
      if (sessionId) this.sessionId = sessionId;
      if (body.id === undefined) return undefined;
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("text/event-stream")) return fromEventStream(await response.text(), body.id as number);
      return (await response.json().catch(() => undefined)) as JsonRpcMessage | undefined;
    }
  }
}

/** The message with this id among the stream's `data:` events. */
function fromEventStream(text: string, id: number): JsonRpcMessage | undefined {
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      const message = JSON.parse(data) as JsonRpcMessage;
      if (message.id === id) return message;
    } catch {
      // Not JSON: not a message.
    }
  }
  return undefined;
}

/** A failed tool call as a CliError: the MCP's code when the CLI knows it, else a server error. */
function toolError(code: string | undefined, text: string): CliError {
  const message = errorMessage(text) || "The Abstract API server failed. Try again in a moment.";
  if (code === "grant_revoked") return notSignedIn("Your sign-in was revoked. Run `abstractapi login` to sign in again.");
  // An account that only has keys of the earlier APIs: the MCP and Account mode cannot use them.
  if (code === "legacy_only") return lookupError("no_api_key", message);
  if (code !== undefined && isErrorCode(code)) return lookupError(code, message);
  return lookupError("upstream_error", message);
}

/** A failed call's text: `error.message` when the MCP answers `{ trace_id, error: { code, message } }`, else the text as-is. */
function errorMessage(text: string): string {
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } } | null)?.error?.message;
    if (typeof message === "string" && message) return message;
  } catch {
    // Plain text.
  }
  return text;
}

const clients = new WeakMap<Io, Promise<McpClient | undefined>>();

/** This run's MCP client, or undefined when the user has not signed in. One per run, shared by `check`'s products. */
export function accountClient(io: Io, userAgent: string): Promise<McpClient | undefined> {
  let client = clients.get(io);
  if (!client) {
    client = accountSession(io).then((session) => (session ? new McpClient(session, userAgent) : undefined));
    clients.set(io, client);
  }
  return client;
}
