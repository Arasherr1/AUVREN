"""Gradio transport. Kept separate from model loading for offline protocol tests."""
import gradio as gr
from starlette.middleware import Middleware

from schemas import validate
from security import Guard


def build(handler):
    def explain(payload):
        validate(payload)
        return handler(payload)

    with gr.Blocks(analytics_enabled=False) as demo:
        request = gr.JSON(visible=False)
        reply = gr.JSON(visible=False)
        gr.Button(visible=False).click(
            explain, inputs=request, outputs=reply, api_name="explain",
            api_visibility="undocumented", concurrency_limit=1,
        )
    return demo.queue(max_size=1, default_concurrency_limit=1, api_open=False)


def launch(demo, key, **kwargs):
    return demo.launch(
        share=False, show_error=False, max_threads=4,
        app_kwargs={"middleware": [Middleware(Guard, key=key)]},
        **kwargs,
    )
