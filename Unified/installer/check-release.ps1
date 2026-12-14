param([Parameter(Mandatory)][string]$Path, [switch]$Signed)
$ErrorActionPreference = 'Stop'
$expected = (Get-Content "$PSScriptRoot/../wails.json" -Raw -Encoding utf8 | ConvertFrom-Json).info
$file = Get-Item -LiteralPath $Path
$info = $file.VersionInfo
if ($info.ProductName -cne $expected.productName -or
    $info.ProductVersion -ne $expected.productVersion -or
    $info.FileVersionRaw -ne [version]($expected.productVersion + '.0')) {
    throw "Wrong product or version in $Path ($($info.ProductName) $($info.ProductVersion) $($info.FileVersionRaw))"
}
if ($Signed) {
    $sig = Get-AuthenticodeSignature -LiteralPath $file.FullName
    if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or
        $env:EXPECTED_SIGNER -notmatch '^[a-fA-F0-9]{64}$' -or
        $sig.SignerCertificate.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256) -ne $env:EXPECTED_SIGNER) {
        throw "Missing timestamp, invalid signature or unexpected signing certificate in $Path"
    }
}
