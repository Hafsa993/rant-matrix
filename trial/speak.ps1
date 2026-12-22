Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + ' ' + $_.VoiceInfo.Culture }
foreach ($f in Get-ChildItem trial/audio/*.txt) { $s.Rate = 1; $s.SetOutputToWaveFile(($f.FullName -replace 'txt$','wav')); $s.Speak([IO.File]::ReadAllText($f.FullName)) }
$s.Dispose()
