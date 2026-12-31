"""Optional loopback contract test against pinned Gradio, no model or remote call."""
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ["GRADIO_ANALYTICS_ENABLED"] = "False"
os.environ["HF_HUB_OFFLINE"] = "1"


@unittest.skipUnless(importlib.util.find_spec("gradio"), "Install pinned Gradio for loopback test")
class GradioTests(unittest.TestCase):
    def test_private_queue(self):
        import httpx
        from security import CALL
        from service import build, launch
        key = secrets.token_urlsafe(32)
        text = "Moving averages can lag price changes."
        called = []

        def handler(payload):
            called.append(payload)
            return {"status": "generated", "text": text}

        demo = build(handler)
        try:
            _, url, _ = launch(demo, key.encode(), quiet=True, prevent_thread_lock=True,
                               server_name="127.0.0.1")
            payload = {"topic": "rsi", "observation": "unknown"}
            with httpx.Client(base_url=url, timeout=5, trust_env=False) as client:
                body = {"data": [payload]}
                self.assertEqual(client.post(CALL, json=body).status_code, 403)
                client.headers["X-Auvren-Key"] = key
                self.assertEqual(client.post(CALL, json={"data": [{}]}).status_code, 422)
                resp = client.post(CALL, json=body)
                resp.raise_for_status()
                event_id = resp.json()["event_id"]
                self.assertRegex(event_id, "^[0-9a-f]{32}$")
                events = client.get(f"{CALL}/{event_id}")
                events.raise_for_status()
                msg = re.search(r"event: complete\ndata: (.*)", events.text)
                self.assertIsNotNone(msg)
                self.assertEqual(json.loads(msg[1]), [{"status": "generated", "text": text}])
                self.assertEqual(called, [payload])
                self.assertNotIn(key, events.text)
        finally:
            demo.close(verbose=False)
