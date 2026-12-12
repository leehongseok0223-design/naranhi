$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$mode = 'ValidationOnly'
[xml]$manifest = Get-Content AppxManifest.xml -Raw -Encoding utf8
if ($env:STORE_NAME -or $env:STORE_PUBLISHER -or $env:STORE_DISPLAY) {
    if (!$env:STORE_NAME -or !$env:STORE_PUBLISHER -or !$env:STORE_DISPLAY) {throw 'Missing Store identity'}
    $manifest.Package.Identity.SetAttribute('Name',$env:STORE_NAME)
    $manifest.Package.Identity.SetAttribute('Publisher',$env:STORE_PUBLISHER)
    $manifest.Package.Properties.PublisherDisplayName = $env:STORE_DISPLAY
    $mode = 'Submission'
}
$stage = New-Item -ItemType Directory -Path stage
$manifest.Save("$stage\AppxManifest.xml")
Copy-Item Assets $stage -Recurse
Copy-Item ..\windows\Naranhi.exe, ..\windows\web\PDFjs-LICENSE.txt $stage
$tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (!$tool) { throw 'Windows SDK required' }
$file = "Naranhi-$mode-x64.msix"
& $tool.FullName pack /d stage /p $file /o
if ($LASTEXITCODE) { throw 'pack failed' }
& $tool.FullName unpack /p $file /d verify /o
if ($LASTEXITCODE) { throw 'unpack failed' }
foreach ($entry in Get-ChildItem stage -File -Recurse) {
    $rel = [IO.Path]::GetRelativePath($stage.FullName,$entry.FullName)
    if ((Get-FileHash $entry.FullName).Hash -ne (Get-FileHash "verify\$rel").Hash) {throw "Mismatch $rel"}
}
Get-FileHash $file | Format-List
