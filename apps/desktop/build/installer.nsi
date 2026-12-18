; Instalador do Trickster (D-051)
; - Um clique, por usuário, sem pedir administrador.
; - Atalhos na Área de Trabalho e no menu Iniciar; desinstalação pelo Windows ou pelo botão
;   "Desinstalar" da tela Sobre (Etapa 5-Desinstalar).
; - Fecha o programa se estiver aberto, antes de instalar ou desinstalar.
; - Desinstalar apaga TUDO do programa: pasta instalada, atalhos, entrada no Windows e a pasta
;   de dados (%APPDATA%\<DATA_DIRNAME>) — só se DATA_DIRNAME for definido (o Laboratório não
;   define, então desinstalá-lo nunca apaga os dados do Trickster). D-122.
; - Script próprio (em vez do NSIS gerado pelo electron-builder) para poder ser compilado
;   no Linux sem Wine. Variáveis definidas na linha de comando:
;   APP_VERSION, APP_FILES (arquivos de win-unpacked), OUT_FILE, ICON

Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel user
ManifestDPIAware true

; Valores padrão = Trickster; o Laboratório passa os seus pela linha de comando.
!ifndef PRODUCT_NAME
  !define PRODUCT_NAME "Trickster"
!endif
!ifndef EXE_NAME
  !define EXE_NAME "Trickster.exe"
!endif
!ifndef INSTALL_DIRNAME
  !define INSTALL_DIRNAME "Trickster"
!endif
!ifndef UNINST_ID
  !define UNINST_ID "Trickster"
!endif
!define UNINSTALLER "Desinstalar ${INSTALL_DIRNAME}.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINST_ID}"

Name "${PRODUCT_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${INSTALL_DIRNAME}"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
BrandingText "${PRODUCT_NAME} ${APP_VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow
AutoCloseWindow true

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT_NAME}"
VIAddVersionKey "FileDescription" "Instalador do ${PRODUCT_NAME}"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) Aviny"

!include "MUI2.nsh"
!include "FileFunc.nsh"

; Fecha o programa se estiver aberto (arquivos em uso não podem ser trocados nem apagados).
!macro CloseApp
  nsExec::Exec 'taskkill /IM "${EXE_NAME}" /F'
  Pop $0
  StrCmp $0 "0" 0 +2
    Sleep 1500
!macroend
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"

!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Instalar"
  !insertmacro CloseApp
  SetOutPath "$INSTDIR"
  ; Remove arquivos de uma versão anterior (mantém os dados do usuário, que ficam em AppData).
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${APP_FILES}"

  ; Apenas na primeira instalação, importar preferências do aplicativo anterior.
!ifdef DATA_DIRNAME
  IfFileExists "$APPDATA\Trickster\settings.json" fim_migracao
  IfFileExists "$APPDATA\Twisted Fate\settings.json" 0 fim_migracao
  CreateDirectory "$APPDATA\Trickster"
  CopyFiles /SILENT "$APPDATA\Twisted Fate\settings.json" "$APPDATA\Trickster"
  CopyFiles /SILENT "$APPDATA\Twisted Fate\janela-flutuante.json" "$APPDATA\Trickster"
  CopyFiles /SILENT "$APPDATA\Twisted Fate\tela-separada.json" "$APPDATA\Trickster"
  CopyFiles /SILENT "$APPDATA\Twisted Fate\versao-vista.json" "$APPDATA\Trickster"
  CreateDirectory "$APPDATA\Trickster\avatars"
  CopyFiles /SILENT "$APPDATA\Twisted Fate\avatars\*.*" "$APPDATA\Trickster\avatars"
  fim_migracao:
  ClearErrors
!endif
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"

  CreateShortcut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${EXE_NAME}" "" "$INSTDIR\${EXE_NAME}" 0
  CreateShortcut "$SMPROGRAMS\${PRODUCT_NAME}.lnk" "$INSTDIR\${EXE_NAME}" "" "$INSTDIR\${EXE_NAME}" 0

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE_NAME},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Function .onInstSuccess
  ; Abre o programa ao terminar. Instalação silenciosa só abre quando veio do botão
  ; "Atualizar" do próprio programa (/atualizar): reabre já na versão nova (0.4.10, D-164).
  IfSilent 0 open_app
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/atualizar" $R1
  IfErrors done
  Exec '"$INSTDIR\${EXE_NAME}" --atualizado'
  Goto done
  open_app:
    Exec '"$INSTDIR\${EXE_NAME}"'
  done:
FunctionEnd

Section "Uninstall"
  !insertmacro CloseApp
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
!ifdef DATA_DIRNAME
  ; Dados do programa: nome, ajustes de som, volumes, registros, perfis e a memória interna do
  ; motor do programa. Tenta algumas vezes (o Windows pode demorar a soltar os arquivos).
  StrCpy $1 0
  wipe_retry:
    RMDir /r "$APPDATA\${DATA_DIRNAME}"
    IfFileExists "$APPDATA\${DATA_DIRNAME}\*.*" 0 wipe_done
    IntOp $1 $1 + 1
    IntCmp $1 5 wipe_done
    Sleep 1000
    Goto wipe_retry
  wipe_done:
!endif
  ; Aviso final (aparece também quando o botão do programa roda a desinstalação silenciosa).
  MessageBox MB_OK|MB_ICONINFORMATION "${PRODUCT_NAME} foi desinstalado."
SectionEnd
