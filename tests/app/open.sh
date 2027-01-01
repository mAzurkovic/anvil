#!/bin/sh
mkfifo "$TEST_HOME/stderr"
cat "$TEST_HOME/stderr" >&2 &
exec /usr/bin/env -i HOME="$TEST_HOME" /usr/bin/open -n -W $OPEN_FLAGS --stderr "$TEST_HOME/stderr" "$APP" --args "$@"
