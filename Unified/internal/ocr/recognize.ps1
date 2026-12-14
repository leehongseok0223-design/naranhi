$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1')
} | Select-Object -First 1
function Wait-WinRT($operation, [Type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    return $task.GetAwaiter().GetResult()
}

if ($env:NARANHI_OCR_LANG -eq 'auto') {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -eq $engine) {
        foreach ($available in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($available)
            if ($null -ne $engine) {break}
        }
    }
} else {
    $lang = [Windows.Globalization.Language]::new($env:NARANHI_OCR_LANG)
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
}
if ($null -eq $engine) {exit 2}
$png = [System.IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($png)
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$writer = [Windows.Storage.Streams.DataWriter]::new($stream)
$writer.WriteBytes($png.ToArray())
$null = Wait-WinRT ($writer.StoreAsync()) ([uint32])
$null = $writer.DetachStream()
$stream.Seek(0)
$decoder = Wait-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$limit = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
if ($decoder.PixelWidth -gt $limit -or $decoder.PixelHeight -gt $limit) {exit 3}
$image = Wait-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Wait-WinRT ($engine.RecognizeAsync($image)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# WinRT reports word boxes at zero rotation. TextAngle is clockwise about
# the image center in screen coordinates. An absent angle keeps the original boxes.
$angle = [Math]::IEEERemainder([double]$result.TextAngle, 360.0)
$rad = $angle * [Math]::PI / 180.0
$cos = [Math]::Cos($rad)
$sin = [Math]::Sin($rad)
$absSin = [Math]::Abs($sin)
$cx = $image.PixelWidth / 2.0
$cy = $image.PixelHeight / 2.0
$lines = @(foreach ($line in $result.Lines) {
    if ($line.Words.Count -eq 0) {continue}
    # WinRT exposes no word confidence. Preserve the legacy score as a
    # compatibility value only. Invalid geometry keeps text but disables masking.
    $entry = @{ text=$line.Text; score=1.0; x=-1.0; y=-1.0; width=0.0; height=0.0 }
    if (-not ([Math]::Abs($angle) -le 5.0)) {$entry; continue}
    $x = [double]$image.PixelWidth
    $y = [double]$image.PixelHeight
    $right = $bottom = $maxHeight = 0.0
    $valid = $true
    foreach ($word in $line.Words) {
        $r = $word.BoundingRect
        $w = [double]$r.Width
        $h = [double]$r.Height
        if ($w -le 0 -or $h -le 0) {$valid = $false; break}
        $maxHeight = [Math]::Max($maxHeight, $h)
        $dx = $r.X + $w / 2.0 - $cx
        $dy = $r.Y + $h / 2.0 - $cy
        $px = $cx + $cos * $dx - $sin * $dy
        $py = $cy + $sin * $dx + $cos * $dy
        # Projecting the half extents gives the bounds of all four corners.
        $rx = ($cos * $w + $absSin * $h) / 2.0
        $ry = ($absSin * $w + $cos * $h) / 2.0
        $x = [Math]::Min($x, $px - $rx)
        $y = [Math]::Min($y, $py - $ry)
        $right = [Math]::Max($right, $px + $rx)
        $bottom = [Math]::Max($bottom, $py + $ry)
    }
    # A long tilted line can cover a neighbouring line even at a small angle.
    if ($valid -and $x -ge 0 -and $y -ge 0 -and $right -le $image.PixelWidth -and
        $bottom -le $image.PixelHeight -and ($right - $x) * $absSin -le $maxHeight) {
        $entry.x = $x / $image.PixelWidth
        $entry.y = $y / $image.PixelHeight
        $entry.width = ($right - $x) / $image.PixelWidth
        $entry.height = ($bottom - $y) / $image.PixelHeight
    }
    $entry
})
[Console]::Write((ConvertTo-Json -InputObject $lines -Compress))
