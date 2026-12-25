# Fake Anthropic Messages API for testing Claude Code permission rules and stream-json shape.
# Steps come from STEPS_FILE (JSON list). Each step: {"tool": name, "input": {...}} or {"text": "..."}.
# Step index = number of tool_result blocks already in the conversation.
import json, os, sys, itertools
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
STEPS = json.load(open(os.environ["STEPS_FILE"]))
LOG = open(os.environ.get("FAKE_LOG", "/tmp/fakeapi.log"), "a")
ids = itertools.count(1)
def count_results(msgs):
    n = 0
    for m in msgs:
        c = m.get("content")
        if isinstance(c, list):
            n += sum(1 for b in c if isinstance(b, dict) and b.get("type") == "tool_result")
    return n
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        self.send_response(200); self.send_header("content-type","application/json"); self.end_headers(); self.wfile.write(b"{}")
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        LOG.write(self.path + " tools=%d results=%d\n" % (len(body.get("tools") or []), count_results(body.get("messages", [])))); LOG.flush()
        if "count_tokens" in self.path:
            return self.json({"input_tokens": 10})
        if not body.get("tools"):
            step = {"text": "ok"}
        else:
            i = count_results(body.get("messages", []))
            step = STEPS[i] if i < len(STEPS) else {"text": "Done."}
        n = next(ids)
        if "tool" in step:
            block = {"type": "tool_use", "id": "toolu_%03d" % n, "name": step["tool"], "input": {}}
            delta = {"type": "input_json_delta", "partial_json": json.dumps(step["input"])}
            stop = "tool_use"; full = dict(block, input=step["input"])
        else:
            block = {"type": "text", "text": ""}
            delta = {"type": "text_delta", "text": step["text"]}
            stop = "end_turn"; full = {"type": "text", "text": step["text"]}
        msg = {"id": "msg_%03d" % n, "type": "message", "role": "assistant", "model": body.get("model", "fake"),
               "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 1}}
        if not body.get("stream"):
            msg.update(content=[full], stop_reason=stop); return self.json(msg)
        self.send_response(200); self.send_header("content-type", "text/event-stream"); self.end_headers()
        def ev(t, d): self.wfile.write(("event: %s\ndata: %s\n\n" % (t, json.dumps(d))).encode())
        ev("message_start", {"type": "message_start", "message": msg})
        ev("content_block_start", {"type": "content_block_start", "index": 0, "content_block": block})
        ev("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": delta})
        ev("content_block_stop", {"type": "content_block_stop", "index": 0})
        ev("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None}, "usage": {"output_tokens": 5}})
        ev("message_stop", {"type": "message_stop"})
    def json(self, o):
        b = json.dumps(o).encode(); self.send_response(200); self.send_header("content-type","application/json")
        self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8765"))), H).serve_forever()
