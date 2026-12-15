#!/bin/bash
# permission-request.sh 的自动批准规则测试
# 用法：bash hooks/tests/permission-request-test.sh

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HOOK="$ROOT/hooks/permission-request.sh"

TOTAL=0
FAILED=0

check() {
    local name="$1" expect="$2" tool="$3" cmd="$4" cwd="${5:-/Users/my/project}"
    local payload out code result

    payload=$(TOOL="$tool" CMD="$cmd" CWD="$cwd" python3 -c 'import json, os; print(json.dumps({"tool_name": os.environ["TOOL"], "tool_input": {"command": os.environ["CMD"]}, "cwd": os.environ["CWD"]}))')
    out=$(printf '%s' "$payload" | bash "$HOOK" 2>&1)
    code=$?

    result="PASS"
    if [ "$code" != "0" ]; then
        result="FAIL"
    elif [ "$expect" = "allow" ]; then
        printf '%s' "$out" | python3 -c 'import json, sys; d = json.load(sys.stdin); assert d["hookSpecificOutput"]["hookEventName"] == "PermissionRequest"; assert d["hookSpecificOutput"]["decision"]["behavior"] == "allow"' 2>/dev/null || result="FAIL"
    else
        [ -z "$out" ] || result="FAIL"
    fi

    TOTAL=$((TOTAL + 1))
    [ "$result" = "PASS" ] || FAILED=$((FAILED + 1))
    printf '| %-40s | %-5s | %-4s | %s\n' "$name" "$expect" "$result" "$cmd"
}

printf '| %-40s | %-5s | %-4s | %s\n' "样例" "期望" "结果" "命令"
printf '|%s|%s|%s|%s\n' "------------------------------------------" "-------" "------" "------"

echo "## 自动批准（输出 allow）"
check "递归强制 /tmp" allow Bash 'rm -rf /tmp/abc'
check "普通 rm /tmp 临时文件" allow Bash 'rm /tmp/file'
check "仅强制 /tmp" allow Bash 'rm -f /tmp/z'
check "多个 /tmp 操作数" allow Bash 'rm -rf /tmp/a /tmp/b'
check "通配符 /tmp/*" allow Bash 'rm -rf /tmp/*'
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
check "工作目录本身（critical path）" none Bash 'rm -rf /tmp/work' /tmp/work
check "工作目录的父目录（critical path）" none Bash 'rm -rf /tmp/work' /tmp/work/sub
check "DROP TABLE" none Bash 'mysql -e "DROP TABLE users"'
check "无法解析（未闭合引号）" none Bash 'rm -rf "/tmp/unclosed'
check "非 Bash 工具" none Read 'rm -rf /tmp/a'

echo
echo "TOTAL=$TOTAL FAILED=$FAILED"
[ "$FAILED" -eq 0 ]
