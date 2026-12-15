#!/bin/bash
# permission-request hook — 对与 PreToolUse 同判定的 /tmp 删除自动批准权限请求
# 输入：stdin 上的 JSON（tool_name、tool_input、permission_mode 等）
# 非 /tmp 或不满足安全条件时不输出，继续正常权限流程（仍按 ask 规则询问）

HOOK_DIR=$(cd "$(dirname "$0")" && pwd)

INPUT=$(cat)

TOOL_NAME=$(printf '%s' "$INPUT" | python3 -I -c '
import json, sys
try:
    print(json.load(sys.stdin).get("tool_name", ""))
except Exception:
    pass
' 2>/dev/null)

[ "$TOOL_NAME" = "Bash" ] || exit 0

COMMAND=$(printf '%s' "$INPUT" | python3 -I -c '
import json, sys
try:
    print(json.load(sys.stdin).get("tool_input", {}).get("command", ""))
except Exception:
    pass
' 2>/dev/null)

CWD=$(printf '%s' "$INPUT" | python3 -I -c '
import json, sys
try:
    print(json.load(sys.stdin).get("cwd", ""))
except Exception:
    pass
' 2>/dev/null)

PROJECT_DIR=""
case "$CLAUDE_PROJECT_DIR" in
    /*) PROJECT_DIR="$CLAUDE_PROJECT_DIR" ;;
esac

printf '%s' "$COMMAND" | python3 -I "$HOOK_DIR/lib/tmp_rm_guard.py" --cwd "$CWD" --project-dir "$PROJECT_DIR" 2>/dev/null || exit 0

printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'
exit 0
