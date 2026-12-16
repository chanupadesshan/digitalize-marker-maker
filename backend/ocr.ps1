# Reads text from PO screenshots with the OCR engine built into Windows (runs offline).
# Usage: powershell -File ocr.ps1 <image> [<image> ...]
# Output: JSON, one entry per image: { file, words: [ {text,x,y,w,h} ], error }
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Paths)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Wait-Async($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $null = $task.Wait(-1)
    $task.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { throw 'Windows OCR is not available. Add an English language pack in Windows Settings.' }
$maxSide = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension

# Small screenshot text is read much more reliably after enlarging, on a white margin.
function New-Enlarged($path, $wanted) {
    $source = [System.Drawing.Image]::FromFile($path)
    try {
        $margin = 40
        $scale = [Math]::Min([double]$wanted, ($maxSide - 2 * $margin) / [Math]::Max($source.Width, $source.Height))
        $w = [int]($source.Width * $scale)
        $h = [int]($source.Height * $scale)
        $bitmap = New-Object System.Drawing.Bitmap ($w + 2 * $margin), ($h + 2 * $margin)
        $g = [System.Drawing.Graphics]::FromImage($bitmap)
        $g.Clear([System.Drawing.Color]::White)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.DrawImage($source, $margin, $margin, $w, $h)
        $g.Dispose()
        $temp = Join-Path ([IO.Path]::GetTempPath()) ([IO.Path]::GetRandomFileName() + '.png')
        $bitmap.Save($temp, [System.Drawing.Imaging.ImageFormat]::Png)
        $bitmap.Dispose()
        @{ path = $temp; scale = $scale; margin = $margin }
    }
    finally { $source.Dispose() }
}

function Read-Words($path, $wanted) {
    $image = New-Enlarged $path $wanted
    try {
        $file = Wait-Async ([Windows.Storage.StorageFile]::GetFileFromPathAsync($image.path)) ([Windows.Storage.StorageFile])
        $stream = Wait-Async ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        try {
            $decoder = Wait-Async ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $bmp = Wait-Async ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $ocr = Wait-Async ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
        }
        finally { $stream.Dispose() }
        foreach ($line in $ocr.Lines) {
            foreach ($word in $line.Words) {
                $r = $word.BoundingRect
                # Back to the original screenshot's pixels, so passes can be compared.
                @{
                    text = $word.Text
                    x = ($r.X - $image.margin) / $image.scale
                    y = ($r.Y - $image.margin) / $image.scale
                    w = $r.Width / $image.scale
                    h = $r.Height / $image.scale
                }
            }
        }
    }
    finally { Remove-Item -LiteralPath $image.path -Force -ErrorAction SilentlyContinue }
}

function Test-Overlap($a, $b) {
    $a.x -lt $b.x + $b.w -and $b.x -lt $a.x + $a.w -and $a.y -lt $b.y + $b.h -and $b.y -lt $a.y + $a.h
}

# The engine skips some words at one size and finds them at another,
# so read each image several times and keep every word found in a new place.
$results = foreach ($path in $Paths) {
    try {
        $full = (Resolve-Path -LiteralPath $path).Path
        $words = New-Object System.Collections.ArrayList
        foreach ($wanted in 3.0, 2.0, 1.5, 2.5, 4.0, 1.0) {
            foreach ($candidate in @(Read-Words $full $wanted)) {
                $seen = $false
                foreach ($known in $words) { if (Test-Overlap $candidate $known) { $seen = $true; break } }
                if (-not $seen) { $null = $words.Add($candidate) }
            }
        }
        @{ file = $path; words = $words.ToArray(); error = $null }
    }
    catch { @{ file = $path; words = @(); error = $_.Exception.Message } }
}

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
ConvertTo-Json -InputObject @($results) -Depth 5 -Compress
