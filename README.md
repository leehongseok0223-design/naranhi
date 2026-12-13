# 나란히

**원문 옆에서 번역을 읽고, 읽은 자리에서 바로 정리하세요.**

이미 구독 중인 ChatGPT나 Claude를 연결해 쓰는 Windows와 Mac용 PDF 논문 리더입니다. 논문을 찾고, 낯선 표현을 원문과 대조하고, 다음 연구에 쓸 그림과 문장을 한곳에 모을 수 있습니다.

[**Windows용 나란히 다운로드**](https://github.com/leehongseok0223-design/naranhi/releases/latest/download/Naranhi-Windows-x64.zip) · [**Mac용 나란히 다운로드**](https://github.com/leehongseok0223-design/naranhi/releases/latest/download/Naranhi-Mac.zip)  ·  [화면 예시와 설치 안내](https://leehongseok0223-design.github.io/naranhi/)  ·  [업데이트 기록](https://github.com/leehongseok0223-design/naranhi/releases)

Windows 10·11 x64 또는 Apple Silicon Mac · macOS 14 이상

## 읽고 싶은 논문 한 편으로 시작하세요

1. **논문 검색**에서 연구 주제를 입력하거나 가지고 있는 PDF를 여세요. 보관함에 주제별 폴더를 만들 수 있습니다.
2. 원문과 번역을 나란히 대조하세요. Windows에서는 **PDF**와 **텍스트** 보기를 전환할 수 있습니다. 쪽을 넘겨도 번역은 계속됩니다.
3. **정리**에서 발췌와 그림을 모으세요. 메모장에 적은 내용은 논문별로 자동 저장됩니다. 발췌를 클릭하면 그 위치로 돌아갑니다.

## 내 드라이브 설정

상단 톱니바퀴에서 **설정 → 내 드라이브**를 열고 보관함과 메모를 저장할 폴더를 선택하세요. Google Drive나 OneDrive를 사용한다면 컴퓨터에 연결한 동기화 폴더를 선택할 수 있습니다.

새 폴더를 선택하면 현재 보관함을 복사합니다. 기존 보관함을 선택하면 해당 자료를 열고, 두 보관함을 합치거나 덮어쓰지 않습니다.

- **Mac**은 선택한 위치의 `Naranhi-Mac` 폴더를 사용합니다. 기존 PDF는 원래 경로에서 열므로 원본도 따로 보관하세요.
- **Windows**는 `Naranhi-Windows` 폴더에 보관함과 PDF 사본을 함께 저장합니다.

동기화 폴더를 사용하면 드라이브 앱이 자료를 클라우드에 올릴 수 있습니다. 공유 범위를 확인하고 한 기기에서 편집을 마친 뒤 동기화가 끝나면 다른 기기에서 여세요.

## 설치와 계정 연결

### Windows

ZIP을 모두 풀고 Naranhi.exe를 실행하세요. 최신 Microsoft Edge 창에서 열립니다. Windows용은 서명되지 않았습니다. [파일 확인 안내](https://leehongseok0223-design.github.io/naranhi/#install)를 참고하세요.

나란히를 시작하거나 다른 창에서 돌아오면 [Codex CLI](https://developers.openai.com/codex/auth/)와 [Claude Code](https://code.claude.com/docs/en/cli-reference)의 로그인 상태를 자동으로 확인합니다. 웹에서만 로그인한 경우 **설정 → 구독 AI 연결**에서 원하는 도구를 설치하고 구독 계정으로 로그인하세요. 로그인 상태 확인에는 논문을 보내지 않습니다.

- 새 보관함에서 한 서비스만 연결되어 있으면 그 서비스를 선택합니다. 기존 보관함의 선택이나 열려 있는 논문의 번역 서비스는 자동으로 변경하지 않습니다.
- 상단 서비스 이름 옆의 상태를 누르면 두 도구의 상태가 보입니다. 다른 서비스로 바꾸려면 **사용하기**를 누르세요. 연결 문제로 번역이 멈췄다면 연결 후 **계속**을 누르세요.
- **개인정보 보호 모드**에서는 자동 확인과 로그인이 중지됩니다. **설정 → 내 드라이브**에서 변경할 수 있습니다.

#### Windows 번역 PDF

모든 쪽을 처리하면 서비스와 언어별로 번역 PDF를 보관함에 자동 저장합니다. 기본 위치는 `%APPDATA%\Naranhi`입니다. 보관함에서 논문을 선택하고 **번역 PDF 열기**를 누르면 저장된 번역을 사용해 읽던 쪽을 엽니다. 예전에 저장한 번역 텍스트도 추가 번역 요청 없이 PDF로 만들 수 있습니다.

- **번역 PDF 저장**으로 파일을 내려받거나 **TXT 저장**으로 텍스트를 따로 보관하세요. 번역 중에는 **부분 PDF 저장**을 누르면 아직 번역하지 않은 쪽은 원문으로 포함됩니다.
- 문단 위치가 일치하면 원문 위치에 번역을 배치합니다. 대응이 불확실하거나 공간이 부족하면 같은 쪽에 번역문과 원문 전체를 위아래로 배치합니다. 스캔 등 텍스트를 추출할 수 없는 쪽은 원문을 유지합니다.
- 번역 PDF는 쪽 이미지와 검색 가능한 텍스트층으로 구성됩니다. 개별 글자의 선택 범위는 화면과 약간 다를 수 있습니다. 파일 한도는 250MB입니다. 보관함에서 논문을 삭제하면 연결된 번역본도 삭제되므로 필요한 파일은 따로 내려받으세요.

### Mac

ZIP을 풀어 나란히 앱을 응용 프로그램 폴더로 옮기세요. 이 버전은 Apple 공증을 받지 않아 macOS에서 실행을 차단할 수 있습니다. 터미널에서 다운로드 폴더의 파일을 `shasum -a 256 ~/Downloads/Naranhi-Mac.zip`으로 확인하고 릴리스에 첨부된 SHA256SUMS.txt와 비교하세요. 출처를 신뢰하는 경우에만 [Apple 안내](https://support.apple.com/ko-kr/102445)를 참고하세요.

**설정 → 구독 AI 연결**에서 ChatGPT 또는 Claude를 선택합니다. 설치가 필요하면 **설치**를 누르고 터미널에서 Codex CLI 또는 Claude Code에 본인 계정으로 로그인하세요. 서비스 이용이 가능한 계정과 인터넷 연결이 필요합니다.

**연결 후 PDF를 열면 번역할 본문과 도표 문구가 선택한 AI로 자동 전송되며 구독 사용량이 차감될 수 있습니다.** 외부 전송이 허용된 문서만 여세요. 검색어는 학술 데이터베이스로 전송됩니다. AI 검색어 추천을 선택하면 입력한 검색어를 연결한 AI로 보냅니다.

복잡한 표, 수식, 그림 안의 글자는 위치나 번역이 달라질 수 있습니다. 수치와 연구 결론은 원문을 확인하세요.

## 문의와 구성 요소

[문제 신고 및 기능 제안](https://github.com/leehongseok0223-design/naranhi/issues)에는 개인 정보와 비공개 논문을 올리지 마세요.

이 저장소는 앱 다운로드와 안내 페이지를 제공합니다. Windows에서 논문 검색은 Crossref를 사용하고, PDF를 열 때 [PDF.js](https://github.com/mozilla/pdf.js) 6.5.438을 사용합니다. Mac의 논문 검색에 [paper-search-pro](https://github.com/O0000-code/paper-search-pro)를 사용하며 라이선스와 고지는 앱에 포함했습니다.

### 1.15 업데이트

1.14 이하에서는 새 버전을 한 번 직접 받아 주세요. 1.15부터 시작할 때와 실행 중 24시간마다 GitHub에서 새 버전을 확인합니다. 확인 요청에 논문과 메모는 포함되지 않습니다. 설치는 직접 선택합니다.

Windows 실행 파일에는 7가지 크기의 아이콘이 들어 있습니다. Windows Smart App Control에서 차단한 경우 보안 설정을 유지하고 서명된 버전을 기다려 주세요. Mac에서는 논문 검색에 ‘검색 도구 업데이트’가 보이면 눌러 주세요.

Windows 아이콘 리소스를 다시 만들려면 windows 폴더에서 `go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -ico web/favicon.ico -o resource_windows_amd64.syso`를 실행하세요.
