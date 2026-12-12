Unicode true
!include "LogicLib.nsh"
!define ProductExe "Total Telemetry.exe"
Name "Total Telemetry"
OutFile "Total-Telemetry-1.5.106-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Total Telemetry"
InstallDirRegKey HKCU "Software\Total Telemetry" "InstallDir"
RequestExecutionLevel user
Icon "total-telemetry-icon.ico"
UninstallIcon "total-telemetry-icon.ico"
SetCompressor /SOLID lzma
CRCCheck force
VIProductVersion "1.5.106.0"
VIAddVersionKey "ProductName" "Total Telemetry"
VIAddVersionKey "FileDescription" "Total Telemetry Setup"
VIAddVersionKey "FileVersion" "1.5.106"
VIAddVersionKey "LegalCopyright" ""
Var UpdateMode
Var InstallTarget
Var UpgradeDir
Var UpgradeInProgress
Var UpgradeTransaction

Function WriteUpdateLog
  Exch $0
  Push $1
  Push $2
  ClearErrors
  ReadEnvStr $1 "TT_UPDATE_LOG"
  StrCmp $1 "" done
  FileOpen $2 $1 a
  IfErrors done
  FileSeek $2 0 END
  FileWrite $2 "$0$\r$\n"
  FileClose $2
done:
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

!macro AcquireInstallerMutex busy
  ; The handle stays open until setup or uninstall exits.
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "totaltelemetry-Installer") p.r0 ?e'
  Pop $1
  StrCmp $0 0 ${busy}
  StrCmp $1 183 ${busy}
!macroend

Function .onInit
  !insertmacro AcquireInstallerMutex busy
  StrCpy $UpdateMode 0
  ClearErrors
  ReadEnvStr $0 "TT_UPDATE_PID"
  StrCmp $0 "" normal
  ReadEnvStr $1 "TT_UPDATE_READY"
  ReadEnvStr $5 "TT_UPDATE_INSTALL_DIR"
  StrCmp $1 "" handoffFailed
  StrCmp $5 "" handoffFailed
  IfFileExists "$5\Total Telemetry.exe" 0 handoffFailed
  System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i r0) p.r2'
  StrCmp $2 0 handoffFailed
  ClearErrors
  FileOpen $3 $1 w
  IfErrors closeFailed
  FileWrite $3 "ready"
  FileClose $3
  System::Call 'kernel32::WaitForSingleObject(p r2, i 60000) i.r4'
  System::Call 'kernel32::CloseHandle(p r2)'
  StrCmp $4 0 0 handoffFailed
  StrCpy $INSTDIR $5
  StrCpy $UpdateMode 1
  Push "Application closed. Installing update."
  Call WriteUpdateLog
normal:
  ClearErrors
  Return
closeFailed:
  System::Call 'kernel32::CloseHandle(p r2)'
handoffFailed:
  Push "The installer could not complete the handoff."
  Call WriteUpdateLog
  SetErrorLevel 1
  Quit
busy:
  Push "Setup or uninstall is already running."
  Call WriteUpdateLog
  MessageBox MB_OK|MB_ICONEXCLAMATION "Setup or uninstall is already running." /SD IDOK
  SetErrorLevel 1
  Quit
FunctionEnd

Function un.onInit
  !insertmacro AcquireInstallerMutex busy
  Return
busy:
  MessageBox MB_OK|MB_ICONEXCLAMATION "Setup or uninstall is already running." /SD IDOK
  SetErrorLevel 1
  Quit
FunctionEnd

Function .onInstSuccess
  StrCmp $UpdateMode 1 0 done
  ClearErrors
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\Total Telemetry.exe"'
  IfErrors restartFailed
  Push "Installation completed and application restarted."
  Call WriteUpdateLog
  Return
restartFailed:
  Push "Installation completed, but the application could not be restarted."
  Call WriteUpdateLog
  MessageBox MB_OK|MB_ICONEXCLAMATION "The update was installed. Open Total Telemetry from the Start menu."
done:
FunctionEnd

Function .onInstFailed
  StrCmp $UpgradeInProgress 1 0 restart
  StrCpy $INSTDIR $InstallTarget
  Call RestorePreviousInstall
  IfErrors restoreFailed
  Call RemoveUpgradeStaging
