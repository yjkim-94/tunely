"""Pure timing/text helpers for the PC agent (kept free of I/O so tests can cover them)."""

RETRY_DELAYS = (2, 5, 15)     # seconds between attempts of uploads/complete (3 retries)
HEARTBEAT_POLL = 5            # the heartbeat thread wakes this often
HEARTBEAT_EVERY = 20          # seconds; the API treats the PC as online for 30 s after the last call
IDLE_MIN, IDLE_MAX, IDLE_STEP = 5, 15, 2
ERROR_LIMIT = 400             # the API accepts 500 characters


def retry_delay(attempt):
    """Seconds to wait before retry number `attempt` (0-based), or None when retries are used up."""
    return RETRY_DELAYS[attempt] if 0 <= attempt < len(RETRY_DELAYS) else None


def should_retry(status):
    """Retry connection errors (status None) and 5xx; never 4xx (409 = cancelled, 401 = bad token)."""
    return status is None or status >= 500


def heartbeat_due(since_last_send):
    """True when a heartbeat should go out: >= 20 s since the last progress call (checked every 5 s,
    so the gap never exceeds ~25 s, under the API's 30 s online window)."""
    return since_last_send >= HEARTBEAT_EVERY


def idle_interval(empty_polls):
    """Claim interval after `empty_polls` consecutive empty answers: 5 s, then 7, 9 ... up to 15 s."""
    return min(IDLE_MAX, IDLE_MIN + IDLE_STEP * max(0, empty_polls))


def fail_message(prefix, text):
    """User-visible failure text: a Korean summary first, the original detail after it."""
    text = (text or '').strip()
    already_korean = any('가' <= c <= '힣' for c in text[:12])   # e.g. 'M4A 변환 실패: ...'
    if prefix and not already_korean:
        text = f'{prefix}: {text or "알 수 없는 오류"}'
    text = text or '알 수 없는 오류'
    return text[-ERROR_LIMIT:] if len(text) > ERROR_LIMIT else text
