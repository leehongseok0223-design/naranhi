"""Run with python -B -m unittest discover -s internal/audiobook/tests."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
import nd_text
import narrate


def request(**values):
    return dict({'title': '연구', 'text': '반갑습니다.', 'voice': 'F1', 'speed': 1,
                 'language': 'auto', 'sample': False, 'clean': True}, **values)


STUDY = {'pre': '누가 읽을까요?', 'summary': '학생이 읽습니다.',
         'question': '무엇을 읽나요?', 'answer': '책입니다.', 'evidence': '학생이 책을 읽습니다.'}


class TestNarration(unittest.TestCase):
    def test_chapters_and_languages(self):
        text = ('논문 제목\n1. 서론\n이 문장은 한국어입니다. Dr. Lee tested it.\n'
                '2. 연구 방법\nこんにちは。ありがとうございます。')
        chapters = list(nd_text.prepare(text, 'auto', True))
        self.assertEqual([name for name, _ in chapters], ['제목과 요약', '1. 서론', '2. 연구 방법'])
        self.assertEqual(chapters[1][1], [
            ('1. 서론', 'ko', 1), ('이 문장은 한국어입니다.', 'ko', 1), ('Dr. Lee tested it.', 'en', 0)])
        self.assertEqual(chapters[2][1][1:], [('こんにちは。', 'ja', 1), ('ありがとうございます。', 'ja', 0)])
        self.assertEqual(list(nd_text.sentences(['Bonjour.'], 'fr')), [('Bonjour.', 'fr', 1)])

    def test_filter_is_optional(self):
        text = ('홍길동 (2025)의 결과[2]입니다. 표본 (학생 3명)입니다.\n'
                '실험\t통제\n|변수|점수|\n참고 문헌\n원문')
        self.assertEqual(list(nd_text.clean(text, True)), ['홍길동의 결과입니다. 표본 (학생 3명)입니다.'])
        self.assertEqual(list(nd_text.clean(text, False)), text.replace('\t', ' ').splitlines())

    def test_participant_counts_are_not_headings(self):
        text = '20 participants enrolled.\n18 participants finished.'
        chapters = list(nd_text.prepare(text, 'en', True))
        self.assertEqual([name for name, _ in chapters], ['본문'])

    def test_bounded_unstructured_text(self):
        text = '가' * 14000
        chapters = list(nd_text.prepare(text, 'ko', False))
        self.assertGreater(len(chapters), 1)
        for _, items in chapters:
            self.assertLessEqual(sum(len(s) for s, _, _ in items), nd_text.MAX_CHARS)
            self.assertLessEqual(max(len(s) for s, _, _ in items), 112)
        self.assertEqual(''.join(s for _, items in chapters for s, _, _ in items), text)
        many = list(nd_text.prepare('Hi. ' * 200, 'en', False))
        self.assertEqual([len(items) for _, items in many], [180, 20])

    def test_validation_and_empty_filtered_text(self):
        for field, value in [('voice', '../F1'), ('speed', True), ('speed', 42),
                             ('clean', 1), ('language', 'x')]:
            with self.assertRaises(narrate.NarrationError):
                narrate.validate(request(**{field: value}))
        with self.assertRaisesRegex(narrate.NarrationError, '읽을 문장'):
            narrate.run(request(text='참고문헌\nA reference'), None, None)

    def test_plan_with_no_site_packages(self):
        result = subprocess.run(
            [sys.executable, '-I', '-B', '-S', '-X', 'utf8', narrate.__file__, '--plan'],
            input=json.dumps(request(text='1. 서론\n시작입니다. 다음입니다.\n2. 결론\n끝입니다.\n참고문헌\n삭제')),
            capture_output=True, encoding='utf-8', timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [
            {'title': '1. 서론', 'text': '1. 서론\n시작입니다.\n다음입니다.', 'count': 3},
            {'title': '2. 결론', 'text': '2. 결론\n끝입니다.', 'count': 2}])

    def test_study_must_match_each_chapter(self):
        text = '서론\n학생이 책을 읽습니다.\n결론\n유익합니다.'
        for entries in ([STUDY], [None, STUDY], [{}, None], [dict(STUDY, answer='긴' * 1001), None]):
            with self.subTest(entries=entries), self.assertRaises(narrate.NarrationError):
                narrate.run(request(text=text, study=entries), None, None)
        parts = narrate.study_parts(dict(STUDY, answer='책입니다. 맞습니다.'),
                                    [('학생이', 'ko', 1), ('책을 읽습니다.', 'ko', 1)])
        self.assertEqual([flag for _, _, flag in parts['post'][1]], [1, 1, 4, 4])

    def test_player_keeps_text_out_of_markup(self):
        text = '</script><script>1</script> /*CAPS*/{} " \u2028'
        q = request(title=text, text=text)
        chapters = [{'title': text, 'file': 'audio/01.mp3', 'seconds': 4,
                     'captions': [[0.0, text, 1]]}]
        page = narrate.player(q, chapters)
        self.assertEqual(page.count('</script>'), 1)
        self.assertNotIn('googleapis.com', page)
        self.assertNotIn('window.claude', page)
        self.assertIn('Copyright (c) 2026 pblsketch', page)
        self.assertIn('Supertonic 3', page)
        papers = json.loads(re.search(r'const PAPERS=(.*);', page)[1])
        caps = json.loads(re.search(r'const CAPS=(.*?);let capList', page)[1])
        self.assertEqual(papers[0]['title'], text)
        self.assertEqual(caps[papers[0]['id']][0]['main'], chapters[0]['captions'])
        self.assertNotEqual(narrate.player(request(title=text, text='other'), chapters), page)

    @unittest.skipUnless(os.environ.get('SUPERTONIC_MODEL'), 'set SUPERTONIC_MODEL to a local model')
    def test_offline_study(self):
        req = request(text='서론\n학생이 책을 읽습니다.\n결론\n유익합니다.', study=[STUDY, None])
        plan = narrate.plan(req)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            result = subprocess.run(
                [sys.executable, '-I', '-B', '-X', 'utf8', narrate.__file__,
                 os.environ['SUPERTONIC_MODEL'], tmp],
                input=json.dumps(req), capture_output=True, encoding='utf-8', timeout=90)
            self.assertEqual(result.returncode, 0, result.stderr)
            progress = [json.loads(line) for line in result.stdout.splitlines()]
            total = sum(c['count'] for c in plan) + 4
            self.assertEqual([p['done'] for p in progress], list(range(1, total + 1)))
            self.assertEqual({p['total'] for p in progress}, {total})
            book = json.loads((path / 'manifest.json').read_text(encoding='utf-8'))
            first, second = book['chapters']
            self.assertNotIn('pre', second)
            self.assertNotIn('post', second)
            for chapter, expected in zip(book['chapters'], plan):
                self.assertEqual('\n'.join(c[1] for c in chapter['captions']), expected['text'])
            for key in ('pre', 'post'):
                file = f'audio/01-{key}.mp3'
                self.assertEqual(first[key]['file'], file)
                self.assertGreater((path / file).stat().st_size, 1000)
            summary, question, answer = first['post']['captions']
            self.assertEqual([summary[1], question[1], answer[1]],
                             [STUDY['summary'], STUDY['question'], STUDY['answer']])
            self.assertGreater(answer[0] - question[0], 5)
            self.assertEqual(answer[2], 4)
            page = (path / 'index.html').read_text(encoding='utf-8')
            paper, = json.loads(re.search(r'const PAPERS=(.*);', page)[1])
            self.assertEqual(paper['chapters'][0][3::2], ['audio/01-pre.mp3', 'audio/01-post.mp3'])
            caps = json.loads(re.search(r'const CAPS=(.*?);let capList', page)[1])
            self.assertEqual(caps[paper['id']][0]['post'], first['post']['captions'])

    @unittest.skipUnless(os.environ.get('SUPERTONIC_MODEL'), 'set SUPERTONIC_MODEL to a local model')
    def test_offline_export(self):
        for sample in [True, False]:
            with self.subTest(sample=sample), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp)
                result = subprocess.run(
                    [sys.executable, '-I', '-B', '-X', 'utf8', narrate.__file__,
                     os.environ['SUPERTONIC_MODEL'], tmp],
                    input=json.dumps(request(sample=sample)), capture_output=True,
                    encoding='utf-8', timeout=60)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(result.stdout), {'done': 1, 'total': 1, 'chapter': '본문'})
                audio = (path / 'audio/01.mp3').read_bytes()
                self.assertGreater(len(audio), 1000)
                self.assertEqual(audio[:3], b'\xff\xf3\x40')
                self.assertEqual((path / 'index.html').exists(), not sample)
                self.assertEqual((path / 'manifest.json').exists(), not sample)
                if not sample:
                    book = json.loads((path / 'manifest.json').read_text(encoding='utf-8'))
                    self.assertEqual(book['title'], '연구')
                    chapter, = book['chapters']
                    self.assertEqual(chapter['file'], 'audio/01.mp3')
                    self.assertEqual(chapter['captions'], [[0, '반갑습니다.', 1]])
                    self.assertAlmostEqual(chapter['seconds'], len(audio) / 4000, delta=0.001)


if __name__ == '__main__':
    unittest.main()
