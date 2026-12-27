; Tauri includes this file after utils.nsh and before expanding its checks.
; Replace the supported macro, rather than retaining the silent stop branch.
!macroundef CheckIfAppIsRunning

; PROCESSENTRY32W follows the installer process pointer size, not the app's.
!if ${NSIS_PTR_SIZE} = 4
  !define FARFOLD_PROCESSENTRY_SIZE 556
  !define FARFOLD_PROCESSENTRY_NAME_OFFSET 36
!else if ${NSIS_PTR_SIZE} = 8
  !define FARFOLD_PROCESSENTRY_SIZE 568
  !define FARFOLD_PROCESSENTRY_NAME_OFFSET 44
!else
  !error "Unsupported installer pointer size"
!endif

!macro CheckIfAppIsRunning executableName productName
  !define FarfoldGuardID ${__COUNTER__}
  System::Store "s"
  StrCpy $0 0 ; PROCESSENTRY32W allocation
  StrCpy $1 -1 ; snapshot handle
  StrCpy $5 0 ; 0 unknown, 1 complete nonmatching snapshot, 2 found

  ; The official plugin is read-only here. Its 1 also covers some errors, so
  ; it is only a preliminary check, never the absence certificate.
  ClearErrors
  nsis_tauri_utils::FindProcess "${executableName}"
  Pop $2
  IfErrors farfold_guard_cleanup_${FarfoldGuardID}
  StrCmp $2 0 farfold_guard_found_${FarfoldGuardID}
  StrCmp $2 1 0 farfold_guard_cleanup_${FarfoldGuardID}

  System::Alloc ${FARFOLD_PROCESSENTRY_SIZE}
  Pop $0
  StrCmp $0 0 farfold_guard_cleanup_${FarfoldGuardID}
  System::Call '*$0(i ${FARFOLD_PROCESSENTRY_SIZE})'
  System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p.r1'
  StrCmp $1 -1 farfold_guard_cleanup_${FarfoldGuardID}
  StrCmp $1 0 farfold_guard_cleanup_${FarfoldGuardID}
  StrCmp $1 error farfold_guard_cleanup_${FarfoldGuardID}

  StrCpy $2 ""
  System::Call 'kernel32::Process32FirstW(p r1, p r0) i.r2 ?e'
  Pop $3
  Goto farfold_guard_entry_${FarfoldGuardID}

  farfold_guard_next_${FarfoldGuardID}:
    StrCpy $2 ""
    System::Call 'kernel32::Process32NextW(p r1, p r0) i.r2 ?e'
    Pop $3
  farfold_guard_entry_${FarfoldGuardID}:
    StrCmp $2 1 farfold_guard_name_${FarfoldGuardID}
    StrCmp $2 0 0 farfold_guard_cleanup_${FarfoldGuardID}
    ; ERROR_NO_MORE_FILES is the sole accepted enumeration terminator.
    StrCmp $3 18 0 farfold_guard_cleanup_${FarfoldGuardID}
    StrCpy $5 1
    Goto farfold_guard_cleanup_${FarfoldGuardID}
  farfold_guard_name_${FarfoldGuardID}:
    StrCpy $4 ""
    System::Call '*$0(&v${FARFOLD_PROCESSENTRY_NAME_OFFSET}, &w260 .r4)'
    StrCmp $4 "" farfold_guard_cleanup_${FarfoldGuardID}
    ; Case-insensitive basename matching deliberately includes other users.
    StrCmp $4 "${executableName}" farfold_guard_found_${FarfoldGuardID}
    Goto farfold_guard_next_${FarfoldGuardID}

  farfold_guard_found_${FarfoldGuardID}:
    StrCpy $5 2
  farfold_guard_cleanup_${FarfoldGuardID}:
    StrCmp $1 -1 farfold_guard_free_${FarfoldGuardID}
    StrCmp $1 0 farfold_guard_free_${FarfoldGuardID}
    StrCmp $1 error farfold_guard_free_${FarfoldGuardID}
    StrCpy $2 ""
    System::Call 'kernel32::CloseHandle(p r1) i.r2'
    StrCmp $2 1 farfold_guard_free_${FarfoldGuardID}
    StrCpy $5 0
  farfold_guard_free_${FarfoldGuardID}:
    StrCmp $0 0 farfold_guard_decide_${FarfoldGuardID}
    System::Free $0
  farfold_guard_decide_${FarfoldGuardID}:
    StrCmp $5 1 farfold_guard_done_${FarfoldGuardID}
    StrCmp $5 2 farfold_guard_found_message_${FarfoldGuardID}
    ; Unknown must not be presented as proof that the app is running.
    System::Store "l"
    SetErrorLevel 3
    Abort
  farfold_guard_found_message_${FarfoldGuardID}:
    ; Preserve the official translated instruction to close the app normally.
    nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${productName}"
    Pop $2
    DetailPrint "$2"
    Push $2
    System::Store "l"
    Pop $R1
    SetErrorLevel 2
    Abort "$R1"
  farfold_guard_done_${FarfoldGuardID}:
    System::Store "l"
  !undef FarfoldGuardID
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
!macroend

; Only the running app supplies the class factory. No persistent COM server,
; command, protocol or conversation data belongs in this registration.
!define FARFOLD_TOAST_CLSID "{4BC92B83-3686-4474-9550-8E8AAD978E6D}"
!define FARFOLD_TOAST_KEY "Software\Classes\AppUserModelId\ai.farfold.desktop"

