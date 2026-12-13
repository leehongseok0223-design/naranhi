Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

!define DEST "$LOCALAPPDATA\Programs\Naranhi"
!define LINK "$SMPROGRAMS\나란히.lnk"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\Naranhi.Reader.x64"
Name "나란히"
OutFile "Naranhi-Setup-x64.exe"
InstallDir "${DEST}"
VIProductVersion "${FILE_VERSION}"
VIAddVersionKey /LANG=1042 "ProductName" "나란히"
VIAddVersionKey /LANG=1042 "FileDescription" "나란히 Windows x64 설치"
VIAddVersionKey /LANG=1042 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1042 "LegalCopyright" "나란히"

!define MUI_ICON "favicon.ico"
!define MUI_UNICON "favicon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "나란히 설치"
!define MUI_WELCOMEPAGE_TEXT "현재 사용자의 시작 메뉴에 나란히를 추가합니다.$\r$\n$\r$\n설치 위치$\r$\n$INSTDIR$\r$\n$\r$\n기존 보관함과 메모는 유지됩니다. 설치가 끝나면 바로 실행하거나 시작 메뉴에서 열 수 있습니다."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "나란히 설치 완료"
!define MUI_FINISHPAGE_TEXT "시작 메뉴에서 나란히를 찾아 실행하세요. PDF를 열거나 설정에서 저장 위치와 번역 서비스를 선택할 수 있습니다."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Naranhi.exe"
!define MUI_FINISHPAGE_RUN_TEXT "나란히 실행"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "나란히 프로그램과 시작 메뉴 바로가기를 제거합니다. 보관함과 PDF, 메모, 번역, 설정은 유지됩니다."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "Korean"

!macro Init
  SetShellVarContext current
  SetRegView 64
  IfSilent 0 +3
    SetErrorLevel 1
    Quit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${IsNativeAMD64}
    MessageBox MB_OK|MB_ICONSTOP "Windows 10 또는 11 x64 PC에서 실행해 주세요."
    Abort
  ${EndIf}
  ; The installer and uninstaller must operate on this fixed user directory.
  StrCpy $INSTDIR "${DEST}"
!macroend

Function .onInit
  !insertmacro Init
FunctionEnd
Function un.onInit
  !insertmacro Init
  ReadRegStr $0 HKCU "${REG}" "InstallLocation"
  StrCmp $0 "$INSTDIR" +3
    MessageBox MB_OK|MB_ICONSTOP "이 사용자의 나란히 설치 기록을 확인할 수 없습니다."
    Abort
FunctionEnd

; Record file identity, length and last-write time. Never recurse into a user
; folder. If an installed file is replaced, leave it in place on uninstall.
Var Item
Var Stamp
!macro StampFunction prefix
Function ${prefix}FileStamp
  StrCpy $Stamp ""
  System::Call 'kernel32::GetFileAttributesW(w "$Item") i.r0'
  IntOp $0 $0 & 0x410
  IntCmp $0 0 0 done done
  System::Call 'kernel32::CreateFileW(w "$Item", i 0, i 7, p 0, i 3, i 0x00200000, p 0) p.r0'
  StrCmp $0 -1 done
  ; BY_HANDLE_FILE_INFORMATION contains 13 DWORDs.
  System::Alloc 52
  Pop $1
  StrCmp $1 0 0 +3
    System::Call 'kernel32::CloseHandle(p r0)'
    Goto done
  System::Call 'kernel32::GetFileInformationByHandle(p r0, p r1) i.r2'
  System::Call 'kernel32::CloseHandle(p r0)'
  StrCmp $2 0 free
  System::Call '*$1(i,i,i,i,i,i.r2,i.r3,i.r4,i.r5,i.r6,i,i.r7,i.r8)'
  StrCpy $Stamp "$4:$7:$8:$5:$6:$2:$3"
free:
  System::Free $1
done:
FunctionEnd
!macroend
!insertmacro StampFunction ""
!insertmacro StampFunction "un."

