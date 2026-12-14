Unicode true
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel user
SetCompressor /SOLID zlib
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\InvisibleWar"
!define MENU "$SMPROGRAMS\隐形战争"
Name "隐形战争 ${VERSION}"
OutFile "${SETUP}"
InstallDir "$LOCALAPPDATA\Programs\InvisibleWar"
BrandingText "隐形战争    /    isin ，R"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "隐形战争"
VIAddVersionKey "FileDescription" "隐形战争 · Windows x64 安装程序"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}.0"
VIAddVersionKey "LegalCopyright" "© 2026 isin ，R"

!define MUI_ICON "..\portable\invisible-war.ico"
!define MUI_UNICON "..\portable\invisible-war.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\portable\setup.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH FitControl
!define MUI_WELCOMEPAGE_TITLE "欢迎安装《隐形战争》"
!define MUI_WELCOMEPAGE_TEXT "三位玩家，五个战区，十回合。$\r$\n$\r$\n这台电脑将作为主机。安装后可从开始菜单选择局域网开局或异地开局，也可以先独自体验 3D 沙盘。$\r$\n$\r$\n仅为当前用户安装，已包含运行环境。使用旧版存档前，请先停止旧主机，再复制整个 data 文件夹。"
!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_TEXT_TOP "请选择一个可写的新文件夹。重新安装时，可以选择只保留了 data 存档的原目录。"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "《隐形战争》已安装"
!define MUI_FINISHPAGE_TEXT "打开开始菜单中的「隐形战争」，选择局域网开局或异地开局。三位玩家用浏览器打开启动窗口显示的同一地址。$\r$\n$\r$\n想先熟悉地图？离线预览使用示例数据，不会创建房间或写入存档。"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION OpenPreview
!define MUI_FINISHPAGE_RUN_TEXT "打开 3D 沙盘预览"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "请先退出运行中的主机。卸载将移除游戏和开始菜单快捷方式，保留 data 存档与其他个人文件。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function OpenPreview
  ExecShell "open" "$INSTDIR\3D沙盘预览.html"
FunctionEnd

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "请使用 Windows 10 或 11 的 64 位系统。" /SD IDOK
    Abort
  ${EndIf}
  ReadRegStr $0 HKCU "${REGKEY}" "InstallLocation"
  ${If} $0 != ""
    MessageBox MB_OK|MB_ICONSTOP "已安装《隐形战争》。请先关闭主机，在 Windows 设置的应用列表中卸载旧版，再安装新版。卸载会保留 data 存档。" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section
  ; A previous uninstall may have left saves. Never merge into a non-game directory.
  FindFirst $0 $1 "$INSTDIR\*"
  ${While} $1 != ""
    ${If} $1 != "."
    ${AndIf} $1 != ".."
    ${AndIf} $1 != "data"
      FindClose $0
      MessageBox MB_OK|MB_ICONSTOP "该目录中已有其他文件。请重新运行安装程序，选择一个空目录。" /SD IDOK
      Abort
    ${EndIf}
    FindNext $0 $1
  ${EndWhile}
  FindClose $0
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  SetOutPath "$INSTDIR"
  CreateDirectory "${MENU}"
  CreateShortcut "${MENU}\隐形战争 · 局域网开局.lnk" "$INSTDIR\局域网开局.cmd" "" "$INSTDIR\invisible-war.ico"
  CreateShortcut "${MENU}\隐形战争 · 异地开局.lnk" "$INSTDIR\异地开局.cmd" "" "$INSTDIR\invisible-war.ico"
  CreateShortcut "${MENU}\隐形战争 · 3D 沙盘预览.lnk" "$INSTDIR\3D沙盘预览.html" "" "$INSTDIR\invisible-war.ico"
  CreateShortcut "${MENU}\隐形战争 · 游戏目录.lnk" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "隐形战争"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "Publisher" "isin ，R"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\invisible-war.ico"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  ReadRegStr $0 HKCU "${REGKEY}" "InstallLocation"
  ${If} $0 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "请从原安装目录运行卸载程序。" /SD IDOK
    Abort
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\data\instance.json"
    MessageBox MB_OK|MB_ICONSTOP "请先在主机窗口输入 Q 并回车，等待退出后再卸载。如果上次异常退出，请重新开局并正常退出一次。" /SD IDOK
    Abort
  ${EndIf}
  Delete "${MENU}\隐形战争 · 局域网开局.lnk"
  Delete "${MENU}\隐形战争 · 异地开局.lnk"
  Delete "${MENU}\隐形战争 · 3D 沙盘预览.lnk"
  Delete "${MENU}\隐形战争 · 游戏目录.lnk"
  RMDir "${MENU}"
  ; Only delete named payload files. Nonempty directories (including saves) survive.
  !include "${REMOVE_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${REGKEY}"
SectionEnd
