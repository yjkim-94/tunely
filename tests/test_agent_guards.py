import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'agent'))
from pacing import BOT_FAIL_MESSAGE, BOT_PAUSE, bot_check_action, is_bot_check, safe_thumbnail_url


class BotCheckTest(unittest.TestCase):
    def test_detection(self):
        self.assertTrue(is_bot_check("ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies"))
        self.assertTrue(is_bot_check("Sign in to confirm you're not a bot"))
        self.assertFalse(is_bot_check('HTTP Error 403: Forbidden'))
        self.assertFalse(is_bot_check(''))
        self.assertFalse(is_bot_check(None))

    def test_requeue_twice_then_fail(self):
        self.assertEqual([bot_check_action(n)[0] for n in (1, 2, 3, 4)], ['requeue', 'requeue', 'fail', 'fail'])
        self.assertEqual(bot_check_action(1)[1], BOT_PAUSE)
        self.assertEqual(BOT_PAUSE, 1800)

    def test_fail_message_mentions_cookies_file_and_fits_api_limit(self):
        self.assertIn('COOKIES_FILE', BOT_FAIL_MESSAGE)
        self.assertLessEqual(len(BOT_FAIL_MESSAGE), 400)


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
