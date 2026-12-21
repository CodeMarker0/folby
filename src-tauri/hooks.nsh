; Tauri's silent Restart Manager path can terminate a running editor. Stop
; before it reaches that path, including when the user has a portable copy open.
; tauri-plugin-single-instance owns <identifier>-sim for the app's lifetime.
!macro RequireClosedEditor phase
  Push $9
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "${BUNDLEID}-sim") p .r9'
  ${If} $9 != 0
    System::Call 'kernel32::CloseHandle(p r9)'
    nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
    Pop $9
    ${If} $PassiveMode != 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "$9" /SD IDOK
    ${EndIf}
    DetailPrint "$9"
    Pop $9
    !if "${phase}" == "staged"
      Call CleanupUpgradeStage
    !endif
    SetErrorLevel 2
    ; Abort leaves an installation-failed page waiting for a click. A
    ; passive updater has no operator to dismiss it and must not run /R.
    ${If} $PassiveMode = 1
      Quit
    ${EndIf}
    Abort
  ${EndIf}
  Pop $9
!macroend
!macro NSIS_HOOK_PREINSTALL
  !insertmacro RequireClosedEditor initial
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro RequireClosedEditor uninstall
  ; The starter notebook is editable and lives inside AppData. Keep the
  ; explicit /DELETEAPPDATA contract for unattended management only.
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode != 1
  ${AndIf} $PassiveMode != 1
  ${AndIfNot} ${Silent}
    MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONEXCLAMATION "$(un.confirmDeleteData)" /SD IDNO IDYES confirm_delete
    StrCpy $DeleteAppDataCheckboxState 0
    confirm_delete:
  ${EndIf}
!macroend

; Offer "Open with" for Markdown without changing UserChoice or the default verb.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\Folby.Markdown" "" "Markdown"
  WriteRegStr HKCU "Software\Classes\Folby.Markdown\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\Classes\Folby.Markdown\shell\open" "FriendlyAppName" "Folby"
  WriteRegStr HKCU "Software\Classes\Folby.Markdown\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "Folby.Markdown" ""
  WriteRegStr HKCU "Software\Classes\.markdown\OpenWithProgids" "Folby.Markdown" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  ; An upgrade reuses this registration and the same executable path.
  StrCmp $UpdateMode 1 folby_skip
  ReadRegStr $0 HKCU "Software\Classes\Folby.Markdown\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"' 0 folby_skip
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "Folby.Markdown"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "Folby.Markdown"
  DeleteRegKey HKCU "Software\Classes\Folby.Markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  folby_skip:
!macroend
