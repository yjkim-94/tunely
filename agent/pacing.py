"""Pure timing/text helpers for the PC agent (kept free of I/O so tests can cover them)."""

RETRY_DELAYS = (2, 5, 15)     # seconds between attempts of uploads/complete (3 retries)
HEARTBEAT_POLL = 5            # the heartbeat thread wakes this often
HEARTBEAT_EVERY = 20          # seconds; the API treats the PC as online for 30 s after the last call
IDLE_MIN, IDLE_MAX, IDLE_STEP = 5, 15, 2
ERROR_LIMIT = 400             # the API accepts 500 characters
DETAIL_LIMIT = 200            # characters of a server error answer shown in the log


def retry_delay(attempt):
    """Seconds to wait before retry number `attempt` (0-based), or None when retries are used up."""
    return RETRY_DELAYS[attempt] if 0 <= attempt < len(RETRY_DELAYS) else None


def should_retry(status):
    """Retry connection errors (status None) and 5xx; never 4xx (409 = cancelled, 401 = bad token)."""
    return status is None or status >= 500


def error_detail(body):
    """The reason in an error answer: the API's `detail`, or the start of any other text (e.g. Vercel's own
    error page). URLs are hidden because signed ones carry upload tokens."""
    import json, re
    text = body or ''
    try:
        data = json.loads(text)
        if isinstance(data, dict) and data.get('detail'):
            text = str(data['detail'])
    except ValueError:
        pass
    text = re.sub(r'https?://\S+', '[URL]', text)
    return ' '.join(re.sub(r'[\x00-\x1f\x7f]', ' ', text).split())[:DETAIL_LIMIT]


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


# --- Server storage budget (HTTP 507 from /uploads) -------------------------------------------
STORAGE_FULL_WAITS = (300, 600, 1200, 1800)   # 5, 10, 20, then 30 minutes between tries


def storage_full_wait(count):
    """Seconds to rest after the `count`-th (1-based) consecutive 507."""
    return STORAGE_FULL_WAITS[min(max(count, 1), len(STORAGE_FULL_WAITS)) - 1]


# --- YouTube "confirm you're not a bot" ----------------------------------------------------------
BOT_PAUSE = 1800              # seconds without taking new jobs after a bot check
BOT_FAIL_AFTER = 3            # the same job hitting it this many times in a row is failed
BOT_MARKERS = ("confirm you're not a bot", 'not a bot', "you're not a robot")   # NOT "sign in to confirm your age"
BOT_FAIL_MESSAGE = ('YouTube가 봇 확인을 요구해요. PC의 agent/.env에 COOKIES_FILE'
                    '(브라우저에서 내보낸 cookies.txt)을 지정하면 해결될 수 있어요.')


def is_bot_check(text):
    """True for yt-dlp errors like "Sign in to confirm you're not a bot"."""
    low = (text or '').lower().replace('\u2019', "'")
    return any(m in low for m in BOT_MARKERS)


def bot_check_action(count):
    """What to do after the `count`-th consecutive bot check on one job: ('requeue', pause_seconds) or ('fail', pause_seconds)."""
    return ('fail' if count >= BOT_FAIL_AFTER else 'requeue', BOT_PAUSE)


# --- Thumbnails -----------------------------------------------------------------------------------
THUMB_MAX_BYTES = 5 * 1024 * 1024
THUMB_HOSTS = ('ytimg.com', 'ggpht.com')


def safe_thumbnail_url(url):
    """The URL if it is https on i.ytimg.com / *.ytimg.com / *.ggpht.com (no credentials, default port), else None."""
    from urllib.parse import urlparse
    try:
        u = urlparse(url or '')
        host = (u.hostname or '').lower()
        if u.scheme != 'https' or u.username or u.password or u.port not in (None, 443):
            return None
    except ValueError:
        return None
    return url if any(host == h or host.endswith('.' + h) for h in THUMB_HOSTS) else None


# --- Small state file (bot-check counts and pause survive an agent restart) ----------------------
def load_state(path):
    """{'pause_until': epoch seconds, 'bot_counts': {job id: n}}; a missing or corrupt file gives an empty state."""
    import json
    try:
        d = json.loads(open(path, encoding='utf-8').read())
        counts = {str(k): int(v) for k, v in (d.get('bot_counts') or {}).items() if int(v) > 0}
        import time
        # A bad clock or an edited file must not freeze the agent for longer than one pause.
        return {'pause_until': min(float(d.get('pause_until') or 0), time.time() + BOT_PAUSE), 'bot_counts': counts}
    except (OSError, ValueError, TypeError, AttributeError):
        return {'pause_until': 0.0, 'bot_counts': {}}


def save_state(path, pause_until, bot_counts):
    import json
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({'pause_until': pause_until, 'bot_counts': bot_counts}), encoding='utf-8')
    except OSError:
        pass
