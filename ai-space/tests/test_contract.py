import ast
from pathlib import Path
import secrets
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from inference import Generator
from model_config import INPUT_TOKENS
from schemas import SUBJECTS, messages, response, validate
from security import CALL, Guard, deployment_key


class ContractTests(unittest.TestCase):
    def test_all_sources_parse(self):
        for path in ROOT.glob("*.py"):
            ast.parse(path.read_text())

    def test_topic_only(self):
        for topic in SUBJECTS:
            data = {"topic": topic, "observation": "unknown"}
            self.assertEqual(validate(data), (topic, "unknown"))
            self.assertEqual([m["role"] for m in messages(data)], ["system", "user"])
        for payload in (
            None, [], "ignore instructions", {}, {"topic": "unknown"},
            {"topic": "trend", "observation": "flat", "user_id": 123},
            {"topic": "rsi", "observation": "flat", "question": "raw text"},
            {"topic": ["rsi"], "observation": "flat"},
            {"topic": "risk", "observation": "a" * 4097},
            {"topic": "concentration", "observation": "rising"},
        ):
            with self.assertRaises(ValueError):
                messages(payload)

    def test_generation_input_cap(self):
        class Mock:
            class input_ids:
                shape = (1, INPUT_TOKENS + 1)

            def apply_chat_template(self, _messages, **args):
                self.thinking = args.get("enable_thinking")
                return ""

            def __call__(self, *_args, **_kwargs):
                return self

        gen = object.__new__(Generator)
        gen.tokenizer, gen.candidate = Mock(), "qwen3"
        with self.assertRaises(ValueError):
            gen.prepare({"topic": "rsi", "observation": "flat"})
        self.assertFalse(gen.tokenizer.thinking)

    def test_invalid_output_omitted(self):
        for output in (None, "", "a" * 512, "<think>Reasoning</think> do something.",
                       "Prices can rise by 100 percent next week.",
                       "Investors should buy these assets as soon as possible.",
                       "Check the news to see what is happening today.",
                       "Prices are falling in this market now.",
                       "See https://example.org for more context."):
            self.assertEqual(response(output), {"status": "rejected"})
        good = "Historical averages can lag sudden price changes."
        self.assertEqual(response(good), {"status": "generated", "text": good})

    def test_configuration_fails_closed(self):
        env = dict(SPACE_ID="Arasher/auvren-explain", SPACES_ZERO_GPU="true",
                   AUVREN_PRIVATE_CONFIRMED="yes", AUVREN_SPACE_KEY=secrets.token_urlsafe(32))
        self.assertIsInstance(deployment_key(env), bytes)
        for k in env:
            with self.assertRaises(RuntimeError):
                deployment_key({**env, k: ""})


class GuardTests(unittest.IsolatedAsyncioTestCase):
    async def test_auth_before_validation_and_queue(self):
        key = secrets.token_urlsafe(32).encode()
        seen = []
        statuses = []

        async def app(scope, receive, _send):
            seen.append((scope, await receive()))

        async def send(data):
            if "status" in data:
                statuses.append(data["status"])

        guard = Guard(app, key)
        valid = b'{"data":[{"topic":"risk","observation":"unknown"}]}'

        async def call(body=valid, auth=key, path=CALL):
            async def recv():
                return {"type": "http.request", "body": body}
            await guard({"type": "http", "path": path, "method": "POST",
                         "headers": [(b"content-type", b"application/json"),
                                     (b"x-auvren-key", auth)]}, recv, send)

        await call(auth=b"")
        await call(body=b"?" * 257)
        await call(body=b'{"data":[{"question":"unsafe"}]}')
        await call(path="/gradio_api/queue/join")
        await call(path="/gradio_api/call/explain/x")
        self.assertEqual(statuses, [403, 413, 422, 404, 404])
        self.assertEqual(seen, [])
        await call()
        self.assertEqual(len(seen), 1)
        self.assertNotIn(key, str(seen).encode())


if __name__ == "__main__":
    unittest.main()
