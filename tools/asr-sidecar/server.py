#!/usr/bin/env python3
"""Qwen3-ASR sidecar — thin loopback HTTP transcription for opencode-telegram-bot.

Accepts raw audio bytes (Telegram voice = OGG/Opus), decodes to 16 kHz mono
s16 with PyAV (D3, spec: qwen-asr's libsndfile-based loader cannot read
OGG/Opus — verified spike 2026-12-15), and transcribes with Qwen3-ASR-0.6B
on CPU. Stdlib HTTP + qwen_asr + av only.

Spec: data/manager/-1004495820706/voice-asr-spec.md §5.
  * bind: 127.0.0.1 only (refuses a non-loopback ASR_HOST at startup)
  * GET  /health      -> {"status","model","model_state","uptime_s"}
  * POST /transcribe  -> raw bytes or {"b64","language"}; X-ASR-Token auth
                         (dev mode: no ASR_TOKEN set -> accepts all + WARN)
  * single global inference lock: 1 in flight, queued waiter -> 503 busy
  * SIGTERM -> clean shutdown (systemd stop)

Model init: library defaults for dtype/device — the 2026-12-15 spike measured
peak RSS 2.38 GiB with exactly this configuration (0.6B model, CPU).
"""
import hmac
import io
import json
import os
import signal
import sys
import tempfile
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = os.environ.get("ASR_HOST", "127.0.0.1")
PORT = int(os.environ.get("ASR_PORT", "43101"))
MODEL_NAME = os.environ.get("ASR_MODEL", "Qwen/Qwen3-ASR-0.6B")
TOKEN = os.environ.get("ASR_TOKEN", "")  # empty = dev mode (accept all, WARN)
MAX_BODY = 5 * 1024 * 1024  # 5MB
RUNTIME_DIR = os.path.expanduser("~/.local/share/opencode-asr")

START = time.time()
STATE = {"model": None, "model_state": "loading", "error": None}
LOCK = threading.Lock()  # single global inference lock (D6)
SHUTDOWN = threading.Event()


def log(msg: str) -> None:
    print(f"[asr-sidecar] {msg}", flush=True)


def decode_to_s16_16k(raw: bytes) -> "bytes":
    """Decode any PyAV-decodable audio container to 16 kHz mono s16 WAV bytes.

    Raises on undecodable input (caller maps to 422)."""
    import av

    container = av.open(io.BytesIO(raw))
    resampler = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=16000)
    buf = io.BytesIO()
    try:
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            for frame in container.decode(audio=0):
                for rf in resampler.resample(frame):
                    w.writeframes(rf.to_ndarray().tobytes())
            for rf in resampler.resample(None):  # flush
                w.writeframes(rf.to_ndarray().tobytes())
    finally:
        container.close()
    data = buf.getvalue()
    if len(data) <= 44:  # header only = no audio frames
        raise ValueError("no audio frames decoded")
    return data


def transcribe_wav(wav_bytes: bytes, language: str | None) -> tuple[str, str]:
    """Run the model on s16/16k WAV bytes; returns (language, text)."""
    import numpy as np

    # (ndarray, sample_rate) form of model.transcribe's audio param — no
    # tempfile needed (verified 2026-12-17 on the spike's voice-12992.ogg).
    pcm = wav_bytes[44:]  # skip RIFF header
    audio = np.frombuffer(pcm, dtype=np.int16)
    results = STATE["model"].transcribe((audio, 16000), language=language)
    if not results:
        return "", ""
    r = results[0]
    return (r.language or ""), (r.text or "")


def load_model() -> None:
    from qwen_asr import Qwen3ASRModel

    t0 = time.time()
    STATE["model"] = Qwen3ASRModel.from_pretrained(
        MODEL_NAME,
        max_inference_batch_size=1,
        max_new_tokens=4096,
        device_map="cpu",
    )
    STATE["model_state"] = "ready"
    log(f"model ready in {time.time() - t0:.1f}s ({MODEL_NAME})")


def handle_health(handler) -> None:
    body = {
        "status": "ok",
        "model": MODEL_NAME,
        "model_state": STATE["model_state"],
        "uptime_s": int(time.time() - START),
    }
    handler.send_response(200)
    handler.send_header("Content-Type", "application/json")
    handler.end_headers()
    handler.wfile.write(json.dumps(body).encode())


def fail(handler, code: int, err: str) -> None:
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json")
    handler.end_headers()
    handler.wfile.write(json.dumps({"error": err}).encode())


def handle_transcribe(handler) -> None:
    if TOKEN:
        got = handler.headers.get("X-ASR-Token", "")
        if not hmac.compare_digest(got, TOKEN):
            fail(handler, 401, "unauthorized")
            return
    try:
        length = int(handler.headers.get("Content-Length", "0"))
    except ValueError:
        fail(handler, 400, "bad Content-Length")
        return
    if length > MAX_BODY:
        fail(handler, 413, "too large")
        return
    raw = handler.rfile.read(length) if length else b""
    language = None
    ctype = (handler.headers.get("Content-Type") or "").lower()
    if ctype.startswith("application/json"):
        try:
            payload = json.loads(raw or b"{}")
            import base64

            raw = base64.b64decode(payload.get("b64", ""))
            language = payload.get("language") or None
        except Exception:
            fail(handler, 400, "bad json")
            return
    if not raw:
        fail(handler, 400, "empty body")
        return
    if STATE["model_state"] != "ready":
        fail(handler, 503, "loading")
        return
    if not LOCK.acquire(blocking=False):
        fail(handler, 503, "busy")
        return
    t0 = time.time()
    try:
        try:
            wav = decode_to_s16_16k(raw)
        except Exception as e:
            log(f"undecodable audio ({len(raw)} B): {e}")
            fail(handler, 422, "undecodable")
            return
        try:
            lang, text = transcribe_wav(wav, language)
        except Exception as e:
            log(f"transcribe failed: {e!r}")
            fail(handler, 500, "internal")
            return
        elapsed = int((time.time() - t0) * 1000)
        log(f"transcribed {len(raw)} B -> {len(text)} chars in {elapsed} ms (lang={lang!r})")
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json")
        handler.end_headers()
        handler.wfile.write(json.dumps({"language": lang, "text": text, "elapsed_ms": elapsed}).encode())
    finally:
        LOCK.release()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            handle_health(self)
        else:
            fail(self, 404, "not found")

    def do_POST(self):
        if self.path == "/transcribe":
            handle_transcribe(self)
        else:
            fail(self, 404, "not found")

    def log_message(self, fmt, *args):  # quiet default access log
        pass


def main() -> None:
    if HOST not in ("127.0.0.1", "localhost", "::1"):
        log(f"REFUSING to bind non-loopback host {HOST!r}")
        sys.exit(1)
    if not TOKEN:
        log("WARN: ASR_TOKEN not set — dev mode, accepting all callers")
    os.makedirs(RUNTIME_DIR, exist_ok=True)

    server = ThreadingHTTPServer((HOST, PORT), Handler)

    def on_term(_signum, _frame):
        # serve_forever polls the shutdown flag every 0.5s, so this is the
        # documented responsive-SIGTERM pattern (no per-request poll needed).
        log("SIGTERM received, shutting down")
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, on_term)
    signal.signal(signal.SIGINT, on_term)

    loader = threading.Thread(target=load_model, daemon=True, name="model-load")
    loader.start()
    log(f"listening on {HOST}:{PORT} (model {MODEL_NAME} loading in background)")
    try:
        server.serve_forever()
    finally:
        server.server_close()
        log("stopped")


if __name__ == "__main__":
    main()
