"""Private protocol v1. No free-form input, conversation, identifiers, balances or prices."""
import re

SUBJECTS = {
    "trend": "ordering of shorter and longer price averages",
    "momentum": "price change across a fixed window",
    "rsi": "relative strength based on smoothed gains and losses",
    "macd": "difference between faster and slower exponential averages",
    "volatility": "sample variation in log returns",
    "drawdown": "decline from the highest sampled close",
    "concentration": "unequal portfolio weights",
    "average": "smoothing recent observations",
    "correlation": "relationship between simultaneous asset returns",
    "volume": "trading activity relative to recent history",
    "range": "estimated boundaries using recent highs and lows",
    "risk": "sensitivity to changes in market prices",
    "bands": "a price envelope based on historical variability",
    "atr": "smoothed trading range including price gaps",
    "return": "percentage change between closing prices",
}
TRENDS = {"rising", "falling", "mixed", "flat", "unknown"}


def validate(payload):
    if type(payload) is not dict or payload.keys() != {"topic", "observation"}:
        raise ValueError("Invalid request")
    topic, trend = payload["topic"], payload["observation"]
    if not (type(topic) is str and len(topic) <= 16 and topic in SUBJECTS and
            type(trend) is str and len(trend) <= 8 and trend in TRENDS):
        raise ValueError("Unsupported request")
    if topic == "concentration" and trend != "unknown":
        raise ValueError("Portfolio details excluded")
    return topic, trend


def messages(payload):
    topic, trend = validate(payload)
    return [
        {"role": "system", "content": (
            "Teach a limitation of the supplied concept in one plain English sentence. "
            "Keep it short and neutral. Use can, may or could. Explain how a measure can lag, "
            "hide, miss, distort or depend on data. Avoid numbers, names, advice, predictions, "
            "market claims, direction, private facts, formatting and reasoning. "
            "Example of style only: Historical averages may lag sudden changes in prices."
        )},
        {"role": "user", "content": (
            f"Concept: {SUBJECTS[topic]}. Historical trend category: {trend}. "
            "Explain one limitation without reporting or restating any trend."
        )},
    ]


def response(candidate):
    if not isinstance(candidate, str) or not 34 <= len(candidate) <= 240:
        return {"status": "rejected"}
    if not re.fullmatch(r"[A-Z][A-Za-z ,'-]+\.(?: [A-Z][A-Za-z ,'-]+\.)?", candidate):
        return {"status": "rejected"}
    if re.search(r"\b(buy|sell|profit|must|should|will|predict\w*|guarantee\w*|you|your|"
                 r"rising|falling|flat|mixed|tomorrow|today|current\w*|news|trade\w*)\b",
                 candidate, flags=re.I):
        return {"status": "rejected"}
    return {"status": "generated", "text": candidate}
