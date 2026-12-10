' Runs the daily bank check with no window and passes its exit code to Task Scheduler.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
WScript.Quit sh.Run("""" & WScript.Arguments(0) & """ """ & root & "\server\daily.js""", 0, True)
