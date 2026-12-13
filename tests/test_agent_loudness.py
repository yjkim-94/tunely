import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'agent'))
from loudness import compute_gain, parse_loudnorm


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
        out = 'noise\n{\n "input_i" : "-17.52",\n "input_tp" : "-2.10",\n "input_lra" : "5"\n}\n'
        self.assertEqual(parse_loudnorm(out), (-17.52, -2.10))
        self.assertIsNone(parse_loudnorm('{"input_i":"-inf","input_tp":"-inf"}'))
        self.assertIsNone(parse_loudnorm('no json'))


if __name__ == '__main__':
    unittest.main()
