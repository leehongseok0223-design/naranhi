"""Package a prebuilt portable Windows executable in a Korean, per-user installer."""

import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def check_app(path):
    with path.open('rb') as f:
        if f.read(2) != b'MZ':
            raise ValueError('Expected a Windows executable')
        f.seek(60)
        offset, = struct.unpack('<I', f.read(4))
        f.seek(offset)
        header = f.read(94)
    if (not header.startswith(b'PE\x00\x00\x64\x86')
            or header[24:26] != b'\x0b\x02' or header[92:94] != b'\x02\x00'):
        raise ValueError('Expected a Windows x64 GUI executable')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path, help='Naranhi.exe from the portable build')
    parser.add_argument('output', type=Path, help='new setup .exe file')
    args = parser.parse_args()
    if args.output.suffix.lower() != '.exe' or args.output.exists() or args.output.is_symlink():
        parser.error('Use a new .exe output path. Existing files are never overwritten.')
    compiler = shutil.which(os.environ.get('MAKENSIS', 'makensis'))
    if not compiler:
        parser.error('Install NSIS 3 or set MAKENSIS to the makensis executable.')
    match = re.search(r'^const version = "([0-9]+\.[0-9]+(?:\.[0-9]+)?)"$',
                      (ROOT / 'updates.go').read_text(encoding='utf-8'), re.M)
    if not match:
        parser.error('Cannot read the application version from updates.go.')
    version = match[1]
    # Staging fixed names avoids evaluating user paths as NSIS source or macros.
    with tempfile.TemporaryDirectory(prefix='naranhi-setup-') as temp:
        stage = Path(temp)
        payload = stage / 'Naranhi.exe'
        shutil.copyfile(args.app, payload)
        try:
            check_app(payload)
        except (struct.error, ValueError) as exc:
            parser.error(str(exc))
        for file in (HERE / 'setup.nsi', ROOT / 'web/favicon.ico',
                     ROOT / 'web/PDFjs-LICENSE.txt'):
            shutil.copyfile(file, stage / file.name)
        shutil.copyfile(ROOT / 'web/ResearchSkills/LICENSE.txt',
                        stage / 'ResearchSkills-LICENSE.txt')
        switch = '/' if os.name == 'nt' else '-'
        defs = {'APP_VERSION': version, 'FILE_VERSION': version + '.0' * (3 - version.count('.')),
                'SIZE_KB': (payload.stat().st_size + 1023) // 1024}
        subprocess.run([compiler, switch+'V2', switch+'WX', switch+'INPUTCHARSET', 'UTF8',
                        *(switch+'D'+k+'='+str(v) for k,v in defs.items()), 'setup.nsi'],
                       cwd=stage, check=True)
        result = (stage / 'Naranhi-Setup-x64.exe').read_bytes()
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open('xb') as dest:
            dest.write(result)
        print('Naranhi', version, 'Windows x64')
        print(hashlib.sha256(result).hexdigest(), args.output)


if __name__ == '__main__':
    main()
