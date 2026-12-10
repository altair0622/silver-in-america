# Registers one daily task (9:00) for the current user. No admin, no stored password.
# Turn off: Disable-ScheduledTask -TaskName silver-bills-daily
$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe).Source
$vbs = Join-Path $PSScriptRoot 'run-hidden.vbs'
$action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\wscript.exe" -Argument "//B //Nologo `"$vbs`" `"$node`""
$trigger = New-ScheduledTaskTrigger -Daily -At '9:00AM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'silver-bills-daily' -Action $action -Trigger $trigger -Settings $settings -Principal $who -Description 'silver-in-america: daily bank check and phone alert' -Force | Out-Null
Get-ScheduledTaskInfo -TaskName 'silver-bills-daily' | Select-Object NextRunTime
