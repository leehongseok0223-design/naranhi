"""One local model per active reader. Sentences and MP3s stay in pipes."""
from bisect import bisect_right
import json
from pathlib import Path
import re
import struct
import sys
from unicodedata import normalize

sys.path.insert(0, str(Path(__file__).resolve().parent))
import nd_text
from narrate import validate

# Spelling used by readSpeech.ts. The last Korean letter may carry a particle.
LETTER = r'(?:에이치|에이|비|씨|디|이|에프|지|아이|제이|케이|엘|엠|엔|오|피|큐|알|에스|티|유|브이|더블유|엑스|와이)'
INITIALS = re.compile(r'(?<!\w)(?:[A-Z](?: [A-Z])+(?![a-zA-Z])|' + LETTER + r'(?: ' + LETTER + r')+)')


def fragments(text):
    # Long utterances can lose words inside the model, before MP3 encoding.
    # Count decomposed characters as in the tokenizer, with extra room for
    # unexpanded digits. Split the original string so syllables stay intact.
    text = normalize('NFC', text.strip())
    protected = {i for m in INITIALS.finditer(text) for i in range(m.start() + 1, m.end())}
    limit = 128
    cost = [0]
    for char in text:
        cost.append(cost[-1] + (4 if char.isdecimal() else len(normalize('NFKD', char))))
    start = 0
    while cost[-1] - cost[start] > limit:
        # Aim for similar lengths, avoiding a final word on its own. Prefer
        # clause boundaries, then spaces, then a hard split for unspaced PDFs.
        left = cost[-1] - cost[start]
        count = (left + limit - 1) // limit
        target = cost[start] + left / count
        end = bisect_right(cost, min(cost[start] + limit, cost[-1] - limit // 3)) - 1

        def score(i):
            punct = text[i-1] in '。！？、，；：' or (
                text[i-1] in '.,!?;:' and text[i].isspace())
            penalty = 0 if punct else 24 if text[i].isspace() else limit
            return (i in protected, penalty + abs(cost[i] - target))

        stop = min(range(bisect_right(cost, cost[start] + limit // 3), end + 1), key=score)
        part = text[start:stop].strip()
        if part:
            yield part
        start = stop
    if part := text[start:].strip():
        yield part


def synthesize(request, model, voice):
    import lameenc
    import numpy as np

    # Do not apply the book's citation, heading or reference filters here.
    text = request['text']
    language = nd_text.language_of(text, request['language'])
    enc = lameenc.Encoder()
    enc.silence()
    enc.set_channels(1)
    enc.set_in_sample_rate(model.sample_rate)
    enc.set_out_sample_rate(model.sample_rate)
    enc.set_bit_rate(64)
    enc.set_quality(2)
    audio = bytearray()
    for chunk in fragments(text):
        wave = model.synth(chunk, language, voice, 1.0, keep_tail=True)
        if not len(wave) or not np.isfinite(wave).all():
            raise ValueError
        pcm = (np.clip(wave, -1, 1) * 32767).astype('<i2').tobytes()
        audio.extend(enc.encode(pcm))
    audio.extend(enc.flush())
    return audio


def serve(directory):
    from supertonic_helper import load_text_to_speech, load_voice_style

    model = load_text_to_speech(str(directory / 'onnx'))
    voices = {}
    while line := sys.stdin.buffer.readline(8192):
        req = json.loads(line)
        validate(req)
        if not 0 < len(req['text']) <= 300:
            raise ValueError
        key = req['voice']
        if key not in voices:
            voices[key] = load_voice_style(directory / 'voice_styles' / (key + '.json'))
        audio = synthesize(req, model, voices[key])
        sys.stdout.buffer.write(struct.pack('>I', len(audio)))
        sys.stdout.buffer.write(audio)
        sys.stdout.buffer.flush()
        del req, line, audio


if __name__ == '__main__':
    try:
        serve(Path(sys.argv[1]))
    except Exception:
        # A closed pipe or failed model must not print document text or paths.
        sys.exit(1)
