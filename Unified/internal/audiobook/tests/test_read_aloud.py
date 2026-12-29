"""Live reading has a smaller model budget than audiobook export."""
import os
from pathlib import Path
import sys
from unicodedata import normalize
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
from read_aloud import fragments


class TestLiveFragments(unittest.TestCase):
    def test_sentence_end_survives_numeric_text(self):
        text = ('여러 항목에 해당하는 수치는 각각 1.3과 2.9와 3.34 및 6.78과 9.985와 4.245로 집계되었으나 '
                '차이는 통계적으로 유의하지 않았기에 이러한 가설은 기각되었습니다.')
        parts = list(fragments(text))
        self.assertEqual(' '.join(parts), text)
        self.assertGreater(len(parts), 1)
        self.assertTrue(parts[-1].endswith('이러한 가설은 기각되었습니다.'))
        self.assertTrue(all(len(normalize('NFKD', p)) <= 128 for p in parts))

    def test_spelled_initials_stay_together(self):
        for initials in ('R E S P E', 'S R L', '알 이 에스 피 이는'):
            text = ' '.join(['before'] * 10 + [initials] + ['after'] * 12)
            parts = list(fragments(text))
            self.assertEqual(' '.join(parts), text)
            self.assertTrue(any(initials in part for part in parts))

    def test_unspaced_input_balances_the_last_fragment(self):
        for text in ('a' * 129, '가' * 65, '항' * 300, '9' * 300):
            parts = list(fragments(text))
            self.assertEqual(''.join(parts), text)
            self.assertGreater(len(parts), 1)
            self.assertLessEqual(max(map(len, parts)) - min(map(len, parts)), 1)

    @unittest.skipUnless(os.environ.get('SUPERTONIC_MODEL'), 'requires local speech dependencies')
    def test_full_final_frame_only_in_live_mode(self):
        import numpy as np
        from supertonic_helper import TextToSpeech

        model = TextToSpeech.__new__(TextToSpeech)
        model.sample_rate = 100
        wave = np.ones((1, 105))
        model._infer = lambda *args: (wave, [1.0])
        self.assertEqual(len(model.synth('test', 'en', None, 1)), 100)
        self.assertEqual(len(model.synth('test', 'en', None, 1, keep_tail=True)), 105)
