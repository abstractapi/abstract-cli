import { readAccount, saveAccount, type AccountRecord, type Tokens } from "../credentials.js";
import type { Io } from "../io.js";
import { mcpUrl, refresh } from "./oauth.js";

/** Refresh an access token this long before its own expiry, for clock skew and a slow call. */
const SKEW_MS = 30_000;

export type StoredAccount = { record: AccountRecord; tokens: Tokens };

/** The Account signed in to `resource`, with its tokens; undefined when there is none or they cannot be read. */
export async function loadAccount(io: Io, resource: string): Promise<StoredAccount | undefined> {
  const record = await readAccount(io.env, resource);
  if (!record) return undefined;
  if (record.store === "file") return record.tokens ? { record, tokens: record.tokens } : undefined;
  if (!io.keychain) return undefined;
  try {
    const secret = await io.keychain.get(resource);
    const tokens = secret ? (JSON.parse(secret) as Tokens) : undefined;
    return tokens?.refresh_token ? { record, tokens } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Save an Account's tokens: in the OS keychain when the machine has one that works, else in the
 * credentials file (mode 0600). Gives where they went.
 */
export async function saveTokens(
  io: Io,
  resource: string,
  endpoints: Pick<AccountRecord, "token_endpoint" | "revocation_endpoint">,
  tokens: Tokens,
): Promise<AccountRecord["store"]> {
  if (io.keychain)
    try {
      await io.keychain.set(resource, JSON.stringify(tokens));
      await saveAccount(io.env, resource, { store: "keychain", ...endpoints });
      return "keychain";
    } catch {
      // A locked keychain, or no secret service on Linux: the file is the fallback.
    }
  await saveAccount(io.env, resource, { store: "file", ...endpoints, tokens });
  return "file";
}

/**
 * The signed-in Account for one CLI run: gives a valid access token, and refreshes it when it has
 * expired or the MCP refused it. A run that looks up several products at once refreshes once.
 */
export class AccountSession {
  private refreshing: Promise<void> | undefined;
  /** A token from this run's own refresh is used as it is, whatever its lifetime says. */
  private refreshed = false;

  constructor(
    private readonly io: Io,
    readonly resource: string,
    private account: StoredAccount,
  ) {}

  async accessToken(): Promise<string> {
    if (!this.refreshed && Date.now() >= this.account.tokens.expires_at - SKEW_MS) await this.refresh(this.account.tokens.access_token);
    return this.account.tokens.access_token;
  }

  /** Refresh after the MCP refused `failedToken`, unless another call already did. */
  async refresh(failedToken: string): Promise<void> {
    if (this.refreshing) return this.refreshing;
    if (failedToken !== this.account.tokens.access_token) return;
    this.refreshing = (async () => {
      const { record, tokens } = this.account;
      const fresh = await refresh(record.token_endpoint, tokens.refresh_token, this.resource);
      const store = await saveTokens(this.io, this.resource, record, fresh);
      this.account = { record: { ...record, store }, tokens: fresh };
      this.refreshed = true;
    })().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }
}

const sessions = new WeakMap<Io, Promise<AccountSession | undefined>>();

/** This run's Account session for the MCP in use, or undefined when the user has not signed in. */
export function accountSession(io: Io): Promise<AccountSession | undefined> {
  let session = sessions.get(io);
  if (!session) {
    const resource = mcpUrl(io.env);
    session = loadAccount(io, resource).then((account) => (account ? new AccountSession(io, resource, account) : undefined));
    sessions.set(io, session);
  }
  return session;
}
