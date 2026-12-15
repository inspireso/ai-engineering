#!/bin/bash
# pre-tool-use hook — 工具调用前拦截危险命令
# 输入：stdin 上的 JSON（tool_name、tool_input、cwd、session_id 等）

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

block() {
    echo "BLOCK: $1" >&2
    exit 2
}

# rm 规则：命中裸 rm 或路径形式的 rm 后，仅当整条命令是对 /tmp 下路径的简单删除时放行（fail-closed）
# 路径形式（绝对/相对）一律进入 Python 判定，相对路径会被拦截
if printf '%s' "$COMMAND" | grep -qE '(^|[;&|[:space:]])([^;&|[:space:]]*/)?rm[[:space:]]+-[A-Za-z]*[rRf]'; then
    printf '%s' "$COMMAND" | python3 -I "$HOOK_DIR/lib/tmp_rm_guard.py" --require-danger-option --cwd "$CWD" --project-dir "$PROJECT_DIR" 2>/dev/null \
        || block "检测到递归或强制删除（rm -r/-rf/-f），改用精确路径，或先确认影响范围"
fi

printf '%s' "$COMMAND" | grep -qiE 'DROP[[:space:]]+TABLE' \
    && block "检测到 DROP TABLE，先确认影响范围并备份"

printf '%s' "$COMMAND" | grep -qE 'git[[:space:]]+push[[:space:]].*(--force(-with-lease)?|-f)([[:space:]]|$)' \
    && block "检测到 force-push，未获用户明确授权不得执行"

exit 0
