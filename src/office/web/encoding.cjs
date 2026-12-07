/* base64url codec for the Telegram Mini App start param.
 * Telegram only accepts [A-Za-z0-9_-] in a start param, but forum-topic conv
 * keys contain ":" (src/conv.ts) — so the bot (src/commands/office.ts, Node's
 * Buffer base64url) encodes the conv key and the app decodes it here.
 * No padding, URL-safe alphabet, UTF-8 safe.
 * Loaded as a plain <script> (browser global OFFICE_ENCODING) AND requirable
 * from node tests, so the tested code is the shipped code. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.OFFICE_ENCODING = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : null, function () {
  function toBase64(s) {
    return s.replace(/-/g, "+").replace(/_/g, "/");
  }
  function fromBase64(s) {
    return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return fromBase64(btoa(bin));
  }
  /** Returns "" when the input is not valid base64url of valid UTF-8. */
  function decode(s) {
    if (typeof s !== "string" || !s) return "";
    let b64 = toBase64(s);
    const pad = b64.length % 4;
    if (pad === 1) return "";
    if (pad === 2) b64 += "==";
    else if (pad === 3) b64 += "=";
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return "";
    }
  }
  return { encode, decode };
});