restart:
  StrCmp $UpdateMode 1 0 done
  Push "Installation failed. The previous version remains at the install path."
  Call WriteUpdateLog
  IfFileExists "$INSTDIR\${ProductExe}" 0 showError
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\${ProductExe}"'
showError:
  MessageBox MB_OK|MB_ICONEXCLAMATION "Total Telemetry could not finish installing the update. See the last-update.log file for details." /SD IDOK
done:
  Return
restoreFailed:
  Push "Installation failed. The previous version is preserved in $UpgradeDir\previous."
  Call WriteUpdateLog
  MessageBox MB_OK|MB_ICONEXCLAMATION "Setup could not restore the previous installation. It is preserved in $UpgradeDir\previous. Close apps using the installation folder and rerun Setup." /SD IDOK
FunctionEnd

Function RestorePreviousInstall
  ; The installer itself must be outside both directories before a rename.
  SetOutPath "$TEMP"
  ClearErrors
  IfFileExists "$UpgradeDir\previous\*.*" 0 done
  IfFileExists "$InstallTarget\*.*" active
  Rename "$UpgradeDir\previous" "$InstallTarget"
  Return
active:
  ; With both directories present, only a completed activation can retire the backup.
  IfFileExists "$UpgradeDir\incoming\*.*" ambiguous
  IfFileExists "$InstallTarget\${ProductExe}" 0 ambiguous
  Call CheckActivationReceipt
  Return
ambiguous:
  SetErrors
done:
FunctionEnd

!macro UpgradeCleanupFunctions prefix
Function ${prefix}CheckActivationReceipt
  ClearErrors
  FileOpen $0 "$UpgradeDir\.tt-upgrade" r
  IfErrors invalid
  FileRead $0 $1
  FileClose $0
  IfErrors invalid
  FileOpen $0 "$InstallTarget\.tt-activation" r
  IfErrors invalid
  FileRead $0 $2
  FileClose $0
  IfErrors invalid
  StrCmp $1 "" invalid
  StrCmp $1 $2 valid
invalid:
  SetErrors
valid:
FunctionEnd

Function ${prefix}RemoveUpgradeStaging
  SetOutPath "$TEMP"
  ClearErrors
  RMDir /r "$UpgradeDir\incoming"
  RMDir /r "$UpgradeDir\previous"
  IfErrors done
  Delete "$UpgradeDir\.tt-upgrade"
  RMDir "$UpgradeDir"
done:
FunctionEnd
!macroend

!insertmacro UpgradeCleanupFunctions ""
!insertmacro UpgradeCleanupFunctions "un."

Function CheckInstallTarget
  ClearErrors
  IfFileExists "$InstallTarget\*.*" 0 done
  System::Call 'kernel32::GetFileAttributesW(w "$InstallTarget") i.r0'
  IntOp $0 $0 & 0x410
  IntCmp $0 0x10 0 notOurInstall notOurInstall
  IfFileExists "$InstallTarget\${ProductExe}" done
  ; An empty destination is valid for a new setup. Leave unrelated folders intact.
  FindFirst $0 $1 "$InstallTarget\*.*"
  IfErrors notOurInstall
inspect:
  StrCmp $1 "." next
  StrCmp $1 ".." next
  FindClose $0
  Goto notOurInstall
next:
  FindNext $0 $1
  IfErrors empty
  Goto inspect
empty:
  FindClose $0
  ClearErrors
done:
  Return
notOurInstall:
  MessageBox MB_OK|MB_ICONEXCLAMATION "Choose an empty folder or the existing Total Telemetry installation folder." /SD IDOK
  SetErrorLevel 1
  Abort
FunctionEnd

Function CopyLocalFiles
  ; Copy only paths that the payload does not replace. $0 is the source, $1 the staged folder.
  Push $2
  Push $3
  Push $4
  ClearErrors
  FindFirst $2 $3 "$0\*.*"
  IfErrors failed
entry:
  StrCmp $3 "." next
  StrCmp $3 ".." next
  System::Call 'kernel32::GetFileAttributesW(w "$0\$3") i.r4'
  ; Refuse directory junctions and other reparse points before moving the live tree.
  IntOp $4 $4 & 0x410
  IntCmp $4 0 file
  IntCmp $4 0x10 directory closeFailed closeFailed
directory:
  CreateDirectory "$1\$3"
  IfErrors closeFailed
  Push $0
  Push $1
  StrCpy $0 "$0\$3"
  StrCpy $1 "$1\$3"
  Call CopyLocalFiles
  Pop $1
  Pop $0
  IfErrors closeFailed
  Goto next
