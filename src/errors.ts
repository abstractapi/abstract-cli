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
  | "not_signed_in"
  | "email_not_verified"
  | "network_error"
  | "cli_outdated"
  | `http_${number}`;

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
