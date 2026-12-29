param([Parameter(Mandatory)][string]$Tag)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# The release tag also supplies the four-part MSIX version. The Store owns
# the final revision field. Do not turn a draft, prerelease or alias into a package.
if ($Tag -cnotmatch '\Av[1-9][0-9]{0,4}(?:\.(?:0|[1-9][0-9]{0,4})){2}\z') {
    throw 'Expected a release tag such as v2.0.44'
}
$product = $Tag.Substring(1)
$version = "$product.0"
foreach ($component in $product.Split('.')) {
    if ([int]$component -gt 65535) { throw 'Version component exceeds the MSIX limit' }
}

# Pin Name, Publisher and PublisherDisplayName (UTF-8, LF separators) from
# the 2.0.1.0 Store submission. A syntactically valid but different identity
# would create an unrelated package and break updates.
$identity = @($env:STORE_NAME, $env:STORE_PUBLISHER, $env:STORE_DISPLAY)
foreach ($value in $identity) {
    if ([string]::IsNullOrWhiteSpace($value)) { throw 'Missing Store identity variable' }
}
$bytes = [Text.Encoding]::UTF8.GetBytes(($identity -join [char]10))
$pin = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
if ($pin -cne '53D669B90D54084B917205518216AB7031908C355A98473293FF4C041A6986ED') {
    throw 'Store identity differs from the existing Naranhi listing'
}

$repo = 'leehongseok0223-design/naranhi'
$setupName = 'Naranhi-Unified-Windows-x64.exe'
$appName = 'NaranhiUnified.exe'
$notices = 'THIRD-PARTY-NOTICES.txt'
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$work = Join-Path $tempRoot ("naranhi-store-" + [guid]::NewGuid())
$stage = Join-Path $work 'stage'
$verify = Join-Path $work 'verified'
$file = "Naranhi-$version-x64.msix"
$package = Join-Path $work $file
$sevenZip = (Get-Command 7z.exe -CommandType Application -ErrorAction Stop).Source
$sdk = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin'
$tool = Get-ChildItem "$sdk\*\x64\makeappx.exe" -File | Sort-Object FullName -Descending | Select-Object -First 1
if (!$tool) { throw 'Windows SDK required' }

