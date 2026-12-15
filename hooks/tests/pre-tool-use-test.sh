#!/bin/bash
# pre-tool-use.sh 的 rm 规则回归测试
# 用法：bash hooks/tests/pre-tool-use-test.sh

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HOOK="$ROOT/hooks/pre-tool-use.sh"

TOTAL=0
FAILED=0

# 回归夹具（trap 清理）：符号链接逃逸、任意绝对路径 rm
VICTIM=$(mktemp -d "$ROOT/tmp-rm-guard-victim.XXXXXX")
mkdir -p "$VICTIM/sub"
SYMLINK="/tmp/tmp-rm-guard-link-$$"
ln -s "$VICTIM" "$SYMLINK"
EVIL_DIR="/tmp/tmp-rm-guard-evil-$$"
mkdir -p "$EVIL_DIR"
printf '#!/bin/sh\nexit 0\n' > "$EVIL_DIR/rm"
chmod +x "$EVIL_DIR/rm"
TMP_PHYS=$(cd /tmp && pwd -P)

cleanup() {
    rm -f "$SYMLINK"
    rm -rf "$VICTIM" "$EVIL_DIR"
}
trap cleanup EXIT

check_result() {
    local name="$1" expect="$2" payload="$3" cmd="$4" proj="${5:-}"
    local out code result

    out=$(printf '%s' "$payload" | CLAUDE_PROJECT_DIR="$proj" bash "$HOOK" 2>&1)
    code=$?

    result="PASS"
    if [ "$code" != "$expect" ]; then
        result="FAIL"
    elif [ "$expect" = "2" ] && ! printf '%s' "$out" | grep -q "BLOCK"; then
        result="FAIL"
    fi

    TOTAL=$((TOTAL + 1))
    [ "$result" = "PASS" ] || FAILED=$((FAILED + 1))
    printf '| %-40s | %-4s | %-2s | %-4s | %s\n' "$name" "$expect" "$code" "$result" "$cmd"
}

check() {
    local name="$1" expect="$2" cmd="$3" cwd="${4-/Users/my/project}" proj="${5:-}"
    local payload

    payload=$(CMD="$cmd" CWD="$cwd" python3 -I -c 'import json, os; print(json.dumps({"tool_name": "Bash", "tool_input": {"command": os.environ["CMD"]}, "cwd": os.environ["CWD"]}))')
    check_result "$name" "$expect" "$payload" "$cmd" "$proj"
}

printf '| %-40s | %-4s | %-2s | %-4s | %s\n' "样例" "期望" "实际" "结果" "命令"
printf '|%s|%s|%s|%s|%s\n' "------------------------------------------" "------" "----" "------" "------"

echo "## 放行（exit 0）"
check "command 前缀 + 递归强制" 0 'command rm -rf /tmp/abc'
check "多个 /tmp 操作数" 0 'rm -rf /tmp/x /tmp/y'
check "仅强制选项" 0 'rm -f /tmp/z'
check "-- 分隔符" 0 'rm -rf -- /tmp/dd'
check "引号包裹的含空格路径" 0 'rm -rf "/tmp/a b"'
check "绝对路径 /bin/rm" 0 '/bin/rm -rf /tmp/binrm'
check "绝对路径 /usr/bin/rm" 0 '/usr/bin/rm -rf /tmp/absrm'
check "折叠重复斜杠（仍在 /tmp 内）" 0 'rm -rf /tmp/a//b'
check "点段归一化后仍在 /tmp 内" 0 'rm -rf /tmp/./abc'
check "普通 rm（无递归/强制，现状回归）" 0 'rm /tmp/plain'

echo
echo "## 拦截（exit 2 + BLOCK）"
check "非 /tmp 路径" 2 'rm -rf /etc/passwd'
check "/tmp 与非 /tmp 混合" 2 'rm -rf /tmp/a /etc/passwd'
check "路径含 .. 段" 2 'rm -rf /tmp/../etc'
check "相对路径 ./rm 一律拦截" 2 './rm -rf /tmp/relrm'
check "恰为 /tmp" 2 'rm -rf /tmp'
check "恰为 /tmp/" 2 'rm -rf /tmp/'
check "重复斜杠等价 /tmp" 2 'rm -rf /tmp//'
check "点段等价 /tmp" 2 'rm -rf /tmp/.'
check "尾斜杠（符号链接风险）" 2 'rm -rf /tmp/abc/'
check "尾斜杠 + 通配符" 2 'rm -rf /tmp/*/'
check "花括号（fail-closed 一律拦截）" 2 'rm -rf /tmp/{a,b}'
check "花括号藏 .. 逃逸" 2 'rm -rf /tmp/{x,./../etc}'
check "变量引用" 2 'rm -rf $HOME/tmp'
check "波浪号" 2 'rm -rf ~/tmp'
check "反引号命令替换" 2 'rm -rf `mktemp -d`'
check "美元命令替换" 2 'rm -rf $(mktemp -d)'
check "分号复合命令" 2 'rm -rf /tmp/a; echo done'
check "引号内的分号仍拦截" 2 'rm -rf "/tmp/a;b"'
check "&& 复合命令" 2 'rm -rf /tmp/a && echo done'
check "管道" 2 'rm -rf /tmp/a | cat'
check "重定向" 2 'rm -rf /tmp/a > /tmp/log'
check "DROP TABLE 既有规则" 2 'mysql -e "DROP TABLE users"'
check "force-push 既有规则" 2 'git push origin main --force'
check "无法解析（未闭合引号）" 2 'rm -rf "/tmp/unclosed'

echo
echo "## 通配符（一律拦截）"
check "通配符 /tmp/*" 2 'rm -rf /tmp/*'
check "cwd 下的通配符" 2 'rm -rf /tmp/work/*' /tmp/work
check "问号通配符" 2 'rm -rf /tmp/a?'

echo
echo "## 符号链接与任意绝对路径 rm"
check "符号链接逃逸到 /tmp 外" 2 "rm -rf $SYMLINK/sub"
check "任意绝对路径 rm" 2 "$EVIL_DIR/rm -rf /tmp/x"

echo
echo "## cwd 缺失/畸形（fail-closed）"
check "cwd 为空" 2 'rm -rf /tmp/work' ""
check "cwd 为相对路径" 2 'rm -rf /tmp/work' "relative/dir"
NO_CWD_PAYLOAD=$(CMD='rm -rf /tmp/work' python3 -I -c 'import json, os; print(json.dumps({"tool_name": "Bash", "tool_input": {"command": os.environ["CMD"]}}))')
check_result "cwd 缺失" 2 "$NO_CWD_PAYLOAD" "rm -rf /tmp/work"

echo
echo "## cwd / project-dir 的 realpath 保护"
check "macOS /tmp 物理 cwd 下删除 /tmp/work" 2 'rm -rf /tmp/work' "$TMP_PHYS/work"
check "CLAUDE_PROJECT_DIR 保护的目录" 2 'rm -rf /tmp/proj' /tmp /tmp/proj

echo
echo "TOTAL=$TOTAL FAILED=$FAILED"
[ "$FAILED" -eq 0 ]
