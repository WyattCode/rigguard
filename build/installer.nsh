; The app was called iGuard up to 1.20.0. An update puts the new program where the old one was; what
; still carries the old name is moved here, because the update may be installed while the app is
; closed and the next start with Windows must already find the new program.
!ifndef OLD_PRODUCT_NAME
  !define OLD_PRODUCT_NAME "iGuard"
!endif
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define RUN_APPROVED_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

!ifndef BUILD_UNINSTALLER
  Var dropDesktopLink
  Var oldFolder

  ; A folder called iGuard becomes iSweep, unless something else is in the way. Otherwise the wizard
  ; would put the program into iGuard\iSweep.
  !macro useNewFolder
    ${GetFileName} "$INSTDIR" $0
    ${GetParent} "$INSTDIR" $1
    ${DirState} "$1\${PRODUCT_FILENAME}" $2
    ${If} $0 == "${OLD_PRODUCT_NAME}"
    ${AndIf} $2 != 1
    ${AndIf} ${FileExists} "$INSTDIR\${OLD_PRODUCT_NAME}.exe"
      StrCpy $oldFolder "$INSTDIR"
      StrCpy $INSTDIR "$1\${PRODUCT_FILENAME}"
    ${EndIf}
  !macroend

  ; The wizard's first page sets the folder again when it is left, so it is changed again after that.
  !macro customWelcomePage
    Function useNewFolderAfterMode
      !insertmacro useNewFolder
    FunctionEnd
    !define MUI_PAGE_CUSTOMFUNCTION_LEAVE useNewFolderAfterMode
  !macroend

  ; That first page is skipped when installing for all users (the elevated run) or with /currentuser,
  ; so it is done once more when copying is about to start. This takes the place of electron-builder's
  ; instFilesPre on that page and calls it afterwards; a page of its own would rename the Install button.
  !macro customPageAfterChangeDir
    Function useNewFolderBeforeInstall
      !insertmacro useNewFolder
      Call instFilesPre
    FunctionEnd
    !undef MUI_PAGE_CUSTOMFUNCTION_PRE
    !define MUI_PAGE_CUSTOMFUNCTION_PRE useNewFolderBeforeInstall
  !macroend

  !macro customInit
    StrCpy $oldFolder ""
    !insertmacro useNewFolder

    ; The new name makes the installer create the desktop shortcut again; someone who had deleted it
    ; does not get it back.
    StrCpy $dropDesktopLink "0"
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 != ""
    ${AndIf} ${FileExists} "$0\${OLD_PRODUCT_NAME}.exe"
    ${AndIfNot} ${FileExists} "$DESKTOP\${OLD_PRODUCT_NAME}.lnk"
      StrCpy $dropDesktopLink "1"
    ${EndIf}
  !macroend

  !macro customInstall
    ; The old uninstaller empties its folder but leaves it behind; without /r nothing else is touched.
    ${If} $oldFolder != ""
      RMDir "$oldFolder"
    ${EndIf}

    ${If} $dropDesktopLink == "1"
      Delete "$newDesktopLink"
    ${EndIf}

    ReadRegStr $0 HKCU "${RUN_KEY}" "${OLD_PRODUCT_NAME}"
    ${If} $0 != ""
      WriteRegStr HKCU "${RUN_KEY}" "${PRODUCT_NAME}" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --tray'
      ; Whether Task Manager has it switched on or off goes along (HKCU, binary value).
      System::Alloc 64
      Pop $1
      System::Call 'advapi32::RegGetValueW(p 0x80000001, w "${RUN_APPROVED_KEY}", w "${OLD_PRODUCT_NAME}", i 8, p 0, p r1, *i 64 r2) i .r3'
      ${If} $3 == 0
        System::Call 'advapi32::RegSetKeyValueW(p 0x80000001, w "${RUN_APPROVED_KEY}", w "${PRODUCT_NAME}", i 3, p r1, i r2)'
      ${EndIf}
      System::Free $1
      DeleteRegValue HKCU "${RUN_KEY}" "${OLD_PRODUCT_NAME}"
      DeleteRegValue HKCU "${RUN_APPROVED_KEY}" "${OLD_PRODUCT_NAME}"
    ${EndIf}
  !macroend
!endif

; Before uninstalling, iSweep offers to switch back on everything it switched off.
; An upgrade runs the old uninstaller silently, so it never asks.
!macro customUnInit
  ${IfNot} ${Silent}
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ClearErrors
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --restore-all' $0
      ${If} ${Errors}
      ${OrIf} $0 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "iSweep 正在运行，或卸载前恢复程序无法启动。卸载已取消。请先完全退出 iSweep（包括托盘），然后重试。"
        Abort
      ${EndIf}
      ; What that run kept in the temp folder.
      RMDir /r "$TEMP\isweep-restore"
    ${EndIf}
  ${EndIf}
!macroend

; The "start with Windows" entry would otherwise point at a program that is gone.
!macro customUnInstall
  ${IfNot} ${Silent}
    DeleteRegValue HKCU "${RUN_KEY}" "${PRODUCT_NAME}"
    DeleteRegValue HKCU "${RUN_APPROVED_KEY}" "${PRODUCT_NAME}"
  ${EndIf}
!macroend
