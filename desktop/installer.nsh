!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\Folio.PDF" "" "PDF document"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Folio.PDF\DefaultIcon" "" '$\"$INSTDIR\Folio.exe$\",0'
  WriteRegStr SHELL_CONTEXT "Software\Classes\Folio.PDF\shell\open\command" "" '$\"$INSTDIR\Folio.exe$\" $\"%1$\"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Folio.PDF" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Folio.PDF"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Folio.PDF"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
