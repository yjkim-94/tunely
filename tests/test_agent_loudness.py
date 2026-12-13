import re, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'agent'))
from loudness import compute_gain, parse_ebur128, plan_encode


class GainTest(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(compute_gain(-20, -10), 6.0)
        self.assertEqual(compute_gain(-9, -3), -5.0)
        self.assertEqual(compute_gain(-14, -3), 0.0)

    def test_clamp(self):
        self.assertEqual(compute_gain(-40, -30), 12.0)
        self.assertEqual(compute_gain(0, -3), -12.0)

    def test_true_peak_limit(self):
        self.assertEqual(compute_gain(-20, -4), 3.0)       # would be +6, peak allows +3
        self.assertEqual(compute_gain(-20, -0.5), 0.0)     # already above ceiling: no boost
        self.assertEqual(compute_gain(-5, 0.0), -9.0)      # cuts are never limited

    def test_parse(self):
        self.assertEqual(parse_ebur128(EBUR), (-31.8, -28.1))
        self.assertIsNone(parse_ebur128(re.sub(r'I:(\s+)-31.8', r'I:\1-inf', EBUR)))
        self.assertIsNone(parse_ebur128(re.sub(r'I:(\s+)-31.8', r'I:\1-80.0', EBUR)))
        self.assertIsNone(parse_ebur128(re.sub(r'Peak:(\s+)-28.1', r'Peak:\1-inf', EBUR)))
        self.assertIsNone(parse_ebur128('no summary here'))


class PlanTest(unittest.TestCase):
    def test_copy_small_gain_keeps_original(self):
        p = plan_encode(True, 2.9)
        self.assertEqual((p['apply_gain'], p['reencode'], p['codec_args'], p['filter_args'], p['source_codec']),
                         (False, False, ['-c:a', 'copy'], [], 'aac'))

    def test_copy_threshold_reencodes(self):
        for g in (3.0, -3.0, -8.5):
            p = plan_encode(True, g)
            self.assertTrue(p['reencode'])
            self.assertEqual(p['codec_args'], ['-c:a', 'aac', '-b:a', '192k'])
            self.assertEqual(p['filter_args'], ['-af', f'volume={g:g}dB'])
            self.assertEqual(p['source_codec'], 'aac+vol')
            self.assertLessEqual(len(p['source_codec']), 20)

    def test_copy_without_gain(self):
        p = plan_encode(True, None)
        self.assertEqual((p['reencode'], p['codec_args'], p['source_codec']), (False, ['-c:a', 'copy'], 'aac'))

    def test_reencode_path(self):
        p = plan_encode(False, 0.1)
        self.assertEqual((p['reencode'], p['filter_args'], p['codec_args'], p['source_codec']),
                         (True, ['-af', 'volume=0.1dB'], ['-c:a', 'aac', '-q:a', '1'], None))
        self.assertEqual(plan_encode(False, 0.0)['filter_args'], [])
        self.assertEqual(plan_encode(False, None)['filter_args'], [])
        self.assertTrue(plan_encode(False, None)['reencode'])


EBUR = (
    "size=N/A time=00:00:04.90 bitrate=N/A speed= 223x    \n"
    "[Parsed_ebur128_0 @ 0x55f1b948c100] Summary:\n\n"
    "  Integrated loudness:\n    I:         -31.8 LUFS\n    Threshold: -41.8 LUFS\n\n"
    "  Loudness range:\n    LRA:         0.0 LU\n    Threshold: -51.8 LUFS\n"
    "    LRA low:   -31.8 LUFS\n    LRA high:  -31.8 LUFS\n\n"
    "  True peak:\n    Peak:      -28.1 dBFS\n"
    "size=N/A time=00:00:04.99 bitrate=N/A speed= 220x\n"
).replace('    ', '\t')


if __name__ == '__main__':
    unittest.main()
