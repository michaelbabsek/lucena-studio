#!/usr/bin/env bash
# Compiles the native shell: compile.sh OUTPUT [extra compiler arguments]. Needs clang and the macOS SDK.
set -euo pipefail
output=$1
shift
cd "$(dirname "$0")"
"${CC:-/usr/bin/clang}" -fobjc-arc -mmacosx-version-min=14.0 -O2 -Wall -Wextra -Wno-unused-parameter -Werror \
  ./*.m "$@" -o "$output" -framework Cocoa -framework WebKit
