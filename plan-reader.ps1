$Source = $env:PLAN_SOURCE
$Preview = $env:PLAN_PREVIEW
$Page = [int]$env:PLAN_PAGE
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1 }
$generic = $methods | Where-Object { $_.IsGenericMethod -and $_.GetGenericArguments().Length -eq 1 } | Select-Object -First 1
function Wait-Operation($operation, [type]$result) {
  $task = $generic.MakeGenericMethod($result).Invoke($null,@($operation))
  $task.GetAwaiter().GetResult()
}
$stream = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream([IO.File]::OpenRead($Source))
$count = 1
if ($Source.EndsWith('.pdf')) {
  $pdfType = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
  $doc = Wait-Operation ($pdfType::LoadFromStreamAsync($stream)) $pdfType
  $count = $doc.PageCount
  if ($Page -gt $count) { throw "Page out of range" }
  $sheet = $doc.GetPage($Page - 1)
  $options = [Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime]::new()
  $factor = 2400 / [Math]::Max($sheet.Size.Width,$sheet.Size.Height)
  $options.DestinationWidth = [int]($sheet.Size.Width * $factor)
  $options.DestinationHeight = [int]($sheet.Size.Height * $factor)
  $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]::new()
  $action = $methods | Where-Object { !$_.IsGenericMethod } | Select-Object -First 1
  $task = $action.Invoke($null,@($sheet.RenderToStreamAsync($stream,$options)))
  $null = $task.GetAwaiter().GetResult()
  $stream.Seek(0)
  $out = [IO.File]::Create($Preview)
  try { [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream).CopyTo($out) } finally { $out.Dispose() }
  $stream.Seek(0)
}
# Enlarge small raster labels for Windows OCR without altering the upload.
if (!$Source.EndsWith('.pdf')) {
  Add-Type -AssemblyName System.Drawing
  $image = [Drawing.Image]::FromFile($Source)
  if ($image.Width * [double]$image.Height -gt 40000000) { throw 'Image too large' }
  $ratio = 3900 / [Math]::Max($image.Width,$image.Height)
  if ($ratio -gt 1.1 -or $ratio -lt 0.8) {
    $scaled = [Drawing.Bitmap]::new([Math]::Max(1,[int]($image.Width*$ratio)),[Math]::Max(1,[int]($image.Height*$ratio)))
    $graphics = [Drawing.Graphics]::FromImage($scaled)
    $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.Clear([Drawing.Color]::White)
    $graphics.DrawImage($image,0,0,$scaled.Width,$scaled.Height)
    $graphics.Dispose()
    $memory = [IO.MemoryStream]::new()
    $scaled.Save($memory,[Drawing.Imaging.ImageFormat]::Png)
    $memory.Position = 0
    $stream = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
    $scaled.Dispose()
  }
  $image.Dispose()
}
$decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$decoder = Wait-Operation ($decoderType::CreateAsync($stream)) $decoderType
if ($decoder.PixelWidth * [double]$decoder.PixelHeight -gt 40000000) { throw 'Image too large' }
$bitmap = Wait-Operation ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) ([Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime])
$engine = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]::TryCreateFromUserProfileLanguages()
$lines = @()
if ($engine -and [Math]::Max($bitmap.PixelWidth,$bitmap.PixelHeight) -le [Windows.Media.Ocr.OcrEngine]::MaxImageDimension) {
  $result = Wait-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime])
  foreach ($line in $result.Lines) {
    $first = $null
    foreach ($word in $line.Words) {
      $box = $word.BoundingRect
      if (!$first) { $first = $box }
      $last = $box
    }
    if ($first) {
      $lines += @{text=$line.Text; x=(($first.X+$last.X+$last.Width)/2/$bitmap.PixelWidth); y=(($first.Y+$first.Height/2)/$bitmap.PixelHeight)}
    }
  }
}
@{lines=$lines; pages=$count} | ConvertTo-Json -Compress -Depth 4