; $1 is the transacted key. Check type, byte length (including NUL), and
; exact value before deleting. Closing an uncommitted transaction undoes
; all changes, including removal of earlier values and partial installs.
!macro FarfoldToastValue mode name type expected
  StrCpy $7 "${expected}"
  StrLen $3 $7
  IntOp $3 $3 + 1
  IntOp $3 $3 * 2
  !if "${mode}" == "install"
    System::Call 'advapi32::RegSetValueExW(p r1, w "${name}", i 0, i ${type}, w r7, i r3) i.r2'
  !else
    System::Call 'advapi32::RegQueryValueExW(p r1, w "${name}", p 0, *i .r4, w .r5, *i r3r6) i.r2'
    StrCmp $2 0 0 farfold_toast_close_key
    StrCmp $4 ${type} 0 farfold_toast_close_key
    StrCmp $6 $3 0 farfold_toast_close_key
    StrCmpS $5 $7 0 farfold_toast_close_key
    System::Call 'advapi32::RegDeleteValueW(p r1, w "${name}") i.r2'
  !endif
  StrCmp $2 0 0 farfold_toast_close_key
!macroend

!macro FarfoldToastRegistration mode
  !if "${INSTALLMODE}" != "currentUser"
    !error "Unexpected reminder registration scope"
  !endif
  !if "${BUNDLEID}" != "ai.farfold.desktop"
    !error "Unexpected reminder application ID"
  !endif
  System::Store "s"
  !if "${mode}" == "install"
    ; Refuse to shadow an existing application or persistent class. Only
    ; ERROR_FILE_NOT_FOUND is a positive absence check in the merged view.
    !insertmacro FarfoldToastRequireAbsent "AppUserModelId\${BUNDLEID}"
    !insertmacro FarfoldToastRequireAbsent "CLSID\${FARFOLD_TOAST_CLSID}"
  !else
    ; A refused uninstall never reaches this hook. Keep the registration
    ; if the app itself could not be removed.
    IfFileExists "$INSTDIR\${MAINBINARYNAME}.exe" farfold_toast_done
  !endif
  System::Call '"$SYSDIR\KtmW32.dll"::CreateTransaction(p 0, p 0, i 0, i 0, i 0, i 0, p 0) p.r0'
  StrCmp $0 -1 farfold_toast_done
  StrCmp $0 0 farfold_toast_done
  StrCmp $0 error farfold_toast_done
  ; HKCU, KEY_QUERY_VALUE | KEY_SET_VALUE | KEY_WOW64_64KEY.
  !if "${mode}" == "install"
    System::Call 'advapi32::RegCreateKeyTransactedW(p 0x80000001, w "${FARFOLD_TOAST_KEY}", i 0, p 0, i 0, i 0x103, p 0, *p .r1, *i .r3, p r0, p 0) i.r2'
    StrCmp $2 0 0 farfold_toast_close
    ; Never overwrite an existing key, even if it appeared after the probe.
    StrCmp $3 1 0 farfold_toast_close_key
  !else
    System::Call 'advapi32::RegOpenKeyTransactedW(p 0x80000001, w "${FARFOLD_TOAST_KEY}", i 0, i 0x103, *p .r1, p r0, p 0) i.r2'
    StrCmp $2 0 0 farfold_toast_close
  !endif
  !insertmacro FarfoldToastValue "${mode}" FarfoldNotificationOwner 1 "$INSTDIR\${MAINBINARYNAME}.exe"
  !insertmacro FarfoldToastValue "${mode}" DisplayName 2 "${PRODUCTNAME}"
  !insertmacro FarfoldToastValue "${mode}" CustomActivator 1 "${FARFOLD_TOAST_CLSID}"
  !if "${mode}" == "uninstall"
    ; Other values (including the unnamed value) and subkeys are not ours.
    System::Call 'advapi32::RegQueryInfoKeyW(p r1, p 0, p 0, p 0, *i .r4, p 0, p 0, *i .r5, p 0, p 0, p 0, p 0) i.r2'
    StrCmp $2 0 0 farfold_toast_close_key
    StrCmp $4 0 0 farfold_toast_commit
    StrCmp $5 0 0 farfold_toast_commit
    System::Call 'advapi32::RegDeleteKeyTransactedW(p 0x80000001, w "${FARFOLD_TOAST_KEY}", i 0x100, i 0, p r0, p 0) i.r2'
    StrCmp $2 0 0 farfold_toast_close_key
    farfold_toast_commit:
  !endif
  System::Call '"$SYSDIR\KtmW32.dll"::CommitTransaction(p r0) i.r2'
  farfold_toast_close_key:
    System::Call 'advapi32::RegCloseKey(p r1)'
  farfold_toast_close:
    System::Call 'kernel32::CloseHandle(p r0)'
  farfold_toast_done:
    System::Store "l"
!macroend

!macro FarfoldToastRequireAbsent key
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000000, w "${key}", i 0, i 0x101, *p .r1) i.r2'
  ${If} $2 == 0
    System::Call 'advapi32::RegCloseKey(p r1)'
    Goto farfold_toast_done
  ${EndIf}
  StrCmp $2 2 0 farfold_toast_done
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro FarfoldToastRegistration install
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro FarfoldToastRegistration uninstall
!macroend
