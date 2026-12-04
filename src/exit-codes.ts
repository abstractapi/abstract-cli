/**
 * The exit codes. They are a documented contract: a script and an agent read them, so
 * a code never changes meaning. They depend only on whether a lookup worked, never on its answer.
 */
export const EXIT = {
  /** The API answered (2xx) and the answer is printed. */
  ok: 0,
  /** A usage error, or input the API rejects. */
  usage: 1,
  /** Not signed in, the token expired, or the email is not verified. */
  auth: 2,
  /** A plan or quota refusal: no key for the product, credits used up, or too few credits for the list. */
  plan: 3,
  /** Rate limited, after the retries. */
  rateLimited: 4,
  /** A product API, MCP or network error. */
  upstream: 5,
  /** Several items: at least one item failed. Its own line says why. */
  someItemsFailed: 6,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
