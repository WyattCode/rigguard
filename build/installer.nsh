; Before uninstalling, iGuard offers to switch back on everything it switched off.
; An upgrade runs the old uninstaller silently, so it never asks.
!macro customUnInit
  ${IfNot} ${Silent}
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --restore-all'
      ; What that run kept in the temp folder.
      RMDir /r "$TEMP\iguard-restore"
    ${EndIf}
  ${EndIf}
!macroend

; The "start with Windows" entry would otherwise point at a program that is gone.
!macro customUnInstall
  ${IfNot} ${Silent}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCT_NAME}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCT_NAME}"
  ${EndIf}
!macroend
