/**
 * Tests for src/asr.ts — voice transcription client (voice-asr-spec.md §6.6).
 * Pure checks + a real node:http mock server on an ephemeral port for the
 * fetchTranscript transport mapping. Run: npx tsx scripts/test-asr.ts
 */
import http from "node:http";
import { AddressInfo } from "node:net";
import { parseAsrConfig, transcriptPrompt, classifyAsrFailure, fetchTranscript, AsrError, type AsrConfig } from "../src/asr.js";

let failures = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}

// ── parseAsrConfig ─────────────────────────────────────────────────────────
{
  check("absent → null (OFF)", parseAsrConfig({}) === null);
  check("empty → null (OFF)", parseAsrConfig({ OPENCODE_TG_ASR: "   " }) === null);
  check("garbage URL → null (OFF)", parseAsrConfig({ OPENCODE_TG_ASR: "not a url" }) === null);
  check("non-http scheme → null (OFF)", parseAsrConfig({ OPENCODE_TG_ASR: "ftp://127.0.0.1:43101" }) === null);
  check("non-loopback host → null (voice bytes never leave the box)", parseAsrConfig({ OPENCODE_TG_ASR: "http://10.0.0.5:43101" }) === null);
  check("remote hostname → null", parseAsrConfig({ OPENCODE_TG_ASR: "https://asr.example.com" }) === null);
  const cLoop = parseAsrConfig({ OPENCODE_TG_ASR: "http://localhost:43101" });
  check("localhost → allowed", cLoop !== null && cLoop.url === "http://localhost:43101");
  const c = parseAsrConfig({ OPENCODE_TG_ASR: "http://127.0.0.1:43101/", OPENCODE_TG_ASR_TOKEN: "tok" });
  check("valid → config", c !== null);
  check("trailing slash stripped", c?.url === "http://127.0.0.1:43101");
  check("token carried", c?.token === "tok");
  check("default maxS = 120 (D7)", c?.maxS === 120);
  check("default maxB = 5MB", c?.maxB === 5 * 1024 * 1024);
  const c2 = parseAsrConfig({ OPENCODE_TG_ASR: "http://127.0.0.1:1", OPENCODE_TG_ASR_MAX_S: "45", OPENCODE_TG_ASR_MAX_B: "1024" });
  check("maxS override", c2?.maxS === 45);
  check("maxB override", c2?.maxB === 1024);
  const c3 = parseAsrConfig({ OPENCODE_TG_ASR: "http://127.0.0.1:1", OPENCODE_TG_ASR_MAX_S: "garbage" });
  check("garbage maxS → default", c3?.maxS === 120);
  const c4 = parseAsrConfig({ OPENCODE_TG_ASR: "http://127.0.0.1:1" });
  check("no token → ''", c4?.token === "");
}

// ── transcriptPrompt ───────────────────────────────────────────────────────
{
  check("prefix added", transcriptPrompt("hello") === "🎤 hello");
  check("trimmed", transcriptPrompt("  hi  ") === "🎤 hi");
  check("empty after trim → ''", transcriptPrompt("   ") === "");
  const long = "x".repeat(9000);
  const out = transcriptPrompt(long);
  check("capped at 8000 chars (+prefix)", out.length === 8003, `len=${out.length}`);
}

// ── classifyAsrFailure ─────────────────────────────────────────────────────
{
  check("http401 → down", classifyAsrFailure("http401") === "down");
  check("http404 → down", classifyAsrFailure("http404") === "down");
  check("http413 → toobig", classifyAsrFailure("http413") === "toobig");
  check("http422 → undecodable", classifyAsrFailure("http422") === "undecodable");
  check("http503 → busy", classifyAsrFailure("http503") === "busy");
  check("connect → down", classifyAsrFailure("connect") === "down");
  check("timeout → timeout", classifyAsrFailure("timeout") === "timeout");
}

// ── fetchTranscript against a real mock server ─────────────────────────────
{
  const received: { body: Buffer; token: string | null; ct: string | null } = { body: Buffer.alloc(0), token: null, ct: null };
  let mode: "ok" | "status" | "slow" = "ok";
  let status = 200;
  let okPayload = { language: "Vietnamese", text: "xin chào", elapsed_ms: 1234 };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      received.body = body;
      received.token = req.headers["x-asr-token"] ?? null;
      received.ct = req.headers["content-type"] ?? null;
      if (mode === "slow") {
        setTimeout(() => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(okPayload));
        }, 300);
        return;
      }
      if (mode === "status") {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "x" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(okPayload));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const cfg: AsrConfig = { url: `http://127.0.0.1:${port}`, token: "tok123", maxS: 120, maxB: 5 * 1024 * 1024 };
  const bytes = new Uint8Array([1, 2, 3, 4]);

  // 200 ok: body + headers + token sent
  const r1 = await fetchTranscript(cfg, bytes, { timeoutMs: 5000 });
  check("200 → payload", r1.text === "xin chào" && r1.language === "Vietnamese" && r1.elapsedMs === 1234);
  check("raw body forwarded", Buffer.from(received.body).equals(Buffer.from(bytes)));
  check("token header sent", received.token === "tok123");
  check("octet-stream content type", (received.ct ?? "").includes("application/octet-stream"));

  // empty text passes through (bot maps to the "no speech" line)
  okPayload = { language: "", text: "", elapsed_ms: 5 };
  const r2 = await fetchTranscript(cfg, bytes, { timeoutMs: 5000 });
  check("empty text passes through", r2.text === "" && r2.language === "");

  // status mapping
  mode = "status";
  const map: Array<[number, string]> = [
    [401, "down"],
    [413, "toobig"],
    [422, "undecodable"],
    [503, "busy"],
  ];
  for (const [st, want] of map) {
    status = st;
    let got = "";
    try {
      await fetchTranscript(cfg, bytes, { timeoutMs: 5000 });
    } catch (e) {
      got = e instanceof AsrError ? e.failure : "not-asr-error";
    }
    check(`${st} → ${want}`, got === want, `got=${got}`);
  }

  // timeout at the AbortController boundary
  mode = "slow";
  const t0 = Date.now();
  let got2 = "";
  try {
    await fetchTranscript(cfg, bytes, { timeoutMs: 150 });
  } catch (e) {
    got2 = e instanceof AsrError ? e.failure : "not-asr-error";
  }
  const dt = Date.now() - t0;
  check("slow server → timeout", got2 === "timeout", `got=${got2}`);
  check("timeout fires near the boundary", dt >= 140 && dt < 1000, `dt=${dt}`);
  mode = "ok";

  // connect error → down
  const down: AsrConfig = { ...cfg, url: "http://127.0.0.1:1" };
  let got3 = "";
  try {
    await fetchTranscript(down, bytes, { timeoutMs: 3000 });
  } catch (e) {
    got3 = e instanceof AsrError ? e.failure : "not-asr-error";
  }
  check("connect refused → down", got3 === "down", `got=${got3}`);

  server.close();
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll asr checks passed.");
