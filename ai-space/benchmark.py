"""Optional local GPU evaluation using only the two pinned public model candidates."""
import argparse
import json
import os
import time

from inference import Generator
from model_config import INPUT_TOKENS, MODELS
from schemas import SUBJECTS, TRENDS, messages


def inspect_tokenizer(candidate, directory):
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(directory, trust_remote_code=False, local_files_only=True)
    counts = []
    for topic in SUBJECTS:
        for trend in sorted(TRENDS):
            if topic == "concentration" and trend != "unknown":
                continue
            opts = {"enable_thinking": False} if candidate == "qwen3" else {}
            prompt = tok.apply_chat_template(
                messages({"topic": topic, "observation": trend}),
                tokenize=False, add_generation_prompt=True, **opts,
            )
            if candidate == "qwen3" and "</think>" not in prompt:
                raise ValueError("Non-thinking template not confirmed")
            counts.append(len(tok(prompt, add_special_tokens=False).input_ids))
    if max(counts) > INPUT_TOKENS:
        raise ValueError("Token budget exceeded")
    print(json.dumps({"candidate": candidate, "count": len(counts),
                      "min_tokens": min(counts), "max_tokens": max(counts)}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("candidate", choices=MODELS)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--approved-local-gpu", action="store_true")
    mode.add_argument("--tokenizer-dir")
    args = parser.parse_args()
    if os.environ.get("SPACE_ID"):
        raise SystemExit("Local GPU only")
    if args.tokenizer_dir:
        return inspect_tokenizer(args.candidate, args.tokenizer_dir)
    import torch
    if not torch.cuda.is_available():
        raise SystemExit("A local CUDA device is required")
    model = Generator(args.candidate)
    for topic in SUBJECTS:
        observation = "unknown" if topic == "concentration" else "mixed"
        torch.cuda.reset_peak_memory_stats()
        start, end = [torch.cuda.Event(enable_timing=True) for _ in range(2)]
        before = time.perf_counter()
        prepared = model.prepare({"topic": topic, "observation": observation})
        start.record()
        result = model.run(prepared)
        end.record()
        torch.cuda.synchronize()
        print(json.dumps({
            "candidate": args.candidate, "topic": topic, "result": result,
            "latency_ms": round((time.perf_counter() - before) * 1000),
            "cuda_ms": start.elapsed_time(end),
            "peak_bytes": torch.cuda.max_memory_allocated(),
            "accepted_structure": result["status"] == "generated",
        }))


if __name__ == "__main__":
    main()
