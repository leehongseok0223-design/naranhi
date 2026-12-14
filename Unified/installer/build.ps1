# Run after wails build on Windows x64. The compiler is the portable
# electron-builder distribution, verified against app-builder-lib's SHA-512.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$binary = (Resolve-Path "$root\build\bin\NaranhiUnified.exe").Path
$version = (Get-Content "$root\wails.json" -Raw -Encoding UTF8 | ConvertFrom-Json).info.productVersion
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid product version' }
$output = "$root\build\bin\Naranhi-Unified-Windows-x64.exe"
$dir = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("naranhi-nsis-" + [guid]::NewGuid()))
$archive = Join-Path $dir.FullName 'nsis.7z'
Invoke-WebRequest -Uri 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z' -OutFile $archive -UseBasicParsing
$expected = 'VKMiizYdmNdJOWpRGz4trl4lD++BvYP2irAXpMilheUP0pc93iKlWAoP843Vlraj8YG19CVn0j+dCo/hURz9+Q=='
if ((Get-FileHash $archive -Algorithm SHA512).Hash -ne [BitConverter]::ToString([Convert]::FromBase64String($expected)).Replace('-', '')) { throw 'Unexpected NSIS digest' }
tar.exe -xf $archive -C $dir.FullName
if ($LASTEXITCODE) { throw 'NSIS unpack failed' }
& "$($dir.FullName)\makensis.exe" /V2 /INPUTCHARSET UTF8 "/DBINARY=$binary" "/DOUTPUT=$output" "/DVERSION=$version" "$PSScriptRoot\windows.nsi"
if ($LASTEXITCODE) { throw 'Setup build failed' }
Get-FileHash -LiteralPath $output
