$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$audio = [System.IO.MemoryStream]::new()
$engine = $null
try {
    [Console]::OpenStandardInput().CopyTo($audio)
    $audio.Position = 0
    $english = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
        Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
    if (!$english) { throw 'No English speech recognizer available' }
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($english)
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,
        [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
        [System.Speech.AudioFormat.AudioChannel]::Mono)
    $engine.SetInputToAudioStream($audio, $format)
    $result = $engine.Recognize([TimeSpan]::FromSeconds(10))
    if ($result -and $result.Confidence -ge 0.4) {
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        [Console]::Write($result.Text)
    }
} finally {
    if ($engine) { $engine.Dispose() }
    $audio.Dispose()
}
