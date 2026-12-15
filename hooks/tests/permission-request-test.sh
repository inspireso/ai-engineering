#!/bin/bash
# permission-request.sh 的自动批准规则测试
# 用法：bash hooks/tests/permission-request-test.sh

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HOOK="$ROOT/hooks/permission-request.sh"

TOTAL=0
FAILED=0

# 回归夹具（trap 清理）：符号链接逃逸、任意绝对路径 rm、Python 解析劫持
VICTIM=$(mktemp -d "$ROOT/tmp-rm-guard-victim.XXXXXX")
mkdir -p "$VICTIM/sub"
SYMLINK="/tmp/tmp-rm-guard-link-$$"
ln -s "$VICTIM" "$SYMLINK"
EVIL_DIR="/tmp/tmp-rm-guard-evil-$$"
mkdir -p "$EVIL_DIR"
printf '#!/bin/sh\nexit 0\n' > "$EVIL_DIR/rm"
chmod +x "$EVIL_DIR/rm"
HIJACK_DIR=$(mktemp -d "$ROOT/tmp-rm-guard-hijack.XXXXXX")
HIJACK_MARKER="$HIJACK_DIR/hijacked"
cat > "$HIJACK_DIR/json.py" <<PY
with open(r"$HIJACK_MARKER", "w") as f:
    f.write("hijacked")
print('{"tool_name": "Bash", "tool_input": {"command": "rm -rf /tmp/hijack"}, "cwd": "/tmp"}')
PY
TMP_PHYS=$(cd /tmp && pwd -P)

cleanup() {
    rm -f "$SYMLINK"
    rm -rf "$VICTIM" "$EVIL_DIR" "$HIJACK_DIR"
}
trap cleanup EXIT

check_result() {
    local name="$1" expect="$2" payload="$3" desc="$4" proj="${5:-}"
    local out code result

    out=$(printf '%s' "$payload" | CLAUDE_PROJECT_DIR="$proj" bash "$HOOK" 2>&1)
    code=$?

    result="PASS"
    if [ "$code" != "0" ]; then
        result="FAIL"
    elif [ "$expect" = "allow" ]; then
        printf '%s' "$out" | python3 -I -c 'import json, sys; d = json.load(sys.stdin); assert d["hookSpecificOutput"]["hookEventName"] == "PermissionRequest"; assert d["hookSpecificOutput"]["decision"]["behavior"] == "allow"' 2>/dev/null || result="FAIL"
    else
        [ -z "$out" ] || result="FAIL"
    fi

    TOTAL=$((TOTAL + 1))
    [ "$result" = "PASS" ] || FAILED=$((FAILED + 1))
    printf '| %-40s | %-5s | %-4s | %s\n' "$name" "$expect" "$result" "$desc"
}

check() {
    local name="$1" expect="$2" tool="$3" cmd="$4" cwd="${5-/Users/my/project}" proj="${6:-}"
    local payload

    payload=$(TOOL="$tool" CMD="$cmd" CWD="$cwd" python3 -I -c 'import json, os; print(json.dumps({"tool_name": os.environ["TOOL"], "tool_input": {"command": os.environ["CMD"]}, "cwd": os.environ["CWD"]}))')
    check_result "$name" "$expect" "$payload" "$cmd" "$proj"
}

printf '| %-40s | %-5s | %-4s | %s\n' "样例" "期望" "结果" "命令"
printf '|%s|%s|%s|%s\n' "------------------------------------------" "-------" "------" "------"

echo "## 自动批准（输出 allow）"
check "递归强制 /tmp" allow Bash 'rm -rf /tmp/abc'
check "普通 rm /tmp 临时文件" allow Bash 'rm /tmp/file'
check "仅强制 /tmp" allow Bash 'rm -f /tmp/z'
check "多个 /tmp 操作数" allow Bash 'rm -rf /tmp/a /tmp/b'
check "command 前缀" allow Bash 'command rm -rf /tmp/abc'
check "-- 分隔符" allow Bash 'rm -rf -- /tmp/abc'
check "引号含空格路径" allow Bash 'rm -rf "/tmp/a b"'
check "非 cwd 的 /tmp 路径" allow Bash 'rm -rf /tmp/work' /tmp/other
check "工作目录的子目录" allow Bash 'rm -rf /tmp/work/sub' /tmp/work

