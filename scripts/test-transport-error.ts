/**
 * Unit tests for the transport/network-error classifier
 * (src/opencode.ts: isTransportError) — the ONE decision that gates both
 * request retries (retryTransient → isTransientNetworkError) and
 * post-failure reconnects (commands/prompt-runner.ts). There must be a single
 * source of truth for "is this a transient network blip worth retrying"; this
 * test pins the classifier to the real error shapes so the two call sites can
 * never drift apart.
 *
 * Run:  npx tsx scripts/test-transport-error.ts
 */
import { isTransportError } from "../src/opencode.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

function main(): void {
  // null / empty / non-error → NOT a transport error
  check("null → false", isTransportError(null) === false);
  check("undefined → false", isTransportError(undefined) === false);
  check("{} → false", isTransportError({}) === false);
  check("string → false", isTransportError("boom") === false);

  // OpenCode SDK transport blips (reason: "Transport", possibly nested)
  check("reason=Transport → true", isTransportError({ reason: "Transport" }) === true);
  check("cause.reason=Transport → true", isTransportError({ cause: { reason: "Transport" } }) === true);
  check("Transport + empty message → true", isTransportError({ reason: "Transport", message: "" }) === true);

  // fetch / node / undici error messages
  check("'fetch failed' → true", isTransportError({ message: "fetch failed" }) === true);
  check("cause 'socket hang up' → true", isTransportError({ cause: { message: "socket hang up" } }) === true);
  check("'read ECONNRESET' → true", isTransportError({ message: "read ECONNRESET" }) === true);
  check("'connect ECONNREFUSED' → true", isTransportError({ message: "connect ECONNREFUSED 127.0.0.1:4096" }) === true);
  check("'connect ETIMEDOUT' → true", isTransportError({ message: "connect ETIMEDOUT 10.0.0.1:80" }) === true);
  check("'getaddrinfo EAI_AGAIN' → true", isTransportError({ message: "getaddrinfo EAI_AGAIN api.telegram.org" }) === true);
  check("'network is unreachable' → true", isTransportError({ message: "connect: network is unreachable" }) === true);
  check("'UND_ERR_CONNECT_TIMEOUT' → true", isTransportError({ message: "UND_ERR_CONNECT_TIMEOUT" }) === true);
  check("cause 'UND_ERR_SOCKET' → true", isTransportError({ cause: { message: "UND_ERR_SOCKET" } }) === true);

  // Non-transient / domain errors must NOT be retried
  check("404 → false", isTransportError({ message: "404 Not Found" }) === false);
  check("500 → false", isTransportError({ message: "Internal Server Error" }) === false);
  check("EACCES → false", isTransportError({ message: "EACCES: permission denied, open" }) === false);
  check("ENOTFOUND → false", isTransportError({ message: "getaddrinfo ENOTFOUND nope.example" }) === false);
  check("AbortError → false", isTransportError({ name: "AbortError", message: "This operation was aborted" }) === false);
  check("TypeError → false", isTransportError({ message: "Cannot read properties of undefined" }) === false);
  // ENETUNREACH (interface down / VPN flap) is the same blip class as the other
  // E* errnos above — the reviewer of the DRY refactor flagged the raw-errno form
  // falling through the phrase-only match.
  check("ENETUNREACH raw errno → true", isTransportError({ message: "connect ENETUNREACH 10.0.0.1:80" }) === true);

  if (failures) {
    console.error(`\n${failures} transport-error classifier test(s) failed`);
    process.exit(1);
  }
  console.log("\nAll transport-error classifier tests passed.");
}

main();
