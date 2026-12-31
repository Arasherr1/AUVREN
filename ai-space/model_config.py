"""Approved candidates only. No runtime choice of model repository or revision."""
MODELS = {
    "qwen3": ("Qwen/Qwen3-4B", "1cfa9a7208912126459214e8b04321603b3df60c"),
    "qwen25": ("Qwen/Qwen2.5-7B-Instruct", "a09a35458c702b33eeacc393d103063234e8bc28"),
}
CANDIDATE = "qwen3"
GPU_SECONDS = 12
GENERATION_SECONDS = 7
INPUT_TOKENS = 384
OUTPUT_TOKENS = 72
