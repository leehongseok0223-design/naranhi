"""Adapted from pblsketch/audiobook-maker's nd_text.py (MIT, see LICENSE).

Naranhi has already extracted the PDF. Use only the supplied text and never
reopen the document or run a PDF command.
"""
import re
from unicodedata import normalize

# Use a single heading convention per book to avoid splitting numbered lists
# under chapter headings. Require at least two hits, like audiobook-maker.
CHAPTER_PATTERNS = [
    r'^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+\s*\.\s*\S',
    r'^(?:제\s*)?\d{1,3}\s*장\b|^第\s*\d{1,3}\s*章',
    r'^chapter\s+(?:[ivxlcdm]+|\d+)\b',
    r'^[IVX]+\.\s+\S',
    r'^\d{1,2}[.)]\s+[가-힣A-Za-z]',
    r'^(?:\d{1,2}\s+)?(?:서론|이론적 배경|연구 방법|연구 결과|논의|결론|introduction|methods?|results?|discussion|conclusions?)\s*[:：]?$',
]
RE_REF = re.compile(r'^(?:\d+[.)]?\s+)?(?:참\s*고\s*문\s*헌|참고\s*자료|参考文献|references|bibliography)\s*[:：]?$', re.I)
YEAR = r'(?:19|20)\d{2}[a-z]?'
RE_PAREN = re.compile(r' *[(（]([^()（）]{1,250})[)）]')
RE_BARE_YEARS = re.compile(r'^\s*' + YEAR + r'(?:\s*[:,]\s*(?:p{1,2}\.\s*)?[\d–~-]+)?'
                           r'(?:\s*[,;]\s*' + YEAR + r')*\s*$')
RE_NAME_YEAR = re.compile(r'[가-힣A-Za-z.&]\s*,\s*' + YEAR + r'(?![년\d])')
RE_FOOT_MARK = re.compile(r'[¹²³⁰⁴-⁹]+|\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]')
RE_FOOT_LINE = re.compile(r'^[¹²³⁰⁴-⁹]+\s')
RE_NUM_ONLY = re.compile(r'(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+|[IVX]+|\d{1,3}|[가-하A-Za-z])\.')
RE_BOUNDARY = re.compile(r'(?<!Dr\.)(?<!Mr\.)(?<!Ms\.)(?<!e\.g\.)(?<!i\.e\.)(?<!et al\.)'
                         r'(?<=[.!?])\s+|(?<=[。？！])|(?<=다\.)(?=[가-힣])|(?<=[.!?]["”’])\s+')
CJK = re.compile(r'[가-힣ぁ-ヿ一-鿿]')
MAX_CHARS = 3000
MAX_SENTENCES = 180


def _cite(match):
    text = match.group(1)
    return '' if RE_BARE_YEARS.match(text) or RE_NAME_YEAR.search(text) else match.group()


def clean(text, enabled):
    for raw in normalize('NFC', text).splitlines():
        line = raw.strip()
        if not line:
            continue
        if enabled:
            line = re.sub(r'^#{1,6}\s+', '', line)
            if RE_REF.match(line):
                break
            if '\t' in line or line.count('|') >= 2 or RE_FOOT_LINE.match(line):
                continue
            line = RE_PAREN.sub(_cite, ' '.join(line.split()))
            line = RE_FOOT_MARK.sub('', line)
        line = ' '.join(line.split())
        if line:
            yield line


def split_chapters(lines):
    for pattern in CHAPTER_PATTERNS:
        heading = re.compile(pattern, re.I)
        hits = [i for i, line in enumerate(lines) if len(line) <= 60 and heading.match(line)]
        if len(hits) >= 2:
            if hits[0]:
                yield '제목과 요약', lines[:hits[0]]
            for start, stop in zip(hits, hits[1:] + [len(lines)]):
                yield lines[start], lines[start:stop]
            return
    yield '본문', lines


def language_of(text, language):
    if language != 'auto':
        return language
    if re.search(r'[ぁ-ヿ]', text):
        return 'ja'
    hangul = len(re.findall(r'[가-힣]', text))
    latin = len(re.findall(r'[A-Za-z]', text))
    if latin > 2 * hangul and (not hangul or latin > 10):
        return 'en'
    return 'ko'


def chunks(text):
    # Bound each model call even if a PDF contains no punctuation or spaces.
    limit = 112 if CJK.search(text) else 220
    start = 0
    while len(text) - start > limit:
        stop = start + limit
        for boundary in (',', '，', '、', ' '):
            pos = text.rfind(boundary, start + limit // 2, stop)
            if pos != -1:
                stop = pos + 1
                break
        yield text[start:stop].strip()
        start = stop
    if start < len(text):
        yield text[start:].strip()


def sentences(lines, language):
    for line in lines:
        first, prefix = True, ''
        for part in RE_BOUNDARY.split(line):
            text = (prefix + part).strip()
            prefix = ''
            if RE_NUM_ONLY.fullmatch(text):
                prefix = text + ' '
                continue
            for chunk in chunks(text):
                if not any(c.isalnum() for c in chunk):
                    continue
                yield chunk, language_of(chunk, language), int(first)
                first = False
        if prefix:
            yield prefix.strip(), language_of(prefix, language), int(first)


def prepare(text, language, filter_text):
    for title, lines in split_chapters(list(clean(text, filter_text))):
        part, count, items = 1, 0, []
        for item in sentences(lines, language):
            if count + len(item[0]) > MAX_CHARS or len(items) == MAX_SENTENCES:
                yield f'{title} · {part}', items
                part, count, items = part + 1, 0, []
            count += len(item[0])
            items.append(item)
        if items:
            yield (title if part == 1 else f'{title} · {part}'), items