file:
  IfFileExists "$1\$3\*.*" closeFailed
  IfFileExists "$1\$3" next
  System::Call 'kernel32::CopyFileW(w "$0\$3", w "$1\$3", i 1) i.r4'
  StrCmp $4 0 closeFailed
next:
  FindNext $2 $3
  IfErrors copied
  Goto entry
copied:
  FindClose $2
  ClearErrors
  Goto finished
closeFailed:
  FindClose $2
failed:
  SetErrors
finished:
  Pop $4
  Pop $3
  Pop $2
FunctionEnd

Function CheckInstallerFile
  Exch $0
  Push $1
  IfFileExists "$0" 0 available
  ; Try to open the existing file without changing it or sharing the handle.
  System::Call 'kernel32::CreateFileW(w r0, i 0xC0000000, i 0, p 0, i 3, i 0x80, p 0) p.r1'
  ${If} $1 P= -1
    SetErrors
    Goto done
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r1)'
available:
  ClearErrors
done:
  Pop $1
  Pop $0
FunctionEnd

Function CheckUpgradeFiles
retry:
  Push "$INSTDIR\Total Telemetry.exe"
  Call CheckInstallerFile
  IfErrors blocked
  Push "$INSTDIR\chrome_100_percent.pak"
  Call CheckInstallerFile
  IfErrors blocked
  Push "$INSTDIR\chrome_200_percent.pak"
  Call CheckInstallerFile
  IfErrors blocked
  Return
blocked:
  Push "The installer cannot access an existing application file."
  Call WriteUpdateLog
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Setup cannot access an existing application file. Exit Total Telemetry from the Windows notification area, then click Retry. If the file is still unavailable, cancel and check that you can write to the installation folder." /SD IDCANCEL IDRETRY retry
  SetErrorLevel 1
  Abort
FunctionEnd

Page components
Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section "!Total Telemetry"
  SectionIn RO
  StrCpy $InstallTarget $INSTDIR
  StrCpy $UpgradeDir "$InstallTarget.tt-upgrade"
  System::Call 'kernel32::GetFileAttributesW(w "$UpgradeDir") i.r0'
  StrCmp $0 -1 preflight
  IntOp $0 $0 & 0x410
  IntCmp $0 0x10 0 recoveryBlocked recoveryBlocked
  IfFileExists "$UpgradeDir\.tt-upgrade" recover
  ; Handle interruption before the marker was written without removing unknown contents.
  ClearErrors
  RMDir "$UpgradeDir"
  IfErrors recoveryBlocked
  Goto preflight
recover:
  Call RestorePreviousInstall
  IfErrors recoveryBlocked
  Call RemoveUpgradeStaging
  IfErrors recoveryBlocked
preflight:
  Call CheckInstallTarget
  Call CheckUpgradeFiles
  ClearErrors
  CreateDirectory "$UpgradeDir"
  IfErrors stagingFailed
  FileOpen $0 "$UpgradeDir\.tt-upgrade" w
  IfErrors markerFailed
  StrCpy $UpgradeInProgress 1
  System::Call 'kernel32::GetCurrentProcessId() i.r1'
  System::Call 'kernel32::GetTickCount64() l.r2'
  StrCpy $UpgradeTransaction "$1-$2"
  FileWrite $0 "$UpgradeTransaction$\r$\n"
  FileClose $0
  IfErrors stagingFailed

  ; Keep archive paths relative to $INSTDIR for baseline extraction in packaging.
  StrCpy $INSTDIR "$UpgradeDir\incoming"
  AllowSkipFiles off
  SetOverwrite try
  SetOutPath "$INSTDIR"
  IfErrors stagingFailed
  File /r /x "LMU Lap Workbench.exe" "win\*"
  IfErrors stagingFailed
  SetOverwrite on
  SetOutPath "$INSTDIR"
  IfErrors stagingFailed
  File "/oname=${ProductExe}" "win\LMU Lap Workbench.exe"
  File "total-telemetry-icon.ico"
  IfErrors stagingFailed
  SetOutPath "$INSTDIR\resources\track-maps"
  IfErrors stagingFailed
  File /r "track-maps\*"
  IfErrors stagingFailed
  SetOutPath "$INSTDIR"
  IfErrors stagingFailed
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors stagingFailed
  IfFileExists "$INSTDIR\${ProductExe}" 0 stagingFailed
  IfFileExists "$INSTDIR\resources.pak" 0 stagingFailed
  IfFileExists "$INSTDIR\resources\app\package.json" 0 stagingFailed
  IfFileExists "$INSTDIR\resources\app\runtime\python.exe" 0 stagingFailed
  FileOpen $0 "$INSTDIR\.tt-activation" w
  IfErrors stagingFailed
  FileWrite $0 "$UpgradeTransaction$\r$\n"
  FileClose $0
  IfErrors stagingFailed

  ; Both renames stay on the install volume. Nothing is extracted into the live install.
  StrCpy $INSTDIR $InstallTarget
  SetOutPath "$TEMP"
  IfFileExists "$InstallTarget\*.*" 0 activate
  System::Call 'kernel32::GetFileAttributesW(w "$InstallTarget") i.r0'
  IntOp $0 $0 & 0x410
  IntCmp $0 0x10 0 stagingFailed stagingFailed
  StrCpy $0 $InstallTarget
  StrCpy $1 "$UpgradeDir\incoming"
  Call CopyLocalFiles
  IfErrors stagingFailed
  Rename "$InstallTarget" "$UpgradeDir\previous"
  IfErrors stagingFailed
