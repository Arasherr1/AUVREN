"""Bounded Transformers generation. No tools, remote code, sampling or custom prompt."""
from model_config import GENERATION_SECONDS, INPUT_TOKENS, MODELS, OUTPUT_TOKENS
from schemas import messages, response


class Generator:
    def __init__(self, candidate):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        self.candidate = candidate
        model, revision = MODELS[candidate]
        options = {"revision": revision, "trust_remote_code": False, "token": False}
        self.tokenizer = AutoTokenizer.from_pretrained(model, **options)
        self.model = AutoModelForCausalLM.from_pretrained(
            model, **options, use_safetensors=True, dtype=torch.bfloat16
        ).eval().to("cuda")

    def prepare(self, payload):
        options = {"enable_thinking": False} if self.candidate == "qwen3" else {}
        prompt = self.tokenizer.apply_chat_template(
            messages(payload), tokenize=False, add_generation_prompt=True, **options
        )
        ids = self.tokenizer(prompt, add_special_tokens=False, return_tensors="pt")
        if not 1 <= ids.input_ids.shape[-1] <= INPUT_TOKENS:
            raise ValueError("Unsupported context length")
        return ids

    def run(self, ids):
        import torch
        with torch.inference_mode():
            tokens = self.model.generate(
                **ids.to("cuda"),
                do_sample=False,
                max_new_tokens=OUTPUT_TOKENS,
                max_time=GENERATION_SECONDS,
                use_cache=True,
            )[0, ids.input_ids.shape[-1]:]
        raw = self.tokenizer.decode(tokens, skip_special_tokens=True).strip()
        return response(raw)