!macro CheckInUse
checkUse:
  IfFileExists "$INSTDIR\Naranhi.exe" 0 ready
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\Naranhi.exe", i 0x40000000, i 0, p 0, i 3, i 0x00200000, p 0) p.r0'
  StrCmp $0 -1 0 release
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "나란히를 닫고 잠시 기다린 뒤 다시 시도하세요. 프로그램 파일이 사용 중이거나 쓰기 권한이 없습니다." IDRETRY checkUse
  Abort
release:
  System::Call 'kernel32::CloseHandle(p r0)'
ready:
!macroend

Var AppFile
Var PDFLicense
Var SkillsLicense
Var UninstallerFile
Var ShortcutFile

; Copy only to a new name. Track actual installed files independently of the
; registry, so even a failed registry write can be rolled back safely.
!macro Place source path identity
  StrCpy $Item "${path}"
  System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\${source}", w "$Item", i 1) i.r0'
  StrCmp $0 0 rollback
  Call FileStamp
  StrCmp $Stamp "" rollback
  StrCpy ${identity} "$Stamp"
!macroend

!macro RemoveOwned path identity prefix
  ${If} ${identity} != ""
    StrCpy $Item "${path}"
    Call ${prefix}FileStamp
    ${If} $Stamp == ${identity}
      ClearErrors
      Delete "$Item"
      !if "${prefix}" == "un."
        IfErrors failed
      !endif
    ${EndIf}
  ${EndIf}
!macroend

!macro Cleanup prefix
  SetOutPath "$TEMP"
  !insertmacro RemoveOwned "$INSTDIR\Naranhi.exe" $AppFile "${prefix}"
  !insertmacro RemoveOwned "$INSTDIR\PDFjs-LICENSE.txt" $PDFLicense "${prefix}"
  !insertmacro RemoveOwned "$INSTDIR\ResearchSkills-LICENSE.txt" $SkillsLicense "${prefix}"
  !insertmacro RemoveOwned "${LINK}" $ShortcutFile "${prefix}"
  !insertmacro RemoveOwned "$INSTDIR\Uninstall.exe" $UninstallerFile "${prefix}"
  RMDir "$INSTDIR"
!macroend

; An empty folder, changed shortcut or user-added document can block a later
; install. Report only the paths still present and never remove them recursively.
!macro ExplainRemaining
  StrCpy $0 ""
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.r1'
  ${If} $1 != -1
    StrCpy $0 "$INSTDIR$\r$\n"
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "${LINK}") i.r1'
  ${If} $1 != -1
    StrCpy $0 "$0${LINK}$\r$\n"
  ${EndIf}
  ${If} $0 != ""
    MessageBox MB_OK|MB_ICONINFORMATION "다음 위치에 폴더 또는 바로가기가 남아 있습니다.$\r$\n$\r$\n$0$\r$\n다시 설치하려면 내용을 확인한 후 위 폴더나 바로가기를 다른 위치로 옮기거나 이름을 바꿔 주세요."
  ${EndIf}
  ClearErrors
!macroend

