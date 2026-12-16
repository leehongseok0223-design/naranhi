<h1 align="center"><a href="https://leehongseok0223-design.github.io/naranhi/"><img src="media/readme/hero.svg" width="820" alt="나란히 Windows 2.0.39 · Mac 2.0.39 · 원문과 번역을 나란히. 이미 구독 중인 ChatGPT나 Claude로 논문을 번역하고, 원문 옆에서 번역을 읽으며 그림과 문장을 메모와 함께 모으세요."></a></h1>

<p align="center">
  <a href="https://github.com/leehongseok0223-design/naranhi/releases/latest/download/Naranhi-Unified-Windows-x64.exe"><img src="media/readme/btn-windows.svg" width="280" alt="Windows 설치 EXE 다운로드"></a>&nbsp;
  <a href="https://github.com/leehongseok0223-design/naranhi/releases/latest/download/Naranhi-Unified-Mac.zip"><img src="media/readme/btn-mac.svg" width="280" alt="Mac용 다운로드"></a>
</p>

**나란히**는 PDF 원문과 번역을 한 화면에서 읽고, 문장과 그림을 메모와 함께 보관하는 논문 리더입니다.

[30초 소개 영상](https://leehongseok0223-design.github.io/naranhi/#video) · [설치와 사용 안내](GUIDE.md) · [개인정보 처리 안내](https://leehongseok0223-design.github.io/naranhi/privacy.html)

## 처음 사용하기

1. **설치** — Windows 10·11 x64에서는 EXE를 실행하고, Apple Silicon Mac(macOS 13 이상)에서는 터미널에 `curl -fsSL https://leehongseok0223-design.github.io/naranhi/install.sh | sh`를 붙여 넣으면 SHA-256을 확인하고 경고 창 없이 설치됩니다. ZIP으로 설치했다면 처음 열 때 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**를 한 번 누르세요([Mac 설치 안내](https://leehongseok0223-design.github.io/naranhi/#mac)).
2. **예제 읽기** — 보관함의 **Reading Time and Recall**을 여세요. 세 쪽짜리 예제에서 **나란히**를 누르세요. 로그인 없이 원문과 번역을 비교하고 형광펜과 메모를 써 볼 수 있습니다.
3. **내 PDF 번역** — **설정 → 구독 및 번역**에서 ChatGPT 또는 Claude를 연결하고 **PDF 열기**를 누르세요.

> PDF를 열면 문서 내용이 선택한 AI로 전송되고 구독 사용량이 차감될 수 있습니다. 기밀 자료를 열기 전에는 **설정 → 개인정보 및 업데이트 → 개인정보 보호 모드**를 켜세요.

Mac과 Windows 모두 **논문 보관함**이 먼저 열립니다. **이어 읽기**로 마지막 논문에 돌아가거나, 상단 **⚙ 설정 → 보관함 및 백업 → 시작 화면**에서 마지막 논문을 기본으로 선택하세요.

## 업데이트와 소스

- **Windows 스캔 논문 읽기** · 영어·한국어 OCR을 내장했습니다. 두 단과 다음 쪽에 걸친 문장을 여백에 맞춰 연결합니다. [스캔 논문과 스킬 사용법](GUIDE.md)
- **Windows와 Mac 2.0.39** · 번역 창의 새로고침에서 [현재 쪽과 전체 다시 번역](GUIDE.md#전체-다시-번역)을 선택할 수 있습니다. 전체 작업이 끝나기 전에 중단하거나 실패하면 기존 번역이 유지됩니다. 설정 상단의 **업데이트 확인**에서 최신판을 설치할 수 있습니다. AI 연결 시 로그인과 구독 이용 권한을 따로 확인합니다. [업데이트 안내](GUIDE.md#업데이트) · [논문 정리 스킬 2종과 사용법](GUIDE.md#windows와-mac에서-논문-읽기와-스킬-사용하기) · [가상 논문으로 기능 미리보기](https://leehongseok0223-design.github.io/naranhi/#example)
- **현재 배포판** · [Windows 2.0.39](https://github.com/leehongseok0223-design/naranhi/releases/tag/v2.0.39) · [Mac 2.0.39](https://github.com/leehongseok0223-design/naranhi/releases/tag/v2.0.39) · [업데이트 방법](GUIDE.md#업데이트)
- **이전 Windows 배포판 공개 소스** · [2.0.10 배포판 소스](https://github.com/leehongseok0223-design/naranhi/tree/v2.0.10/Unified) · [2.0.9 소스](https://github.com/leehongseok0223-design/naranhi/tree/v2.0.9/Unified) · [2.0.8 소스](https://github.com/leehongseok0223-design/naranhi/tree/v2.0.8/Unified) · [2.0.7 배포판 소스](https://github.com/leehongseok0223-design/naranhi/tree/1d61da7a12ee00d6d14f2b7a2c8b5200bfc071c3/Unified) · [GPL-3.0-only](Unified/LICENSE)
- **[Code signing policy](Unified/README.md#code-signing-policy)** · SignPath Foundation에 서명을 신청했습니다. 현재 Windows 설치 파일에는 디지털 서명이 없습니다.
