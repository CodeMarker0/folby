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
    Push $9
    ${If} $LANGUAGE = 2052
      StrCpy $9 "永久删除应用数据？这会删除示例笔记本里的所有文稿（包括你写的内容）、未保存的草稿、历史版本和设置。$\r$\n$\r$\n选择“否”可保留这些数据并继续卸载。"
    ${ElseIf} $LANGUAGE = 1041
      StrCpy $9 "アプリデータを完全に削除しますか？サンプルノート内の自分で書いた文書を含むすべてのファイル、未保存の下書き、履歴、設定が削除されます。$\r$\n$\r$\n「いいえ」を選ぶとデータを残してアンインストールします。"
    ${Else}
      StrCpy $9 "Permanently delete app data? This includes all files in the starter notebook (even your own writing), unsaved drafts, version history and settings.$\r$\n$\r$\nChoose No to keep this data and continue uninstalling."
    ${EndIf}
    MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONEXCLAMATION "$9" /SD IDNO IDYES confirm_delete
    StrCpy $DeleteAppDataCheckboxState 0
    confirm_delete:
    Pop $9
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
  StrCmp $UpdateMode 1 qiye_skip
  ReadRegStr $0 HKCU "Software\Classes\Folby.Markdown\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"' 0 qiye_skip
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "Folby.Markdown"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "Folby.Markdown"
  DeleteRegKey HKCU "Software\Classes\Folby.Markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  qiye_skip:
!macroend
