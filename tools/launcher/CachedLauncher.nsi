Unicode true
!addincludedir "${INCLUDES}"
!addplugindir /x86-unicode "${PLUGINS}"
!include "LogicLib.nsh"
!include "StdUtils.nsh"
Name "军棋"
OutFile "${OUTPUT}"
Icon "${ICON}"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
WindowIcon off
SetCompressor zlib
VIProductVersion "${VERSION}"
VIAddVersionKey "ProductName" "军棋"
VIAddVersionKey "FileDescription" "军棋"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Junqi Studio"

Function LauncherError
  ReadEnvStr $R1 "ELECTRON_RUN_AS_NODE"
  ${If} $R1 != "1"
    MessageBox MB_OK|MB_ICONSTOP "军棋启动失败，无法准备运行文件。请稍后重试；若仍失败，请重新下载此版本。"
  ${EndIf}
  SetErrorLevel 1
  Quit
FunctionEnd

Section
  ClearErrors
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=cache-runner.exe "${HELPER}"
  IfErrors 0 +2
    Call LauncherError
  ${StdUtils.GetAllParameters} $R0 0
  Delete "$PLUGINSDIR\need-payload"
  ClearErrors
  ExecWait '"$PLUGINSDIR\cache-runner.exe" --junqi-launcher-bootstrap "$EXEPATH" "$PLUGINSDIR\need-payload" "$PLUGINSDIR\payload.zip" $R0' $0
  IfErrors 0 +2
    Call LauncherError
  ${If} ${FileExists} "$PLUGINSDIR\need-payload"
    Delete "$PLUGINSDIR\need-payload"
    ; ZIP is already compressed. Non-solid storage avoids decoding the payload
    ; at all when the verified version cache is ready.
    SetCompress off
    ClearErrors
    File /oname=payload.zip "${PAYLOAD}"
    SetCompress auto
    IfErrors 0 +2
      Call LauncherError
    ClearErrors
    ExecWait '"$PLUGINSDIR\cache-runner.exe" --junqi-launcher-bootstrap "$EXEPATH" "$PLUGINSDIR\need-payload" "$PLUGINSDIR\payload.zip" $R0' $0
    IfErrors 0 +2
      Call LauncherError
    ${If} ${FileExists} "$PLUGINSDIR\need-payload"
      Call LauncherError
    ${EndIf}
  ${EndIf}
  SetErrorLevel $0
SectionEnd