activate:
  Rename "$UpgradeDir\incoming" "$InstallTarget"
  IfErrors stagingFailed
  StrCpy $UpgradeInProgress 0
  Call RemoveUpgradeStaging
  IfErrors backupRetained
  Goto register
backupRetained:
  Push "The update was installed. Its backup could not be removed and is preserved in $UpgradeDir."
  Call WriteUpdateLog
register:
  SetOutPath "$INSTDIR"
  CreateShortcut "$SMPROGRAMS\Total Telemetry.lnk" "$INSTDIR\Total Telemetry.exe" "" "$INSTDIR\total-telemetry-icon.ico"
  WriteRegStr HKCU "Software\Total Telemetry" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "DisplayName" "Total Telemetry"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "DisplayVersion" "1.5.106"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "NoRepair" 1
  Goto complete
markerFailed:
  RMDir "$UpgradeDir"
stagingFailed:
  Push "Could not stage or activate the installer payload. The existing installation will be restored if it was moved."
  Call WriteUpdateLog
  SetErrorLevel 1
  Abort
recoveryBlocked:
  Push "Setup could not recover the preceding installation from $UpgradeDir."
  Call WriteUpdateLog
  MessageBox MB_OK|MB_ICONEXCLAMATION "Setup could not recover the preceding installation from $UpgradeDir. Close apps using the installation and rerun Setup." /SD IDOK
  SetErrorLevel 1
  Abort
complete:
SectionEnd
Section /o "Create a desktop shortcut"
  SetOutPath "$INSTDIR"
  CreateShortcut "$DESKTOP\Total Telemetry.lnk" "$INSTDIR\Total Telemetry.exe" "" "$INSTDIR\total-telemetry-icon.ico"
SectionEnd
Section "Uninstall"
  StrCpy $InstallTarget $INSTDIR
  StrCpy $UpgradeDir "$InstallTarget.tt-upgrade"
  IfFileExists "$UpgradeDir\.tt-upgrade" 0 removeApp
  System::Call 'kernel32::GetFileAttributesW(w "$UpgradeDir") i.r0'
  IntOp $0 $0 & 0x410
  IntCmp $0 0x10 0 pendingUpgrade pendingUpgrade
  IfFileExists "$UpgradeDir\previous\*.*" 0 discardStaging
  Call un.CheckActivationReceipt
  IfErrors pendingUpgrade
discardStaging:
  Call un.RemoveUpgradeStaging
  IfErrors pendingUpgrade
removeApp:
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Total Telemetry"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Total Telemetry"
  Delete "$DESKTOP\Total Telemetry.lnk"
  Delete "$SMPROGRAMS\Total Telemetry.lnk"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  Delete "$INSTDIR\Total Telemetry.exe"
  Delete "$INSTDIR\total-telemetry-icon.ico"
  Delete "$INSTDIR\*.dll"
  Delete "$INSTDIR\*.json"
  Delete "$INSTDIR\*.bin"
  Delete "$INSTDIR\*.pak"
  Delete "$INSTDIR\*.dat"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\version"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$INSTDIR\.tt-activation"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Total Telemetry"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry"
  Goto complete
pendingUpgrade:
  MessageBox MB_OK|MB_ICONEXCLAMATION "An update needs to be recovered before uninstalling. Close apps using the installation folder and rerun Setup." /SD IDOK
  SetErrorLevel 1
  Abort
complete:
SectionEnd
