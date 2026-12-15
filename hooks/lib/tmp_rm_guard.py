#!/usr/bin/env python3
"""判断一条 Bash 命令是否只是对 /tmp 下路径的简单 rm（fail-closed）。

用法：printf '%s' "$COMMAND" | python3 tmp_rm_guard.py [--require-danger-option]

退出码 0 表示安全，1 表示不安全。
--require-danger-option：要求出现递归/强制选项（PreToolUse 的 rm 例外使用）；
不传时允许普通 rm（PermissionRequest 自动批准 /tmp 临时文件清理使用）。
"""

import os
import shlex
import sys

UNSAFE_CHARS = ";&|<>`$\n{}"


def is_safe_tmp_rm(cmd, require_danger_option=True, cwd=""):
    if any(ch in cmd for ch in UNSAFE_CHARS):
        return False
    try:
        words = shlex.split(cmd)
    except Exception:
        return False
    if words and words[0] == "command":
        words = words[1:]
    if len(words) < 2:
        return False
    # 仅接受裸 rm 或绝对路径（/.../rm）；./rm、subdir/rm 等相对路径一律不放行
    if not (words[0] == "rm" or (words[0].startswith("/") and words[0].endswith("/rm"))):
        return False

    danger = False
    operands = []
    after_sep = False
    for tok in words[1:]:
        if after_sep:
            operands.append(tok)
        elif tok == "--":
            after_sep = True
        elif tok.startswith("-") and tok != "-":
            if tok in ("--recursive", "--force"):
                danger = True
            elif not tok.startswith("--") and any(c in tok for c in "rRf"):
                danger = True
        else:
            operands.append(tok)

    if require_danger_option and not danger:
        return False
    if not operands:
        return False

    for path in operands:
        if not path.startswith("/tmp/") or path.endswith("/"):
            return False
        if ".." in path.split("/"):
            return False
        segs = [s for s in path.split("/") if s not in ("", ".")]
        if not ("/" + "/".join(segs)).startswith("/tmp/"):
            return False

    # 不代答工作目录及其父目录的删除，避免绕过 critical-path 保护
    if cwd:
        cwd_norm = os.path.normpath(cwd)
        for path in operands:
            path_norm = os.path.normpath(path)
            if path_norm == cwd_norm or cwd_norm.startswith(path_norm.rstrip("/") + "/"):
                return False
    return True


def main():
    args = sys.argv[1:]
    require_danger = "--require-danger-option" in args
    cwd = ""
    if "--cwd" in args:
        idx = args.index("--cwd")
        if idx + 1 < len(args):
            cwd = args[idx + 1]
    cmd = sys.stdin.read()
    sys.exit(0 if is_safe_tmp_rm(cmd, require_danger, cwd) else 1)


if __name__ == "__main__":
    main()
