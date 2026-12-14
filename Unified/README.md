# 나란히 Windows 통합판 2.0.7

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

공개된 2.0.7 설치 파일의 SHA-256은 02c41d133d149c2867f51f7260b4236b3925bd8a1070dbdbaa8fc82f535a193c입니다. 빌드 시 커밋 정보와 시각 등이 달라질 수 있습니다.
