<h1 align="center"><a href="https://leehongseok0223-design.github.io/naranhi/"><img src="media/readme/hero.svg" width="820" alt="나란히 Windows · Mac 2.0.44 · 원문과 번역을 나란히. ChatGPT나 Claude로 논문을 번역하고, 원문과 번역을 번갈아 들으며 근거 문장과 내 생각을 정리하세요."></a></h1>

<p align="center">
  <a href="https://apps.microsoft.com/detail/9NX313D0Z04R?hl=ko-KR&amp;gl=KR"><img src="media/readme/btn-windows.svg" width="280" alt="Microsoft Store에서 설치 (Windows)"></a>&nbsp;
  <a href="https://github.com/leehongseok0223-design/naranhi/releases/download/v2.0.44/Naranhi-Unified-Mac.zip"><img src="media/readme/btn-mac.svg" width="280" alt="Mac용 2.0.44 다운로드"></a>
</p>

**GitHub 2.0.44** · [Windows x64 EXE](https://github.com/leehongseok0223-design/naranhi/releases/download/v2.0.44/Naranhi-Unified-Windows-x64.exe) · [Apple Silicon Mac ZIP](https://github.com/leehongseok0223-design/naranhi/releases/download/v2.0.44/Naranhi-Unified-Mac.zip) · [파일 확인](GUIDE.md#설치와-파일-확인)<br>
Microsoft Store판 2.0.44도 인증 심사에 제출했으며, 통과하면 자동으로 게시됩니다.

**나란히**는 PDF 원문과 번역을 한 화면에서 읽고 들으며, 근거 문장과 그림을 논문별로 정리하는 리더입니다.

[30초 소개 영상](https://leehongseok0223-design.github.io/naranhi/#video) · [설치와 사용 안내](GUIDE.md) · [개인정보 처리 안내](https://leehongseok0223-design.github.io/naranhi/privacy.html)

## 처음 사용하기

1. **설치**
   - **Windows 10·11 x64**에서는 [Microsoft Store에서 나란히](https://apps.microsoft.com/detail/9NX313D0Z04R?hl=ko-KR&gl=KR)를 열고 **설치**를 누르세요. 업데이트도 스토어에서 받으세요.
   - **Apple Silicon Mac(macOS 13 이상)**에서는 터미널에 `curl -fsSL https://leehongseok0223-design.github.io/naranhi/install.sh | sh`를 붙여 넣으면 SHA-256을 확인하고 경고 창 없이 설치됩니다. ZIP으로 설치했다면 처음 열 때 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**를 한 번 누르세요([Mac 설치 안내](https://leehongseok0223-design.github.io/naranhi/#mac)).
2. **구독 연결** — [첫 실행 안내](GUIDE.md#구독-연결하기)에서 ChatGPT 또는 Claude를 고르세요. 설치와 로그인을 마친 뒤 구독이 확인되면 **시작하기**를 누르세요. 먼저 둘러보려면 **나중에 연결**을 선택하세요.
3. **예제 읽기** — 보관함에서 **Reading Time and Recall**을 열고 **나란히**를 누르세요. 로그인 없이 원문과 번역을 비교하고 형광펜과 메모를 써 볼 수 있습니다.
4. **내 PDF 번역** — 연결을 미뤘다면 **설정 → 구독 및 번역 → 연결 안내**에서 구독을 연결하고 설정을 저장하세요. **PDF 열기**로 논문을 선택하세요.

> PDF를 열면 문서 내용이 선택한 AI로 전송되고 구독 사용량이 차감될 수 있습니다. 기밀 자료를 열기 전에는 **설정 → 개인정보 및 업데이트 → 개인정보 보호 모드**를 켜세요.

Mac과 Windows 모두 **논문 보관함**이 먼저 열립니다. **이어 읽기**로 마지막 논문에 돌아가거나, 상단 **⚙ 설정 → 보관함 및 백업 → 시작 화면**에서 마지막 논문을 기본으로 선택하세요.

## 들으며 정리하기

- **[PDF·TXT 낭독](GUIDE.md#논문을-들으며-읽기)** · **처음부터 읽기**를 누르거나 PDF에서 문장을 선택해 **여기서 읽기**를 누르세요. 원문과 저장된 번역을 번갈아 들을 수 있습니다. 낭독 도구 설치 후에는 기기에서 음성을 만듭니다.
- **[논문 정리](GUIDE.md#논문-한-편-정리하기)** · **메모 → 논문 정리**에 연구 목적, 방법, 결과와 내 생각을 적으세요. 쪽수가 붙은 근거 문장과 함께 자동 저장되고 Markdown으로 내보낼 수 있습니다.
- **[오디오북](Unified/AUDIOBOOK.md)** · **번역 저장 → 오디오북 파일**에서 MP3와 자막을 저장하세요. 논문 정리의 **AI 초안 만들기**는 제목과 관련 원문을, 오디오북의 **질문·요약·퀴즈** 옵션은 대상 장의 원고를 선택한 AI에 보냅니다.

## 업데이트와 소스

- **Windows 스캔 논문 읽기** · 영어·한국어 OCR을 내장했습니다. 두 단과 다음 쪽에 걸친 문장을 여백에 맞춰 연결합니다. [스캔 논문과 스킬 사용법](GUIDE.md)
- **Windows와 Mac 2.0.43** · 표의 가로선과 그림을 보존하고, 제목·각주·인용문의 간격을 조정합니다. 텍스트 보기와 내보내기에서 표와 뒤 본문을 나누어 보여 줍니다. [표 읽기와 저장](GUIDE.md#표와-그림을-보면서-본문-읽기) · [구독 연결 안내](GUIDE.md#구독-연결하기) · [현재 쪽과 전체 다시 번역](GUIDE.md#전체-다시-번역) · [논문 정리 스킬 2종과 사용법](GUIDE.md#windows와-mac에서-논문-읽기와-스킬-사용하기) · [가상 논문으로 기능 미리보기](https://leehongseok0223-design.github.io/naranhi/#example)
- **GitHub 릴리스** · [Windows·Mac 2.0.44 변경 내역과 설치 파일](https://github.com/leehongseok0223-design/naranhi/releases/tag/v2.0.44) · [업데이트 방법](GUIDE.md#업데이트)
- **이전 Windows 배포판 공개 소스** · [2.0.10 배포판 소스](https://github.com/leehongseok0223-design/naranhi/tree/v2.0.10/Unified) · [2.0.9 소스](https://github.com/leehongseok0223-design/naranhi/tree/v2.0.9/Unified) · [2.0.8 소스](https://github.com/leehongseok0223-design/naranhi/tree/v2.0.8/Unified) · [2.0.7 배포판 소스](https://github.com/leehongseok0223-design/naranhi/tree/1d61da7a12ee00d6d14f2b7a2c8b5200bfc071c3/Unified) · [GPL-3.0-only](Unified/LICENSE)
- **[Code signing policy](Unified/README.md#code-signing-policy)** · SignPath Foundation에 서명을 신청했습니다. 현재 GitHub에서 직접 받는 Windows 설치 파일(.exe)에는 디지털 서명이 없습니다.