Section "나란히"
  !insertmacro CheckInUse
  IfFileExists "${LINK}" conflict

  ; Finish all archive extraction before creating any install directory,
  ; shortcut or Apps registration. NSIS cleans its private folder on exit.
  ClearErrors
  InitPluginsDir
  IfErrors extractError
  SetOutPath "$PLUGINSDIR"
  IfErrors extractError
  AllowSkipFiles off
  File "Naranhi.exe"
  File "PDFjs-LICENSE.txt"
  File "ResearchSkills-LICENSE.txt"
  WriteUninstaller "$PLUGINSDIR\Uninstall.exe"
  IfErrors extractError

  CreateDirectory "$LOCALAPPDATA\Programs"
  IfErrors conflict
  System::Call 'kernel32::CreateDirectoryW(w "$INSTDIR", p 0) i.r0'
  StrCmp $0 0 conflict
  SetOutPath "$INSTDIR"
  IfErrors rollback
  !insertmacro Place "Naranhi.exe" "$INSTDIR\Naranhi.exe" $AppFile
  !insertmacro Place "PDFjs-LICENSE.txt" "$INSTDIR\PDFjs-LICENSE.txt" $PDFLicense
  !insertmacro Place "ResearchSkills-LICENSE.txt" "$INSTDIR\ResearchSkills-LICENSE.txt" $SkillsLicense
  !insertmacro Place "Uninstall.exe" "$INSTDIR\Uninstall.exe" $UninstallerFile
  CreateShortcut "$PLUGINSDIR\Naranhi.lnk" "$INSTDIR\Naranhi.exe"
  IfErrors rollback
  !insertmacro Place "Naranhi.lnk" "${LINK}" $ShortcutFile

  ; Only a newly reserved registration is ours to update or roll back.
  System::Call 'advapi32::RegCreateKeyExW(p 0x80000001, w "${REG}", i 0, p 0, i 0, i 0x2011f, p 0, *p .r0, *i .r1) i.r2'
  StrCmp $2 0 0 rollback
  System::Call 'advapi32::RegCloseKey(p r0)'
  StrCmp $1 1 0 rollback
  ClearErrors
  WriteRegStr HKCU "${REG}" "AppFile" $AppFile
  WriteRegStr HKCU "${REG}" "LicenseFile" $PDFLicense
  WriteRegStr HKCU "${REG}" "SkillsLicenseFile" $SkillsLicense
  WriteRegStr HKCU "${REG}" "UninstallFile" $UninstallerFile
  WriteRegStr HKCU "${REG}" "ShortcutFile" $ShortcutFile
  WriteRegStr HKCU "${REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\Naranhi.exe"
  WriteRegStr HKCU "${REG}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${REG}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${REG}" "NoModify" 1
  WriteRegDWORD HKCU "${REG}" "NoRepair" 1
  WriteRegStr HKCU "${REG}" "DisplayName" "나란히"
  IfErrors rollbackKey
  Goto complete
rollbackKey:
  DeleteRegKey HKCU "${REG}"
rollback:
  !insertmacro Cleanup ""
  MessageBox MB_OK|MB_ICONSTOP "나란히를 설치할 수 없습니다. 디스크 공간과 설치 위치의 쓰기 권한을 확인하세요."
  !insertmacro ExplainRemaining
  Abort
conflict:
  MessageBox MB_OK|MB_ICONEXCLAMATION "설치 위치 또는 시작 메뉴를 사용할 수 없습니다. 기존 설치가 있으면 Windows 설정의 앱 목록에서 나란히를 제거한 뒤 다시 설치하세요. 보관함은 유지됩니다."
  ReadRegStr $0 HKCU "${REG}" "InstallLocation"
  StrCmp $0 "$INSTDIR" existing
  !insertmacro ExplainRemaining
existing:
  Abort
extractError:
  MessageBox MB_OK|MB_ICONSTOP "설치 파일을 준비할 수 없습니다. 설치 파일과 임시 폴더의 여유 공간을 확인하세요."
  Abort
complete:
SectionEnd

Section "Uninstall"
  !insertmacro CheckInUse
  ReadRegStr $AppFile HKCU "${REG}" "AppFile"
  ReadRegStr $PDFLicense HKCU "${REG}" "LicenseFile"
  ReadRegStr $SkillsLicense HKCU "${REG}" "SkillsLicenseFile"
  ReadRegStr $UninstallerFile HKCU "${REG}" "UninstallFile"
  ReadRegStr $ShortcutFile HKCU "${REG}" "ShortcutFile"
  !insertmacro Cleanup "un."
  ClearErrors
  DeleteRegKey HKCU "${REG}"
  IfErrors failed
  !insertmacro ExplainRemaining
  Goto removed
failed:
  MessageBox MB_OK|MB_ICONEXCLAMATION "제거를 마치지 못했습니다. 나란히를 닫고 다시 시도하세요."
  Abort
removed:
SectionEnd