New-Item -ItemType Directory -Path $work | Out-Null
try {
    $metadata = gh api "repos/$repo/releases/tags/$Tag"
    if ($LASTEXITCODE) { throw 'Cannot read release metadata' }
    $release = $metadata | ConvertFrom-Json
    if ($release.tag_name -cne $Tag -or $release.draft -ne $false -or $release.prerelease -ne $false -or !$release.published_at) {
        throw 'A published, non-prerelease version is required'
    }
    gh release download $Tag --repo $repo --dir $work --pattern $setupName --pattern SHA256.txt
    if ($LASTEXITCODE) { throw 'Release download failed' }
    foreach ($name in @($setupName, 'SHA256.txt')) {
        $assets = @($release.assets | Where-Object { $_.name -ceq $name })
        if ($assets.Count -ne 1 -or $assets[0].state -ne 'uploaded') { throw "Missing or ambiguous asset $name" }
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $work $name)).Hash
        if ($assets[0].digest -ne "sha256:$hash") { throw "GitHub digest mismatch for $name" }
        Write-Host "$Tag $name SHA256 $hash"
    }
    $setup = Join-Path $work $setupName
    $pattern = '\A([a-fA-F0-9]{64})[ \t]+\*?' + [regex]::Escape($setupName) + '[ \t]*\z'
    $expected = @(foreach ($line in Get-Content -LiteralPath (Join-Path $work 'SHA256.txt')) {
        if ($line -cmatch $pattern) { $Matches[1] }
    })
    if ($expected.Count -ne 1 -or $expected[0] -ne (Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash) {
        throw 'Missing, duplicate or incorrect installer entry in SHA256.txt'
    }

    # NSIS may store files below an output-directory variable. Flatten only
    # these two names, renaming collisions so duplicate archive entries fail.
    & $sevenZip e -tNSIS -r -aou -y "-o$stage" -- $setup $appName $notices
    if ($LASTEXITCODE) { throw 'NSIS extraction failed' }
    $payload = @(Get-ChildItem -LiteralPath $stage -Force)
    if ($payload.Count -ne 2 -or $payload.Name -cnotcontains $appName -or $payload.Name -cnotcontains $notices) {
        throw 'Unexpected installer payload'
    }
    foreach ($item in $payload) {
        if ($item.PSIsContainer -or $item.LinkType -or !$item.Length) { throw 'Expected regular nonempty files' }
    }
    $exe = Join-Path $stage $appName
    # Wails stores the version under the neutral language (0000) and NSIS
    # uses English (0409). FileVersionInfo can choose a different string
    # table on the runner. Read each file's declared translation directly.
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ReleaseVersion {
    [DllImport("version.dll", CharSet=CharSet.Unicode)]
    static extern int GetFileVersionInfoSize(string file, out int handle);
    [DllImport("version.dll", CharSet=CharSet.Unicode)]
    static extern bool GetFileVersionInfo(string file, int handle, int size, IntPtr buffer);
    [DllImport("version.dll", CharSet=CharSet.Unicode)]
    static extern bool VerQueryValue(IntPtr buffer, string key, out IntPtr result, out uint size);

    static IntPtr Query(IntPtr data, string key, uint min) {
        IntPtr value;
        uint count;
        if (!VerQueryValue(data, key, out value, out count) || count < min)
            throw new InvalidOperationException("Missing version field " + key);
        return value;
    }

    public static string[] Read(string path) {
        int handle;
        int size = GetFileVersionInfoSize(path, out handle);
        if (size <= 0) throw new InvalidOperationException("No version resource in " + path);
        IntPtr data = Marshal.AllocHGlobal(size);
        try {
            if (!GetFileVersionInfo(path, 0, size, data)) throw new InvalidOperationException("Cannot load version");
            IntPtr root = Query(data, @"\", 52);
            if (Marshal.ReadInt32(root) != unchecked((int)0xFEEF04BD))
                throw new InvalidOperationException("Invalid version resource");
            var fixedVersion = new Version((ushort)Marshal.ReadInt16(root,10), (ushort)Marshal.ReadInt16(root,8),
                (ushort)Marshal.ReadInt16(root,14), (ushort)Marshal.ReadInt16(root,12));
            IntPtr lang = Query(data, @"\VarFileInfo\Translation", 4);
            string table = ((ushort)Marshal.ReadInt16(lang)).ToString("X4") + ((ushort)Marshal.ReadInt16(lang,2)).ToString("X4");
            string product = Marshal.PtrToStringUni(Query(data, @"\StringFileInfo\" + table + @"\ProductVersion", 1));
            return new string[]{product, fixedVersion.ToString()};
        } finally {
            Marshal.FreeHGlobal(data);
        }
    }
}
'@
    foreach ($binary in @($setup, $exe)) {
        $versions = [ReleaseVersion]::Read($binary)
        Write-Host "$(Split-Path $binary -Leaf) product=$($versions[0]) file=$($versions[1])"
        if ($versions[0] -cne $product -or $versions[1] -cne $version) {
            throw "Windows resource version does not match $Tag"
        }
    }
    $pe = [IO.BinaryReader]::new([IO.File]::OpenRead($exe))
    try {
        $pe.BaseStream.Position = 0x3c
        $pe.BaseStream.Position = $pe.ReadUInt32()
        if ($pe.ReadUInt32() -ne 0x4550 -or $pe.ReadUInt16() -ne 0x8664) { throw 'Expected a Windows x64 executable' }
    } finally { $pe.Dispose() }

    [xml]$manifest = Get-Content -LiteralPath "$PSScriptRoot\AppxManifest.xml" -Raw -Encoding utf8
    $manifest.Package.Identity.SetAttribute('Name', $env:STORE_NAME)
    $manifest.Package.Identity.SetAttribute('Publisher', $env:STORE_PUBLISHER)
    $manifest.Package.Identity.SetAttribute('Version', $version)
    $manifest.Package.Properties.PublisherDisplayName = $env:STORE_DISPLAY
    $app = $manifest.Package.Applications.Application
    if ($app.Id -cne 'Naranhi' -or $app.Executable -cne $appName -or $manifest.Package.Identity.ProcessorArchitecture -cne 'x64') {
        throw 'Unexpected application identity or executable'
    }
    $manifest.Save("$stage\AppxManifest.xml")
    New-Item -ItemType Directory -Path "$stage\Assets" | Out-Null
    foreach ($size in 44,50,150,310) {
        Copy-Item -LiteralPath "$PSScriptRoot\Assets\Logo$size.png" -Destination "$stage\Assets"
    }

    & $tool.FullName pack /d $stage /p $package /o
    if ($LASTEXITCODE) { throw 'MSIX packing failed' }
    & $tool.FullName unpack /p $package /d $verify /o
    if ($LASTEXITCODE) { throw 'MSIX unpacking failed' }
    foreach ($entry in Get-ChildItem -LiteralPath $stage -File -Recurse) {
        $rel = [IO.Path]::GetRelativePath($stage, $entry.FullName)
        if ((Get-FileHash -LiteralPath $entry.FullName).Hash -ne (Get-FileHash -LiteralPath "$verify\$rel").Hash) {
            throw "Packaged file mismatch for $rel"
        }
    }
    Get-FileHash -Algorithm SHA256 -LiteralPath $package | Format-List
    Move-Item -LiteralPath $package -Destination "$PSScriptRoot\$file" -Force
    if ($env:GITHUB_OUTPUT) {
        $testDir = Join-Path $tempRoot ("verified-store-" + [guid]::NewGuid())
        Move-Item -LiteralPath $verify -Destination $testDir
        "msix=store/$file" >> $env:GITHUB_OUTPUT
        "executable=$testDir\$appName" >> $env:GITHUB_OUTPUT
    }
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force
}
