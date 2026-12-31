"""Gradio API guard. Check the credential before polling, queuing or decoding inputs."""
import hmac
import json
import re

from schemas import validate

CALL = "/gradio_api/call/explain"
MAX_BODY = 256


def deployment_key(env):
    key = env.get("AUVREN_SPACE_KEY", "")
    if (env.get("SPACE_ID") != "Arasher/auvren-explain" or
            env.get("SPACES_ZERO_GPU", "").lower() not in {"1", "true"} or
            env.get("AUVREN_PRIVATE_CONFIRMED") != "yes" or
            not re.fullmatch("[a-zA-Z0-9_-]{32,256}", key)):
        raise RuntimeError("Private ZeroGPU deployment has not been authorized")
    return key.encode("ascii")


async def reject(send, status):
    await send({"type": "http.response.start", "status": status, "headers": []})
    await send({"type": "http.response.body", "body": b""})


class Guard:
    def __init__(self, app, key):
        self.app = app
        self.key = key

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path, method = scope["path"], scope["method"]
        # Permit Gradio's own startup and health checks only. No queue bypass,
        # file upload, arbitrary component, direct predict or application UI.
        if method in {"GET", "HEAD"} and path in {"/", "/gradio_api/startup-events"}:
            return await self.app(scope, receive, send)
        post = method == "POST" and path == CALL
        poll = method == "GET" and re.fullmatch(CALL + "/[0-9a-f]{32}", path)
        if not (post or poll) or scope.get("query_string"):
            return await reject(send, 404)
        headers = dict(scope["headers"])
        if not hmac.compare_digest(headers.get(b"x-auvren-key", b""), self.key):
            return await reject(send, 403)
        # The application key is consumed here. It must not reach the queue,
        # inference process or request state exported by the SDK.
        clean = dict(scope, headers=[(k, v) for k, v in scope["headers"]
                                     if k not in {b"x-auvren-key", b"authorization"}])
        if poll:
            return await self.app(clean, receive, send)
        if headers.get(b"content-type") != b"application/json":
            return await reject(send, 415)
        raw = bytearray()
        for _ in range(16):
            msg = await receive()
            if msg["type"] != "http.request":
                return
            chunk = msg.get("body", b"")
            if len(raw) + len(chunk) > MAX_BODY:
                return await reject(send, 413)
            raw.extend(chunk)
            if not msg.get("more_body"):
                break
        else:
            return await reject(send, 413)
        try:
            data = json.loads(raw)
            if (type(data) is not dict or data.keys() != {"data"} or
                    type(data["data"]) is not list or len(data["data"]) != 1):
                raise ValueError
            topic, trend = validate(data["data"][0])
            body = json.dumps({"data": [{"topic": topic, "observation": trend}]}).encode()
        except (ValueError, UnicodeDecodeError):
            return await reject(send, 422)
        clean["headers"] = [(k, v) for k, v in clean["headers"] if k != b"content-length"]
        clean["headers"].append((b"content-length", str(len(body)).encode()))

        consumed = False

        async def validated():
            nonlocal consumed
            if consumed:
                return await receive()
            consumed = True
            return {"type": "http.request", "body": body, "more_body": False}

        return await self.app(clean, validated, send)
