import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'agent'))
import json, tempfile
from pacing import BOT_FAIL_MESSAGE, BOT_PAUSE, bot_check_action, is_bot_check, load_state, safe_thumbnail_url, save_state, storage_full_wait


class BotCheckTest(unittest.TestCase):
    def test_detection(self):
        self.assertTrue(is_bot_check("ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies"))
        self.assertTrue(is_bot_check("Sign in to confirm you're not a bot"))
        self.assertFalse(is_bot_check('HTTP Error 403: Forbidden'))
        self.assertFalse(is_bot_check('ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.'))
        self.assertFalse(is_bot_check(''))
        self.assertFalse(is_bot_check(None))

    def test_requeue_twice_then_fail(self):
        self.assertEqual([bot_check_action(n)[0] for n in (1, 2, 3, 4)], ['requeue', 'requeue', 'fail', 'fail'])
        self.assertEqual(bot_check_action(1)[1], BOT_PAUSE)
        self.assertEqual(BOT_PAUSE, 1800)

    def test_fail_message_mentions_cookies_file_and_fits_api_limit(self):
        self.assertIn('COOKIES_FILE', BOT_FAIL_MESSAGE)
        self.assertLessEqual(len(BOT_FAIL_MESSAGE), 400)


class StorageBackoffTest(unittest.TestCase):
    def test_backoff(self):
        self.assertEqual([storage_full_wait(n) // 60 for n in (1, 2, 3, 4, 5, 99)], [5, 10, 20, 30, 30, 30])
        self.assertEqual(storage_full_wait(0), 300)


class StateFileTest(unittest.TestCase):
    def test_roundtrip_missing_and_corrupt(self):
        from pathlib import Path
        d = Path(tempfile.mkdtemp())
        empty = {'pause_until': 0.0, 'bot_counts': {}}
        self.assertEqual(load_state(d / 'nope.json'), empty)
        save_state(d / 'sub' / 's.json', 123.5, {'a': 2})
        self.assertEqual(load_state(d / 'sub' / 's.json'), {'pause_until': 123.5, 'bot_counts': {'a': 2}})
        import time
        save_state(d / 's2.json', time.time() + 10 * 86400, {})
        self.assertLessEqual(load_state(d / 's2.json')['pause_until'], time.time() + BOT_PAUSE + 1)
        save_state(d / 's3.json', time.time() + 60, {})
        self.assertAlmostEqual(load_state(d / 's3.json')['pause_until'], time.time() + 60, delta=2)
        for bad in ['{not json', '[]', '{"pause_until": "x"}', '{"bot_counts": 5}']:
            (d / 'bad.json').write_text(bad)
            self.assertEqual(load_state(d / 'bad.json'), empty, bad)


class ThumbnailTest(unittest.TestCase):
    def test_allowed_hosts(self):
        for url in ['https://i.ytimg.com/vi/abc/hqdefault.jpg', 'https://i9.ytimg.com/vi/a/b.jpg', 'https://yt3.ggpht.com/x=s88']:
            self.assertEqual(safe_thumbnail_url(url), url)

    def test_rejected(self):
        for url in ['http://i.ytimg.com/a.jpg', 'https://evil.test/a.jpg', 'https://ytimg.com.evil.test/a.jpg', 'https://notytimg.com/a.jpg',
                    'https://user@i.ytimg.com/a.jpg', 'https://i.ytimg.com:8443/a.jpg', 'file:///etc/passwd', 'https://127.0.0.1/a.jpg',
                    '', None, 'https://[::1/a']:
            self.assertIsNone(safe_thumbnail_url(url), url)


if __name__ == '__main__':
    unittest.main()
