; Custom NSIS hooks for clean SpaceDive install, upgrade, and uninstall on Windows.
; Ensures background tray / overlay / helper processes are closed before replacing or removing files.

!macro customCheckAppRunning
  nsExec::ExecToLog 'taskkill /F /IM "SpaceDive.exe" /T'
  Sleep 500
!macroend

!macro customUnInit
  nsExec::ExecToLog 'taskkill /F /IM "SpaceDive.exe" /T'
  Sleep 500
!macroend
