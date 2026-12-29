"""Local JSON-to-audiobook worker. See NOTICE.md for sources and licenses."""
import hashlib
import html
import json
from pathlib import Path
import re
import shutil
import sys

HERE = Path(__file__).resolve().parent
# -I excludes the script directory. Only import support code from the bundled
# engine, never from the selected output folder or document path.
sys.path.insert(0, str(HERE))
import nd_text

BACKGROUNDS = [
    ('rain', '빗소리', 'davenatale', '328995'),
    ('fire', '장작불', 'jmehlferber', '370938'),
    ('stream', '시냇물', 'MarcMatthewsMusic', '420557'),
    ('birds', '새소리', 'Anthousai', '398736'),
    ('cafe', '카페', 'SpliceSound', '260123'),
]


class NarrationError(Exception):
    """Safe for display. Never put text, filesystem paths or raw errors here."""


def validate(req):
    if (not isinstance(req, dict) or
            not isinstance(req.get('title'), str) or
            not isinstance(req.get('text'), str) or
            not isinstance(req.get('voice'), str) or
            not re.fullmatch('[FM][1-5]', req['voice']) or
            type(req.get('speed')) not in (float, int) or not 0.8 <= req['speed'] <= 1.5 or
            req.get('language') not in ('ko', 'en', 'ja', 'auto', 'de', 'fr', 'es', 'pt', 'it', 'ru', 'vi') or
            type(req.get('sample')) is not bool or type(req.get('clean')) is not bool):
        raise NarrationError('원고와 낭독 설정을 확인해 주세요.')


def prepare(req):
    """Both preview and rendering must use the very same cleaned sentences."""
    validate(req)
    chapters, total = [], 0
    for title, items in nd_text.prepare(req['text'], req['language'], req['clean']):
        chapters.append((title, items))
        total += len(items)
        if req['sample']:
            break
        # Keep a pathological list of tiny numbered lines within the reader's
        # import limits. Fail before loading the model or writing any audio.
        if len(chapters) > 9999 or total > 200_000:
            raise NarrationError('장이 너무 많거나 문장이 너무 많습니다. 원고를 나눠 주세요.')
    if not chapters:
        raise NarrationError('읽을 문장이 없습니다. 낭독 범위나 제외 설정을 확인해 주세요.')
    return chapters


def chapter_text(items):
    return '\n'.join(text for text, _, _ in items)


def plan(req):
    return [{'title': title, 'text': chapter_text(items), 'count': len(items)}
            for title, items in prepare(req)]


def study_parts(entry, items):
    if entry is None:
        return {}
    fields = ('pre', 'summary', 'question', 'answer', 'evidence')
    if not isinstance(entry, dict) or any(
            not isinstance(entry.get(k), str) or not entry[k].strip() or len(entry[k]) > 1000
            for k in fields):
        raise NarrationError('학습용 질문과 요약 내용을 확인해 주세요.')
    if ' '.join(entry['evidence'].split()) not in ' '.join(chapter_text(items).split()):
        raise NarrationError('이 장의 원고에서 퀴즈의 근거를 찾을 수 없습니다.')

    def lines(key):
        parts = list(nd_text.sentences(entry[key].splitlines(), 'ko'))
        if not parts or len(parts) > 30:
            raise NarrationError('학습용 질문과 요약의 문장 수를 확인해 주세요.')
        if key == 'answer':
            # Flag every answer fragment, even when split for the TTS model.
            return [(text, lang, 4) for text, lang, _ in parts]
        return parts

    return {'pre': ('미리 생각할 질문', lines('pre')),
            'post': ('요약과 퀴즈', lines('summary') + lines('question') + lines('answer'))}


def js(data):
    # JSON inside a script tag: even <!-- and </script> must remain inert.
    return json.dumps(data, separators=(',', ':')).replace('<', r'\u003c')


def player(req, chapters):
    title = req['title']
    # Separate saved positions even for papers with identical titles.
    book = hashlib.sha256(js(req).encode()).hexdigest()[:24]
    rows, captions = [], []
    for chapter in chapters:
        row = [chapter['title'], chapter['file'], chapter['seconds']]
        parts = {'main': chapter['captions']}
        for key in ('pre', 'post'):
            if key in chapter:
                part = chapter[key]
                row.extend([part['file'], part['seconds']])
                parts[key] = part['captions']
        rows.append(row)
        captions.append(parts)
    papers = [{'id': book, 'title': title, 'short': title, 'chapters': rows}]
    caps = {book: captions}
    sounds = [[key, name, f'audio/bg-{key}.mp3'] for key, name, _, _ in BACKGROUNDS]
    credits = '<br>\n'.join(
        f'{name} · {owner} <a href="https://freesound.org/s/{num}/" target="_blank" '
        f'rel="noopener">Freesound {num}</a>' for _, name, owner, num in BACKGROUNDS)
    substitutions = {
        '/*TITLE*/': html.escape(title) + ' · 나란히 오디오북',
        '/*H1*/': html.escape(title),
        '/*VOICE*/': html.escape(req['voice']),
        '/*STUDY*/': ('<p class="note">질문과 요약은 AI가 학습을 위해 작성했습니다. '
                      '원문과 대조해 주세요. 더보기에서 학습 장치를 끌 수 있습니다.</p>'
                      if any('pre' in c for c in chapters) else ''),
        '/*CREDITS*/': credits,
        '/*LICENSE*/': html.escape((HERE / 'LICENSE').read_text(encoding='utf-8')),
        '/*PAPERS*/[]': js(papers),
        '/*CAPS*/{}': js(caps),
        '/*NS*/"nangdok:"': js(f'naranhi-{book}:'),
        '/*BGS*/[]': js(sounds),
    }
    template = (HERE / 'player.tpl.html').read_text(encoding='utf-8')
    # One pass: the text itself may contain template markers.
    pattern = '|'.join(map(re.escape, substitutions))
    return re.sub(pattern, lambda match: substitutions[match.group()], template)


