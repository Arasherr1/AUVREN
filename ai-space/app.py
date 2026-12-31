"""Private Space only. Import spaces before Gradio and PyTorch."""
import os

os.environ["GRADIO_ANALYTICS_ENABLED"] = "False"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

from security import deployment_key

KEY = deployment_key(os.environ)

import spaces
from spaces.zero import ZeroGPUQueueTimeout, ZeroGPUQuotaExceeded, ZeroGPUTaskAborted

from inference import Generator
from model_config import CANDIDATE, GPU_SECONDS
from service import build, launch

# ZeroGPU emulates CUDA for placement at module load.
generator = Generator(CANDIDATE)


@spaces.GPU(size="large", duration=GPU_SECONDS)
def generate(ids):
    return generator.run(ids)


def handler(payload):
    try:
        return generate(generator.prepare(payload))
    except ZeroGPUQuotaExceeded:
        return {"status": "quota"}
    except (ZeroGPUQueueTimeout, ZeroGPUTaskAborted, TimeoutError):
        return {"status": "timeout"}
    except ValueError:
        return {"status": "rejected"}
    except Exception:
        return {"status": "unavailable"}


if __name__ == "__main__":
    launch(build(handler), KEY)
