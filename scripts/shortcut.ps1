# Puts a Rant Matrix icon on the desktop. Run it again if you move this folder.
param([string]$App = (Split-Path $PSScriptRoot), [string]$To = [Environment]::GetFolderPath('Desktop'))
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $To 'Rant Matrix.lnk'))
$link.TargetPath = "$App\Start Rant Matrix.cmd"
$link.WorkingDirectory = $App
$link.IconLocation = "$App\scripts\rant-matrix.ico"
$link.Description = 'Rant about a decision, get a matrix'
$link.Save()
Write-Host "Added: $($link.FullName)"