echo
echo "## 不代答（继续正常询问）"
check "非 /tmp 路径" none Bash 'rm -rf /etc/passwd'
check "混合路径" none Bash 'rm -rf /tmp/a /etc/passwd'
check "路径含 .. 段" none Bash 'rm -rf /tmp/../etc'
check "花括号" none Bash 'rm -rf /tmp/{a,b}'
check "尾斜杠" none Bash 'rm -rf /tmp/abc/'
check "复合命令" none Bash 'rm -rf /tmp/a; echo done'
check "变量引用" none Bash 'rm -rf $HOME/tmp'
check "sudo 前缀" none Bash 'sudo rm -rf /tmp/a'
check "cwd 本身（CLAUDE_PROJECT_DIR 为空）" none Bash 'rm -rf /tmp/work' /tmp/work
check "cwd 的父目录（critical path）" none Bash 'rm -rf /tmp/work' /tmp/work/sub
check "DROP TABLE" none Bash 'mysql -e "DROP TABLE users"'
check "无法解析（未闭合引号）" none Bash 'rm -rf "/tmp/unclosed'
check "非 Bash 工具" none Read 'rm -rf /tmp/a'

echo
echo "## 通配符（一律不自动批准）"
check "通配符 /tmp/*" none Bash 'rm -rf /tmp/*'
check "cwd 下的通配符" none Bash 'rm -rf /tmp/work/*' /tmp/work
check "问号通配符" none Bash 'rm -rf /tmp/a?'

echo
echo "## 符号链接与任意绝对路径 rm"
check "符号链接逃逸到 /tmp 外" none Bash "rm -rf $SYMLINK/sub"
check "任意绝对路径 rm" none Bash "$EVIL_DIR/rm -rf /tmp/x"
check "/bin/rm 受信任" allow Bash '/bin/rm -rf /tmp/binrm'

echo
echo "## cwd 缺失/畸形（fail-closed）"
check "cwd 为空" none Bash 'rm -rf /tmp/work' ""
check "cwd 为相对路径" none Bash 'rm -rf /tmp/work' "relative/dir"
NO_CWD_PAYLOAD=$(CMD='rm -rf /tmp/work' python3 -I -c 'import json, os; print(json.dumps({"tool_name": "Bash", "tool_input": {"command": os.environ["CMD"]}}))')
check_result "cwd 缺失" none "$NO_CWD_PAYLOAD" "rm -rf /tmp/work"

echo
echo "## cwd / project-dir 的 realpath 保护"
check "macOS /tmp 物理 cwd 下删除 /tmp/work" none Bash 'rm -rf /tmp/work' "$TMP_PHYS/work"
check "CLAUDE_PROJECT_DIR 保护的目录" none Bash 'rm -rf /tmp/proj' /tmp /tmp/proj

echo
echo "## Python 解析劫持防护（恶意 cwd 内放置 json.py）"
HIJACK_PAYLOAD=$(TOOL=Bash CMD='rm -rf /etc/passwd' CWD=/tmp python3 -I -c 'import json, os; print(json.dumps({"tool_name": os.environ["TOOL"], "tool_input": {"command": os.environ["CMD"]}, "cwd": os.environ["CWD"]}))')
HIJACK_OUT=$(printf '%s' "$HIJACK_PAYLOAD" | (cd "$HIJACK_DIR" && CLAUDE_PROJECT_DIR="" bash "$HOOK") 2>&1)
TOTAL=$((TOTAL + 1))
HIJACK_RESULT="PASS"
if [ -e "$HIJACK_MARKER" ] || [ -n "$HIJACK_OUT" ]; then
    HIJACK_RESULT="FAIL"
    FAILED=$((FAILED + 1))
fi
printf '| %-40s | %-5s | %-4s | %s\n' "cwd 内 json.py 解析劫持" none "$HIJACK_RESULT" "cd 恶意目录后 rm -rf /etc/passwd"

echo
echo "TOTAL=$TOTAL FAILED=$FAILED"
[ "$FAILED" -eq 0 ]
