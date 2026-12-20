; Belt-and-suspenders shortcut preservation for Otofy Windows NSIS installer.
; Keeps Desktop shortcut grid coordinates intact across silent updates and manual upgrades.
!macro customInstall
  ; Ensure KeepShortcuts flag is always written for future upgrades
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts "true"
!macroend

!macro customUnInstall
  ; During an update (--updated), never remove the user's Desktop shortcut file
  ${ifNot} ${isUpdated}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${endIf}
!macroend
