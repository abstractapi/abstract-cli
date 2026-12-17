import { EXIT, type ExitCode } from "./exit-codes.js";

/**
 * The error codes. Like the exit codes, they are a documented contract. The lookup codes are the
 * ones the MCP already uses, so both modes give the same code for the same refusal.
 */
export type ErrorCode =
  | "invalid_usage"
  | "invalid_input"
  | "validation_error"
  | "unauthorized"
  | "no_api_key"
  | "api_key_disabled"
  | "key_whitelist"
  | "quota_reached"
  | "plan_limit_reached"
  | "payment_required"
  | "too_many_requests"
  // An item the MCP did not send, to stay within the rate limit: nothing was looked up.
  | "not_sent"
  | "not_signed_in"
  // Reserved: no server reports an unverified email yet; the consent page is the gate.
  | "email_not_verified"
  | "network_error"
  | "cli_outdated"
  | "upstream_error"
  | `http_${number}`;

const KNOWN_CODES: ReadonlySet<string> = new Set([
  "invalid_usage",
  "invalid_input",
  "validation_error",
  "unauthorized",
  "no_api_key",
  "api_key_disabled",
  "key_whitelist",
  "quota_reached",
  "plan_limit_reached",
  "payment_required",
  "too_many_requests",
  "not_sent",
  "not_signed_in",
  "email_not_verified",
  "network_error",
  "cli_outdated",
  "upstream_error",
]);

/** True for a code of the contract: an MCP code the CLI does not know is not passed on as-is. */
export function isErrorCode(code: string): code is ErrorCode {
  return KNOWN_CODES.has(code) || /^http_\d{3}$/.test(code);
}

/** An error the CLI reports to the user: what went wrong, what to do, and the exit code. */
export class CliError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly exitCode: ExitCode,
    readonly retryable = false,
    /** Seconds to wait before a retry, when the API named a wait. */
    readonly retryAfter: number | null = null,
  ) {
    super(message);
    this.name = "CliError";
  }
}

/** The JSON shape of an error, on stderr and in a list's error line. */
export type ErrorBody = { code: ErrorCode; message: string; retryable: boolean; retry_after: number | null };

export function errorBody(error: CliError): ErrorBody {
  return { code: error.code, message: error.message, retryable: error.retryable, retry_after: error.retryAfter };
}

/** A usage error. Its message ends with how to see the right usage. */
export function usageError(problem: string): CliError {
  return new CliError("invalid_usage", `${problem}. Run \`abstractapi --help\` to see the commands and options.`, EXIT.usage);
}

/**
 * The error of one refused lookup, with the exit code and retry flag its code always has. The exit
 * code depends on the code only, never on the HTTP status or on the answer.
 */
export function lookupError(code: ErrorCode, message: string, retryAfter: number | null = null): CliError {
  const [exitCode, retryable] = classify(code);
  return new CliError(code, message, exitCode, retryable, retryAfter);
}

function classify(code: ErrorCode): [ExitCode, boolean] {
  switch (code) {
    case "invalid_usage":
    case "invalid_input":
    case "validation_error":
      return [EXIT.usage, false];
    case "unauthorized":
    case "key_whitelist":
    case "not_signed_in":
    case "email_not_verified":
      return [EXIT.auth, false];
    case "no_api_key":
    case "api_key_disabled":
    case "quota_reached":
    case "plan_limit_reached":
    case "payment_required":
      return [EXIT.plan, false];
    case "too_many_requests":
    case "not_sent":
      return [EXIT.rateLimited, true];
    case "network_error":
    case "upstream_error":
      return [EXIT.upstream, true];
    case "cli_outdated":
      return [EXIT.upstream, false];
    default:
      // http_<status>: the product answered with no error code the CLI knows. A 5xx may pass.
      return [EXIT.upstream, Number(code.slice("http_".length)) >= 500];
  }
}
