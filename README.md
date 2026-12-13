# 나란히 2.0.1

**원문 옆에서 번역을 읽고, 읽은 자리에서 바로 정리하세요.**

Mac과 Windows에서 같은 화면으로 논문을 검색하고, 원문과 번역을 대조하고, 발췌와 메모를 정리할 수 있습니다. 처음 열면 번역이 포함된 가상 논문 3쪽이 표시됩니다. 예제는 구독을 연결하기 전에도 읽을 수 있습니다.

[**Windows x64 다운로드**](https://github.com/leehongseok0223-design/naranhi/releases/download/v2.0.1/Naranhi-Unified-Windows-x64.zip) · [**Apple Silicon Mac 다운로드**](https://github.com/leehongseok0223-design/naranhi/releases/download/v2.0.1/Naranhi-Unified-Mac.zip) · [30초 소개 영상](https://leehongseok0223-design.github.io/naranhi/#video) · [화면 예시와 설치 안내](https://leehongseok0223-design.github.io/naranhi/) · [릴리스와 SHA-256](https://github.com/leehongseok0223-design/naranhi/releases/tag/v2.0.1)

## 설치와 구독 연결

1. [Windows 설치 안내](https://leehongseok0223-design.github.io/naranhi/#install)와 [Mac 설치 안내](https://leehongseok0223-design.github.io/naranhi/#mac)에서 운영체제별 설치 방법과 파일 확인 명령을 볼 수 있습니다. 해시가 다르거나 악성 소프트웨어 경고가 뜨면 실행하지 마세요.
2. **Windows 10·11 x64**에서는 ZIP을 모두 풀고 `NaranhiUnified.exe`를 실행하세요. Microsoft Edge WebView2 런타임이 필요합니다. Windows용 실행 파일에는 디지털 서명이 없습니다. Smart App Control이 차단하면 보안 설정을 유지하고 서명된 버전을 기다려 주세요.
3. **Apple Silicon Mac**에서는 ZIP을 풀어 `NaranhiUnified.app`을 응용 프로그램 폴더로 옮기세요. 이 버전은 Apple 공증을 받지 않아 실행이 차단될 수 있습니다. 출처를 확인하고 신뢰하는 경우에만 [Apple 안내](https://support.apple.com/ko-kr/102445)를 참고하세요.
4. 번역이나 채팅을 사용하려면 상단 톱니바퀴를 눌러 **설정 → 구독 및 번역**에서 ChatGPT 또는 Claude를 선택하세요. 필요하면 **설치**와 **로그인**을 이용해 [Codex CLI](https://developers.openai.com/codex/auth/) 또는 [Claude Code](https://code.claude.com/docs/en/cli-reference)에 본인 계정을 연결하세요. 서비스 이용이 가능한 계정과 인터넷 연결이 필요합니다.

> **PDF를 열기 전에 전송 범위를 확인하세요.** 구독을 연결하고 전체 자동 번역을 켜면 새 PDF를 열 때부터 본문, 도표 문구와 기기에서 인식한 글자가 선택한 AI에 순서대로 전송됩니다. 구독 사용량이 차감될 수 있습니다. 외부 전송이 허용된 문서에만 사용하세요. 자동 번역은 **설정 → 구독 및 번역 → PDF를 열면 전체 자동 번역**에서 끌 수 있습니다. 외부 요청을 중지하려면 **설정 → 개인정보 및 업데이트 → 개인정보 보호 모드**를 켜세요.

## 논문을 읽고 정리하기

- **논문 검색**에서 DOI를 붙여 넣거나 키워드·제목·저자·학회 및 학술지 중 하나를 선택해 찾으세요. 검색어가 학술지 이름과 같을 때는 **키워드**를 고르면 여러 학술지를 함께 검색합니다. **본문 검색**으로 내 보관함을 검색하세요. 보관함 행을 선택하면 서지·메모·채팅·표시가 열리고 제목을 누르면 논문을 읽을 수 있습니다.
- **큰 화면**을 누르면 보관함과 메모가 접히고 각 칸 너비에 맞게 두 쪽이 커집니다. 복사 옆의 **메모 사이드바** 버튼으로 메모만 펼칠 수 있습니다. 큰 화면을 끄려면 Esc를 누르세요.
- 번역을 기다리는 동안 오른쪽에도 원문이 보입니다. 한 쪽의 번역이 도착하면 해당 쪽에 표시됩니다. 새 이론명에 원하는 번역이 있으면 **설정 → 구독 및 번역**의 용어집에 등록하세요.
- **원본 양식**과 **텍스트** 보기를 선택하세요. 번역 글꼴은 **설정 → 글씨체**에서 선택하세요. 자동 번역은 현재 읽는 쪽과 관계없이 1쪽부터 진행합니다. 식별된 저자·학술지·참고문헌은 원문으로 남깁니다. 복잡한 표와 그림, 수식, 숫자는 원문과 대조하세요.
- **이미 번역한 쪽**은 같은 PDF의 원문과 언어·용어집 설정이 일치하면 ChatGPT와 Claude를 바꿔도 다시 사용합니다. 두 서비스에 모두 번역이 있으면 선택한 서비스의 번역을 먼저 보여 줍니다.
- 형광펜과 밑줄로 발췌를 표시하고 그림은 영역으로 저장하세요. **채팅**에서 논문에 대해 질문하고 답변의 인용문과 쪽을 확인하세요. **자료 정리**에서 제안한 서지·폴더·태그 변경은 검토 후 직접 적용합니다.
- **연구실**에서 서지를 관리하고 원고를 작성하세요. 인용 전에는 저자명과 발행 정보를 확인하세요. HWPX·DOCX 저장에는 이음오피스 CLI가 필요합니다.

## 이전 나란히에서 옮기기

2.0.1 통합판은 1.x 앱과 별도 보관함을 사용합니다. 이전 앱을 닫고 원본 PDF와 기존 보관함을 먼저 백업하세요.

1. 통합판에서 **설정 → 보관함 및 백업 → 이전 나란히 가져오기**를 누르고 `Library-v1.json` 또는 `library.dat`가 있는 이전 보관함 폴더를 선택하세요. Mac의 LZFSE 압축 자료는 Mac에서 먼저 가져오세요.
2. 같은 PDF를 이미 등록해 번역이 빠졌다면 같은 폴더를 다시 가져오세요. 중복 논문을 만들지 않고 누락된 번역을 보충합니다.
3. 이전 Mac 앱의 영어 → 한국어 Apple 번역은 호환되는 쪽을 읽기 화면에서 볼 수 있습니다. 원문 언어는 자동 감지 또는 영어, 번역 언어는 한국어로 설정하고 용어집은 비워 두세요. 기존 번역의 위치가 맞지 않을 때는 **번역 저장 → 이전 번역 원문 확인**에서 내용을 확인할 수 있습니다.
4. **가져온 뒤에도 원본 PDF와 이전 보관함을 유지하세요.** 통합판은 원본 위치에 연결합니다. 특히 이전 Windows 보관함의 `.dat` 파일을 옮기거나 이전 앱에서 논문을 삭제하면 통합판이 PDF를 열지 못할 수 있습니다.

## 보관함과 새 버전 알림

**설정 → 보관함 및 백업 → 저장 폴더 선택**에서 빈 폴더를 고르면 현재 보관함을 복사합니다. 기존 보관함을 고르면 해당 자료를 엽니다. 동기화 폴더는 드라이브 앱이 클라우드에 올릴 수 있습니다. **암호화 백업**에는 서지·번역·메모·표시·원고가 포함됩니다. 원본 PDF와 구독 설정은 따로 보관하세요. 암호화는 백업 파일에 적용됩니다.

**새 버전 알림**은 기본으로 켜져 있습니다. 시작할 때와 실행 중 하루 한 번 GitHub에서 운영체제에 맞는 새 정식 버전을 확인합니다. **설정 → 개인정보 및 업데이트 → 새 버전 알림 → 지금 확인**으로 직접 확인할 수 있습니다. 설치는 사용자가 선택합니다. 앱을 종료하거나 개인정보 보호 모드를 켜면 확인을 중단합니다.

[개인정보 처리 안내](https://leehongseok0223-design.github.io/naranhi/privacy.html) · [업데이트 기록](https://github.com/leehongseok0223-design/naranhi/releases) · [문의와 문제 신고](https://github.com/leehongseok0223-design/naranhi/issues)

공개 이슈에 개인 정보, 계정 정보, 비공개 논문을 올리지 마세요.

국내 학술지·학회명 검색에는 [한국연구재단 KCI인용지수정보](https://www.data.go.kr/data/3049380/fileData.do)의 발행기관·학술지명·ISSN을 활용합니다. 논문 정보는 Crossref·OpenAlex에서, arXiv 식별자는 DataCite에서 확인합니다. 검색 서비스의 제공 범위와 접근 권한에 따라 일부 자료는 표시되지 않을 수 있습니다.

## 1.x 사용자와 개발자를 위한 안내

[기존 1.15 배포 파일](https://github.com/leehongseok0223-design/naranhi/releases/tag/v1.15)과 [기존 앱 사용 안내](https://github.com/leehongseok0223-design/naranhi/blob/a3ed2da53a99ff2f4d7c3788cdd9c391ba441cce/README.md)는 별도로 유지합니다. 1.15를 다시 받으려면 버전이 지정된 1.15 릴리스에서 파일을 선택하세요. 이 저장소의 `windows/`는 기존 Windows판 소스입니다. 통합판은 위의 운영체제별 ZIP을 사용하세요.

기존 Windows 아이콘 리소스를 다시 만들려면 `windows` 폴더에서 `go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -ico web/favicon.ico -o resource_windows_amd64.syso`를 실행하세요.
