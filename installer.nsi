Unicode true
!include "LogicLib.nsh"
Name "Total Telemetry"
OutFile "Total-Telemetry-1.5.051-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Total Telemetry"
InstallDirRegKey HKCU "Software\Total Telemetry" "InstallDir"
RequestExecutionLevel user
Icon "total-telemetry-icon.ico"
UninstallIcon "total-telemetry-icon.ico"
SetCompressor /SOLID lzma
VIProductVersion "1.5.51.0"
VIAddVersionKey "ProductName" "Total Telemetry"
VIAddVersionKey "FileDescription" "Total Telemetry Setup"
VIAddVersionKey "FileVersion" "1.5.051"
VIAddVersionKey "LegalCopyright" ""
Var UpdateMode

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

Function .onInit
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
  StrCmp $UpdateMode 1 0 done
  Push "Installation failed."
  Call WriteUpdateLog
  IfFileExists "$INSTDIR\Total Telemetry.exe" 0 showError
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\Total Telemetry.exe"'
showError:
  MessageBox MB_OK|MB_ICONEXCLAMATION "Total Telemetry could not finish installing the update. See the last-update.log file for details."
done:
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
  Call CheckUpgradeFiles
  SetOutPath "$INSTDIR"
  File /r /x "LMU Lap Workbench.exe" "win\*"
  SetOutPath "$INSTDIR"
  File "/oname=Total Telemetry.exe" "win\LMU Lap Workbench.exe"
  File "total-telemetry-icon.ico"
  SetOutPath "$INSTDIR\resources\track-maps"
  File /r "track-maps\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Total Telemetry.lnk" "$INSTDIR\Total Telemetry.exe" "" "$INSTDIR\total-telemetry-icon.ico"
  WriteRegStr HKCU "Software\Total Telemetry" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "DisplayName" "Total Telemetry"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "DisplayVersion" "1.5.051"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry" "NoRepair" 1
SectionEnd
Section /o "Create a desktop shortcut"
  SetOutPath "$INSTDIR"
  CreateShortcut "$DESKTOP\Total Telemetry.lnk" "$INSTDIR\Total Telemetry.exe" "" "$INSTDIR\total-telemetry-icon.ico"
SectionEnd
Section "Uninstall"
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
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Total Telemetry"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TotalTelemetry"
SectionEnd
