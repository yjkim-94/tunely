"""Loudness helpers for the Tunely agent (pure Python, no heavy imports)."""
import json, math

TARGET_LUFS = -14.0     # target integrated loudness
MAX_GAIN_DB = 12.0      # never boost or cut more than this
TP_CEILING = -1.0       # dBTP; a positive gain must not push the true peak above this
COPY_GAIN_DB = 3.0      # AAC copy path: smaller changes keep the original stream
MAX_MEASURE_SECONDS = 30 * 60


def compute_gain(input_i, input_tp):
    """Gain in dB that moves input_i (LUFS) to the target, clamped and true-peak limited."""
    gain = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_LUFS - input_i))
    if gain > 0:
        gain = max(0.0, min(gain, TP_CEILING - input_tp))
    return round(gain, 1)


def parse_loudnorm(stderr):
    """(input_i, input_tp) from FFmpeg's loudnorm print_format=json output, or None."""
    start, end = stderr.rfind('{'), stderr.rfind('}')
    if start < 0 or end < start:
        return None
    try:
        data = json.loads(stderr[start:end + 1])
        i, tp = float(data['input_i']), float(data['input_tp'])
    except (ValueError, KeyError, TypeError):
        return None
    if not (math.isfinite(i) and math.isfinite(tp)) or i < -70:    # silence / '-inf'
        return None
    return i, tp
