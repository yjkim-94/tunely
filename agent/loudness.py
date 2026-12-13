"""Loudness helpers for the Tunely agent (pure Python, no heavy imports)."""
import math, re

TARGET_LUFS = -14.0     # target integrated loudness
MAX_GAIN_DB = 12.0      # never boost or cut more than this
TP_CEILING = -1.0       # dBTP; a positive gain must not push the true peak above this
MIN_GAIN_DB = 0.1       # re-encode path: ignore smaller changes
COPY_GAIN_DB = 3.0      # AAC copy path: smaller changes keep the original stream
MAX_MEASURE_SECONDS = 30 * 60


def compute_gain(input_i, input_tp):
    """Gain in dB that moves input_i (LUFS) to the target, clamped and true-peak limited."""
    gain = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_LUFS - input_i))
    if gain > 0:
        gain = max(0.0, min(gain, TP_CEILING - input_tp))
    return round(gain, 1)


def parse_ebur128(stderr):
    """(integrated LUFS, true peak dBFS) from the ebur128=peak=true summary, or None."""
    i = tp = None
    section = ''
    for line in stderr[stderr.rfind('Summary:'):].splitlines():
        line = line.strip()
        if line.endswith(':') and not line.startswith(('I:', 'Peak:')):
            section = line
        m = re.match(r'(I|Peak):\s*(\S+)\s*(LUFS|dBFS)', line)
        if not m:
            continue
        try:
            value = float(m.group(2))
        except ValueError:
            return None
        if m.group(1) == 'I' and i is None:
            i = value
        elif m.group(1) == 'Peak' and section.startswith('True peak'):
            tp = value
    if i is None or tp is None or not (math.isfinite(i) and math.isfinite(tp)) or i < -70:
        return None
    return i, tp


def plan_encode(copy, gain):
    """Pure decision: how to run the final ffmpeg step for a source.

    copy: source is already AAC. gain: dB from compute_gain, or None.
    Returns dict(apply_gain, reencode, filter_args, codec_args, source_codec).
    """
    apply_gain = gain is not None and abs(gain) >= (COPY_GAIN_DB if copy else MIN_GAIN_DB)
    if not copy:
        codec = ['-c:a', 'aac', '-q:a', '1']
    elif apply_gain:
        codec = ['-c:a', 'aac', '-b:a', '192k']
    else:
        codec = ['-c:a', 'copy']
    return {'apply_gain': apply_gain, 'reencode': not copy or apply_gain,
            'filter_args': ['-af', f'volume={gain:g}dB'] if apply_gain else [],
            'codec_args': codec,
            # None = report the source codec as before; 'aac' keeps the AAC-original badge
            'source_codec': None if not copy else ('aac+vol' if apply_gain else 'aac')}
