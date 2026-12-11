#!/usr/bin/env bash
# find_jdk17: print the home of a JDK 17 for the Android build, or say what was
# searched and return 1. Tried in order: JAVA_HOME_17, JAVA_HOME when it is a
# JDK 17, then the usual install folders (Android's own, Microsoft, Eclipse
# Adoptium, Oracle, Azul Zulu, Amazon Corretto, Android Studio's bundled JBR).
# Sourced by build-android.sh; `bash find-jdk.sh` runs it alone.

# A Windows path as Git Bash globs it (C:\Program Files to /c/Program Files), and back as C:/Program Files for Gradle.
unix_path() { if [ -n "$1" ] && command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s\n' "$1"; fi; }
mixed_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

# Whether $1 is a JDK (it has javac) whose java says version 17.
jdk17_at() {
  local home="$1" java
  [ -n "$home" ] || return 1
  if [ -x "$home/bin/java.exe" ]; then java="$home/bin/java.exe"; elif [ -x "$home/bin/java" ]; then java="$home/bin/java"; else return 1; fi
  [ -e "$home/bin/javac.exe" ] || [ -e "$home/bin/javac" ] || return 1
  "$java" -version 2>&1 | head -1 | grep -q 'version "17[."]'
}

find_jdk17() {
  local searched=() home pf
  for home in "${JAVA_HOME_17:-}" "${JAVA_HOME:-}"; do
    [ -n "$home" ] || continue
    home="$(unix_path "$home")"
    home="${home%/}"
    searched+=("$home")
    if jdk17_at "$home"; then mixed_path "$home"; return 0; fi
  done
  local pfs=() local_app
  for pf in "${ProgramFiles:-}" "${ProgramW6432:-}"; do
    [ -n "$pf" ] && pfs+=("$(unix_path "$pf")")
  done
  local_app="$(unix_path "${LOCALAPPDATA:-}")"
  local patterns=()
  [ -n "$local_app" ] && patterns+=("$local_app/Android/jdk17" "$local_app/Programs/Android Studio/jbr")
  for pf in "${pfs[@]}"; do
    patterns+=("$pf/Microsoft/jdk-17*" "$pf/Eclipse Adoptium/jdk-17*" "$pf/Java/jdk-17*" "$pf/Java/jdk17*" "$pf/Zulu/zulu-17*" "$pf/Amazon Corretto/jdk17*" "$pf/Android/Android Studio/jbr")
  done
  local pattern seen=" "
  for pattern in "${patterns[@]}"; do
    # The same folder can come from two variables (ProgramFiles and ProgramW6432): search it once.
    case "$seen" in *" $pattern "*) continue ;; esac
    seen+="$pattern "
    searched+=("$pattern")
    # Newest first where a pattern matches several versions.
    while IFS= read -r home; do
      if jdk17_at "$home"; then mixed_path "$home"; return 0; fi
    done < <(compgen -G "$pattern" | sort -rV)
  done
  {
    echo "No JDK 17 found. Set JAVA_HOME (or JAVA_HOME_17) to a JDK 17, or install one. Looked in:"
    printf '  %s\n' "${searched[@]}"
  } >&2
  return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  find_jdk17
fi
