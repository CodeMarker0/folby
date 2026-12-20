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
  ReadRegStr $0 HKCU "Software\Classes\Folby.Markdown\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"' 0 qiye_skip
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "Folby.Markdown"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "Folby.Markdown"
  DeleteRegKey HKCU "Software\Classes\Folby.Markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  qiye_skip:
!macroend
