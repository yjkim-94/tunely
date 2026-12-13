import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'agent'))
from pacing import HEARTBEAT_POLL, fail_message, heartbeat_due, idle_interval, retry_delay, should_retry


class PacingTest(unittest.TestCase):
    def test_retry_delays(self):
        self.assertEqual([retry_delay(i) for i in range(4)], [2, 5, 15, None])
        self.assertIsNone(retry_delay(-1))

    def test_retry_only_connection_errors_and_5xx(self):
        self.assertTrue(should_retry(None))
        self.assertTrue(should_retry(502))
        self.assertFalse(should_retry(409))
        self.assertFalse(should_retry(401))

    def test_idle_interval_grows_to_15(self):
        self.assertEqual([idle_interval(n) for n in range(7)], [5, 7, 9, 11, 13, 15, 15])
        self.assertEqual(idle_interval(0), 5)   # a received job resets the counter to 0

    def test_heartbeat_gap_stays_under_online_window(self):
        # simulate the 5 s wake-ups: worst-case silence between sends must stay < 30 s
        last, worst = 0, 0
        for t in range(HEARTBEAT_POLL, 300, HEARTBEAT_POLL):
            if heartbeat_due(t - last):
                worst = max(worst, t - last)
                last = t
        self.assertEqual(worst, 20)
        self.assertFalse(heartbeat_due(19.9))

    def test_fail_message(self):
        self.assertEqual(fail_message('YouTube 다운로드 실패', 'ERROR: x'), 'YouTube 다운로드 실패: ERROR: x')
        self.assertEqual(fail_message('처리 실패', 'M4A 변환 실패: boom'), 'M4A 변환 실패: boom')
        self.assertEqual(fail_message('처리 실패', ''), '처리 실패: 알 수 없는 오류')
        self.assertLessEqual(len(fail_message('서버 연결 실패', 'e' * 900)), 400)


if __name__ == '__main__':
    unittest.main()
