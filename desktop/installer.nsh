; The builder keeps a copy of the setup file for automatic updates. This program has none, so remove it.
!macro customInstall
  RMDir /r "$LOCALAPPDATA\scheme-records-updater"
!macroend
