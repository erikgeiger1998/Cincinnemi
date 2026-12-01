; The Windows installer for Cincinnemi. Built by build.mjs with:
;   makensis /DVERSION=0.5.0 /DSTAGE=<folder with the files> /DOUT=<installer file> installer.nsi
;
; It installs for the current person only, so it needs no administrator rights, and it keeps
; the library (accounts, watch history) in %LOCALAPPDATA%\Cincinnemi, apart from the program,
; so that updating or reinstalling never touches it.

Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel user
ManifestDPIAware true

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef STAGE
  !error "Give the folder with the files as /DSTAGE=..."
!endif
!ifndef OUT
  !define OUT "Cincinnemi-Setup-${VERSION}.exe"
!endif

!define NAME "Cincinnemi"
!define PUBLISHER "Erik Geiger"
!define SITE "https://erikgeiger1998.github.io/Cincinnemi/"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Cincinnemi"
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"

Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Cincinnemi"
InstallDirRegKey HKCU "Software\Cincinnemi" "InstallDir"
BrandingText "${NAME} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${NAME} media server installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Free software under the GNU General Public License, version 3"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!insertmacro GetSize

!define MUI_ICON "assets/icon.ico"
!define MUI_UNICON "assets/icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "assets/welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "assets/welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "assets/header.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Welcome to ${NAME}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${NAME}, a media server for your own movies and shows, on this computer.$\r$\n$\r$\nIt needs no administrator rights. Your library, accounts and watch history are kept apart from the program, so updating never touches them.$\r$\n$\r$\nClick Next to continue."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${STAGE}/LICENSE"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start ${NAME} now"
!define MUI_FINISHPAGE_RUN_FUNCTION StartNow
!define MUI_FINISHPAGE_LINK "How to use ${NAME}"
!define MUI_FINISHPAGE_LINK_LOCATION "${SITE}guide.html"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"

; ---- Stopping a running copy, so that its files can be replaced ----

!macro StopRunning
  ; Only programs from the install folder are stopped, never other programs of the same name.
  nsExec::Exec `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-Process Cincinnemi,node,ffmpeg,ffprobe -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.StartsWith('$INSTDIR', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force"`
  Pop $0
  Sleep 800
!macroend

Function StartNow
  Exec '"$INSTDIR\Cincinnemi.exe" --first-run'
FunctionEnd

; ---- Install ----

Section "Cincinnemi" SecProgram
  SectionIn RO
  !insertmacro StopRunning
  SetOutPath "$INSTDIR"
  File "${STAGE}/Cincinnemi.exe"
  File "${STAGE}/LICENSE"
  File "${STAGE}/THIRD-PARTY.txt"
  File "assets/icon.ico"
  SetOutPath "$INSTDIR\runtime"
  File /r "${STAGE}/runtime\*.*"
  SetOutPath "$INSTDIR\ffmpeg"
  File /r "${STAGE}/ffmpeg\*.*"
  ; The program's own files are replaced as a whole on every update.
  RMDir /r "$INSTDIR\app"
  SetOutPath "$INSTDIR\app"
  File /r "${STAGE}/app\*.*"

  WriteRegStr HKCU "Software\Cincinnemi" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\${NAME}"
  CreateShortcut "$SMPROGRAMS\${NAME}\${NAME}.lnk" "$INSTDIR\Cincinnemi.exe" "" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\${NAME}\Uninstall ${NAME}.lnk" "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "URLInfoAbout" "${SITE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "HelpLink" "${SITE}support.html"
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" $0
SectionEnd

Section "Start with Windows" SecStartup
  WriteRegStr HKCU "${RUN_KEY}" "Cincinnemi" '"$INSTDIR\Cincinnemi.exe" --background'
SectionEnd

Section "Desktop shortcut" SecDesktop
  CreateShortcut "$DESKTOP\${NAME}.lnk" "$INSTDIR\Cincinnemi.exe" "" "$INSTDIR\icon.ico"
SectionEnd

LangString DescProgram ${LANG_ENGLISH} "The ${NAME} server and its tray program."
LangString DescStartup ${LANG_ENGLISH} "Keeps ${NAME} running whenever you sign in to Windows, so that your apps can always reach it."
LangString DescDesktop ${LANG_ENGLISH} "Puts a ${NAME} shortcut on the desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecProgram} $(DescProgram)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartup} $(DescStartup)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} $(DescDesktop)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ---- Uninstall ----

Section "Uninstall"
  !insertmacro StopRunning
  Delete "$SMPROGRAMS\${NAME}\${NAME}.lnk"
  Delete "$SMPROGRAMS\${NAME}\Uninstall ${NAME}.lnk"
  RMDir "$SMPROGRAMS\${NAME}"
  Delete "$DESKTOP\${NAME}.lnk"
  DeleteRegValue HKCU "${RUN_KEY}" "Cincinnemi"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\Cincinnemi"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\ffmpeg"
  Delete "$INSTDIR\Cincinnemi.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\THIRD-PARTY.txt"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  ; The library is only deleted when asked for, and never in a silent uninstall.
  IfFileExists "$LOCALAPPDATA\Cincinnemi\*.*" 0 done
  IfSilent done
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your Cincinnemi library data: accounts, watch history, settings and pictures?$\r$\n$\r$\nYour movie and show files are never touched.$\r$\n$\r$\nChoose No to keep it for a later installation." IDNO done
  RMDir /r "$LOCALAPPDATA\Cincinnemi"
  done:
SectionEnd