def render(model, voice, req, chapters, study, out):
    import lameenc
    import numpy as np

    total = sum(len(items) for _, items in chapters)
    total += sum(len(items) for extra in study for _, items in extra.values())
    done, manifest = 0, []
    sr = model.sample_rate
    pause = bytes(2 * round(sr * 0.35 / req['speed']))
    (out / 'audio').mkdir()

    def encode(file, title, items):
        nonlocal done
        # The upstream player seeks and fades by MPEG-2 frame offsets, so keep
        # the 22.05 kHz mono CBR format shared with the inter-chapter chime.
        enc = lameenc.Encoder()
        enc.silence()
        enc.set_channels(1)
        enc.set_in_sample_rate(sr)
        enc.set_out_sample_rate(22050)
        enc.set_bit_rate(32)
        enc.set_quality(2)
        count, captions = 0, []
        with (out / file).open('xb') as audio:
            for text, language, flag in items:
                if flag & 4 and captions and not captions[-1][2] & 4:
                    # Five real seconds to recall the answer, including the
                    # normal sentence gap. Count the silence in the captions.
                    silence = 5 * sr - len(pause) // 2
                    audio.write(enc.encode(bytes(2 * silence)))
                    count += silence
                wav = model.synth(text, language, voice, req['speed'])
                if not len(wav) or not np.isfinite(wav).all():
                    raise NarrationError('음성 합성에 실패했습니다. 원고와 언어를 확인해 주세요.')
                captions.append([round(count / sr, 3), text, flag])
                pcm = (np.clip(wav, -1, 1) * 32767).astype('<i2').tobytes()
                audio.write(enc.encode(pcm + pause))
                count += len(wav) + len(pause) // 2
                done += 1
                print(json.dumps({'done': done, 'total': total, 'chapter': title}), flush=True)
            audio.write(enc.flush())
            # Count encoded bytes to include MP3 padding in the chapter duration.
            seconds = round(audio.tell() / 4000, 3)
        return {'title': title, 'file': file, 'seconds': seconds, 'captions': captions}

    for number, (title, items) in enumerate(chapters, 1):
        stem = f'audio/{number:02d}'
        chapter = encode(stem + '.mp3', title, items)
        for key, (label, extra) in study[number - 1].items():
            chapter[key] = encode(f'{stem}-{key}.mp3', label, extra)
        manifest.append(chapter)
    return manifest


def run(req, model_dir, out):
    chapters = prepare(req)
    entries = req.get('study')
    if req['sample'] or entries is None:
        entries = [None] * len(chapters)
    if not isinstance(entries, list) or len(entries) != len(chapters):
        raise NarrationError('원고와 학습용 질문의 장 수가 다릅니다.')
    study = [study_parts(e, items) for e, (_, items) in zip(entries, chapters)]

    from supertonic_helper import load_text_to_speech, load_voice_style
    try:
        model = load_text_to_speech(str(model_dir / 'onnx'))
        voice = load_voice_style(model_dir / 'voice_styles' / (req['voice'] + '.json'))
    except Exception as exc:
        raise NarrationError('Supertonic 3 모델과 목소리 파일을 확인해 주세요.') from exc

    manifest = render(model, voice, req, chapters, study, out)
    if req['sample']:
        return
    for key, *_ in BACKGROUNDS:
        shutil.copyfile(HERE / f'bg-{key}.mp3', out / 'audio' / f'bg-{key}.mp3')
    shutil.copyfile(HERE / 'chime.mp3', out / 'audio' / 'chime.mp3')
    (out / 'index.html').write_text(player(req, manifest), encoding='utf-8')
    (out / 'manifest.json').write_text(json.dumps({
        'title': req['title'], 'chapters': manifest,
    }, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    try:
        request = json.load(sys.stdin)
        if sys.argv[1:] == ['--plan']:
            print(json.dumps(plan(request), ensure_ascii=False))
        else:
            run(request, Path(sys.argv[1]), Path(sys.argv[2]))
    except NarrationError as error:
        sys.exit(str(error))
    except ImportError:
        sys.exit('음성 합성 패키지를 확인해 주세요. numpy, onnxruntime, lameenc가 필요합니다.')
    except OSError:
        sys.exit('오디오북을 저장할 수 없습니다. 저장 공간과 쓰기 권한을 확인해 주세요.')
    except Exception:
        sys.exit('낭독 중 오류가 발생했습니다. 목소리와 원고를 확인해 주세요.')
