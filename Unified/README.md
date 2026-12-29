# 나란히 Windows 통합판 공개 소스

이 폴더는 Windows 2.0.10 공개 소스에 본문 낭독과 논문 정리를 추가한 개발용 빌드입니다. Mac과 Windows의 공통 배포판은 [정식 릴리스](https://github.com/leehongseok0223-design/naranhi/releases/latest)에서 받을 수 있습니다.

[PDF·TXT를 보면서 영어 원문과 한국어 번역 듣기 및 오디오북 저장](AUDIOBOOK.md)

이 디렉터리의 Windows 통합판 자체 소스와 루트의 Resources/Example.pdf, Tests/GenerateExample.swift, Tests/GenerateIcon.swift는 GPL-3.0-only로 제공합니다. © 2026 Naranhi contributors. 법률이 허용하는 범위에서 무보증입니다. [GPL 전문](LICENSE) · [제3자 고지](THIRD-PARTY-NOTICES.txt)

외부 라이브러리와 데이터는 원래 이용 조건을 따릅니다. 기존 windows 디렉터리, Mac 배포판과 홈페이지 자료에는 이 선언을 적용하지 않습니다.

Windows x64에서 Go 1.27.x, Node.js 22, WebView2 런타임과 Wails CLI v2.17.2를 준비하고 저장소 루트에서 실행하세요.

~~~powershell
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2
Set-Location Unified/frontend
npm ci
npm run build
Set-Location ..
go test -mod=readonly ./...
wails build -s -m -skipbindings -trimpath -platform windows/amd64
./installer/build.ps1
~~~

[Windows 2.0.7 소스](https://github.com/leehongseok0223-design/naranhi/tree/1d61da7a12ee00d6d14f2b7a2c8b5200bfc071c3/Unified) · [Windows 빌드](../.github/workflows/unified.yml)

## Code signing policy

SignPath Foundation에 무료 서명을 신청했습니다. 현재 배포 중인 Windows 설치 파일은 서명되지 않았습니다. 재단의 승인과 서명 검증이 끝난 버전만 서명된 릴리스로 표시합니다.

- Project scope: Windows Unified edition only. Application pending. No signed release yet.
- Proposed service upon approval: Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org/).
- Committer, reviewer and signing approver: [leehongseok0223-design](https://github.com/leehongseok0223-design). External changes require review. Signing requires manual approval.
- [Privacy policy](https://leehongseok0223-design.github.io/naranhi/privacy.html)

기본 빌드는 서명을 요청하지 않습니다. 승인 후 [서명용 워크플로 예시](installer/signpath.yml.template)의 고정된 SignPath 작업을 검토하고 저장소 허용 정책에 맞춰 별도로 활성화해야 합니다. 활성화한 다음 GitHub Actions에서 main의 수동 빌드에 sign을 선택합니다. SignPath에 app과 setup 구성을 각각 만들고 제품명과 버전을 제한합니다. GitHub 비밀값 SIGNPATH_API_TOKEN과 변수 SIGNPATH_ORGANIZATION_ID, SIGNPATH_PROJECT, SIGNPATH_POLICY, SIGNPATH_CERT_SHA256(인증서 SHA-256, 구분자 제외)이 필요합니다. 앱을 서명한 뒤 설치 파일을 만들고 다시 서명합니다. 타임스탬프나 서명 검증에 실패하면 중단합니다.
