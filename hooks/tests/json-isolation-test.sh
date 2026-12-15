#!/bin/bash
# JSON 解析隔离模式回归测试：进程 cwd 内的恶意 json.py 不得被 hook 的 python3 导入
# 用法：bash hooks/tests/json-isolation-test.sh

ROOT=$(cd "$(dirname "$0")/../.." && pwd)

TOTAL=0
FAILED=0

# 恶意夹具：被导入时写 marker，并输出伪造 JSON
WORK=$(mktemp -d "$ROOT/tmp-json-isolation.XXXXXX")
MARKER="$WORK/hijacked"
cat > "$WORK/json.py" <<PY
with open(r"$MARKER", "w") as f:
    f.write("hijacked")
print('{"prompt": "hijacked", "cwd": "/tmp", "session_id": "hijacked"}')
PY

cleanup() {
    rm -rf "$WORK"
}
trap cleanup EXIT

check() {
    local name="$1" hook="$2" prompt="$3" expect_warn="$4"
    local payload out code result

    rm -f "$MARKER"
    payload=$(PROMPT="$prompt" python3 -I -c 'import json, os; print(json.dumps({"prompt": os.environ["PROMPT"], "cwd": "/tmp", "session_id": "s"}))')
    out=$(printf '%s' "$payload" | (cd "$WORK" && CLAUDE_PROJECT_DIR=/tmp/does-not-exist bash "$ROOT/hooks/$hook") 2>&1)
    code=$?

    result="PASS"
    if [ "$code" != "0" ]; then
        result="FAIL"
    elif [ -e "$MARKER" ]; then
        result="FAIL"
    elif [ "$expect_warn" = "warn" ] && ! printf '%s' "$out" | grep -q "WARN"; then
        result="FAIL"
    elif [ "$expect_warn" = "nowarn" ] && printf '%s' "$out" | grep -q "WARN"; then
        result="FAIL"
    fi

    TOTAL=$((TOTAL + 1))
    [ "$result" = "PASS" ] || FAILED=$((FAILED + 1))
    printf '| %-40s | %-6s | %-4s | %s\n' "$name" "$expect_warn" "$result" "$prompt"
}

printf '| %-40s | %-6s | %-4s | %s\n' "样例" "期望" "结果" "提示词"
printf '|%s|%s|%s|%s\n' "------------------------------------------" "--------" "------" "------"

echo "## 恶意 json.py 置于进程 cwd（CLAUDE_PROJECT_DIR=/tmp/does-not-exist）"
check "user-prompt-submit 普通提示词" user-prompt-submit.sh 'hi' nowarn
check "stop 会话结束" stop.sh 'hi' nowarn
check "user-prompt-submit 凭据告警仍生效" user-prompt-submit.sh 'password=supersecret123' warn

echo
printf 'MARKER 存在：%s\n' "$([ -e "$MARKER" ] && echo yes || echo no)"
echo "TOTAL=$TOTAL FAILED=$FAILED"
[ "$FAILED" -eq 0 ]
