; Houston's additions to electron-builder's NSIS installer (ADR-006, audit 2026-12-09 HOU-RELEASE-004).
; The Core runs from the install folder on Houston.exe's own Node, under a logon task. So:
;   install    registers the task and starts the Core;
;   update     stops the Core first, and refuses while an agent session runs; then, before the new
;              Core starts, backs up its database and the window's files (-RestoreBackup puts them back);
;   uninstall  removes the task and, if you say so, Houston's data.
; Register-HoustonCore.ps1 does each step; this file only calls it.

!define HOUSTON_PS '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File'
!define HOUSTON_OLD_SCRIPT "$LOCALAPPDATA\Programs\${APP_FILENAME}\resources\app\scripts\Register-HoustonCore.ps1"

!macro customInit
  ; An earlier install's Core still runs from files this one replaces: stop it, unless a session runs.
  IfFileExists "${HOUSTON_OLD_SCRIPT}" 0 houston_init_done
    nsExec::ExecToStack '${HOUSTON_PS} "${HOUSTON_OLD_SCRIPT}" -StopForUpdate'
    Pop $0
    Pop $1
    StrCmp $0 "2" 0 houston_init_done
      MessageBox MB_OK|MB_ICONEXCLAMATION "Houston wasn't updated.$\r$\n$\r$\n$1" /SD IDOK
      SetErrorLevel 2
      Quit
  houston_init_done:
!macroend

!macro customInstall
  ; The old Core is stopped and the new one hasn't run, so the database is as the old version left it.
  ; No backup doesn't stop the install: the Core still copies its database before it changes the schema.
  nsExec::ExecToLog '${HOUSTON_PS} "$INSTDIR\resources\app\scripts\Register-HoustonCore.ps1" -BackupForUpdate'
  Pop $0
  ; A failure here leaves the app installed; Health and Connections say the Core isn't running.
  nsExec::ExecToLog '${HOUSTON_PS} "$INSTDIR\resources\app\scripts\Register-HoustonCore.ps1" -StartNow'
  Pop $0
!macroend

!macro customUnInit
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog '${HOUSTON_PS} "$INSTDIR\resources\app\scripts\Register-HoustonCore.ps1" -Unregister'
    Pop $0
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete Houston's data?$\r$\n$\r$\nIts agents, grants, audit log, transcripts, vault, settings and bookmarks. This can't be undone.$\r$\n$\r$\nNo keeps them, for a later install." /SD IDNO IDNO houston_keep_data
      RMDir /r "$APPDATA\ai-command-center"
      RMDir /r "$LOCALAPPDATA\houston-core"
      RMDir /r "$LOCALAPPDATA\houston-agents"
      RMDir /r "$LOCALAPPDATA\houston-skills"
      RMDir /r "$LOCALAPPDATA\houston-profiles"
      ReadEnvStr $1 PROGRAMDATA
      RMDir /r "$1\houston-core"
    houston_keep_data:
  ${endIf}
!macroend
