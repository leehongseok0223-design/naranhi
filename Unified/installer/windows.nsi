Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Var UpdatePID
Var Stage
!define PRODUCT "나란히 통합판"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NaranhiUnified"
Name "${PRODUCT}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "FileDescription" "${PRODUCT} 설치"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Naranhi contributors"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\NaranhiUnified"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "나란히 ${VERSION}"
!define MUI_ABORTWARNING
!define MUI_ICON "naranhi.ico"
!define MUI_UNICON "naranhi.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_WELCOMEPAGE_TEXT "다음 단계에서 나란히를 설치할 폴더를 선택하세요.$\r$\n$\r$\n업데이트하는 경우 작업을 저장하고 나란히를 닫아 주세요. 설치 위치를 바꿔도 기존 보관함과 번역 기록의 위치는 바뀌지 않습니다."
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ValidateFolder
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Korean"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "64비트 Windows에서 설치해 주세요."
    Abort
  ${EndIf}
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${GetParameters} $1
  ClearErrors
  ${GetOptions} $1 "/UPDATEPID=" $UpdatePID
  ${If} ${Errors}
    StrCpy $UpdatePID ""
    ClearErrors
  ${Else}
    ${If} $0 == ""
    ${OrIf} $UpdatePID == ""
      Abort
    ${EndIf}
    IfFileExists "$0\NaranhiUnified.exe" +2
    Abort
  ${EndIf}
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd

Function ValidateFolder
  IfFileExists "$INSTDIR\NaranhiUnified.exe" done
  IfFileExists "$INSTDIR\Uninstall.exe" conflict
  IfFileExists "$INSTDIR\THIRD-PARTY-NOTICES.txt" conflict
  IfFileExists "$INSTDIR\Naranhi-LICENSE.txt" conflict done
  conflict:
    MessageBox MB_ICONEXCLAMATION "다른 프로그램의 파일이 있습니다. 나란히 전용 폴더를 선택해 주세요."
    Abort
  done:
FunctionEnd

; A manual reinstall may start while the reader is open. Ask before closing
; it and verify the process image, since a window title alone isn't unique.
Function WaitForReader
  StrCpy $0 "$INSTDIR\NaranhiUnified.exe"
  IfFileExists "$0" 0 ready
  FindWindow $1 "" "나란히 통합판"
  StrCmp $1 0 probe
  System::Call 'user32::GetWindowThreadProcessId(p r1, *i .r2)'
  System::Call 'kernel32::OpenProcess(i 0x101000, i 0, i r2) p.r3'
  StrCmp $3 0 probe
  System::Call 'kernel32::QueryFullProcessImageNameW(p r3, i 0, w .r4, *i ${NSIS_MAX_STRLEN}) i.r5'
  StrCmp $5 0 releaseHandle
  StrCmp $4 $0 0 releaseHandle
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "나란히가 실행 중입니다. 번역이 끝났는지 확인해 주세요.$\r$\n확인을 누르면 작업을 저장하고 나란히를 닫은 뒤 설치합니다." /SD IDCANCEL IDOK closeReader
    System::Call 'kernel32::CloseHandle(p r3)'
    Abort
  closeReader:
    System::Call 'user32::PostMessageW(p r1, i 0x0010, p 0, p 0) i.r5'
    System::Call 'kernel32::WaitForSingleObject(p r3, i 30000) i.r5'
  releaseHandle:
    System::Call 'kernel32::CloseHandle(p r3)'
  probe:
    ; OPEN_EXISTING without truncation. Never offer to skip the executable.
    System::Call 'kernel32::CreateFileW(w r0, i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r1'
    IntCmp $1 -1 locked
    System::Call 'kernel32::CloseHandle(p r1)'
    Goto ready
  locked:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "나란히를 완전히 닫고 다시 시도해 주세요. 이미 닫았다면 폴더의 쓰기 권한을 확인해 주세요." /SD IDCANCEL IDRETRY probe
    Abort
  ready:
FunctionEnd

Section "Install"
  SetShellVarContext current
  Call ValidateFolder
  SetOutPath "$INSTDIR"
  ${If} $UpdatePID != ""
    ; Wait for the normal save-and-close sequence. Never kill a reader.
    StrCpy $1 $UpdatePID
    System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r1) p.r2'
    ${If} $2 != 0
      System::Call 'kernel32::WaitForSingleObject(p r2, i 60000) i.r3'
      System::Call 'kernel32::CloseHandle(p r2)'
      ${If} $3 != 0
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Call WaitForReader
  ${If} $UpdatePID != ""
    ClearErrors
    GetTempFileName $Stage "$INSTDIR"
    IfErrors updateFailed
    Delete "$Stage"
    CreateDirectory "$Stage"
    IfErrors updateFailed
    SetOutPath "$Stage"
    IfErrors updateFailed
  ${EndIf}
  File "/oname=NaranhiUnified.exe" "${BINARY}"
  File "..\THIRD-PARTY-NOTICES.txt"
  File "/oname=Naranhi-LICENSE.txt" "..\LICENSE"
  ${If} $UpdatePID != ""
    SetOutPath "$INSTDIR"
    ClearErrors
    Rename "$INSTDIR\NaranhiUnified.exe" "$Stage\previous.exe"
    IfErrors updateFailed
    ClearErrors
    Rename "$Stage\NaranhiUnified.exe" "$INSTDIR\NaranhiUnified.exe"
    IfErrors rollback
    ClearErrors
    Exec '"$INSTDIR\NaranhiUnified.exe"'
    IfErrors restartFailed
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
    CopyFiles /SILENT "$Stage\THIRD-PARTY-NOTICES.txt" "$INSTDIR"
    CopyFiles /SILENT "$Stage\Naranhi-LICENSE.txt" "$INSTDIR"
    Delete "$Stage\previous.exe"
    Delete "$Stage\THIRD-PARTY-NOTICES.txt"
    Delete "$Stage\Naranhi-LICENSE.txt"
    RMDir "$Stage"
    Goto doneUpdate
    restartFailed:
      Delete "$INSTDIR\NaranhiUnified.exe"
    rollback:
      Rename "$Stage\previous.exe" "$INSTDIR\NaranhiUnified.exe"
    updateFailed:
      MessageBox MB_ICONSTOP "업데이트를 완료하지 못했습니다. 설치 폴더와 여유 공간을 확인해 주세요."
      Abort
  ${EndIf}
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  CreateShortcut "$SMPROGRAMS\나란히 통합판.lnk" "$INSTDIR\NaranhiUnified.exe"
  CreateShortcut "$DESKTOP\나란히 통합판.lnk" "$INSTDIR\NaranhiUnified.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "나란히 통합판"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\NaranhiUnified.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  doneUpdate:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} $0 != $INSTDIR
    MessageBox MB_ICONSTOP "현재 설치된 나란히는 Windows 설정의 설치된 앱에서 제거해 주세요."
    Abort
  ${EndIf}
  Delete "$INSTDIR\NaranhiUnified.exe"
  IfFileExists "$INSTDIR\NaranhiUnified.exe" 0 +3
    MessageBox MB_ICONSTOP "나란히를 닫은 뒤 다시 제거해 주세요."
    Abort
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.txt"
  Delete "$INSTDIR\Naranhi-LICENSE.txt"
  Delete "$SMPROGRAMS\나란히 통합판.lnk"
  Delete "$DESKTOP\나란히 통합판.lnk"
  DeleteRegKey HKCU "${KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
