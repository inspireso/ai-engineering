#!/usr/bin/env python3
"""判断一条 Bash 命令是否只是对 /tmp 下路径的简单 rm（fail-closed）。

用法：printf '%s' "$COMMAND" | python3 -I tmp_rm_guard.py [--require-danger-option] --cwd <绝对路径> [--project-dir <绝对路径>]

退出码 0 表示安全，1 表示不安全。
--require-danger-option：要求出现递归/强制选项（PreToolUse 的 rm 例外使用）；
不传时允许普通 rm（PermissionRequest 自动批准 /tmp 临时文件清理使用）。
cwd 必须是非空绝对路径，缺失或畸形时一律判为不安全。
"""

import os
import shlex
import sys

UNSAFE_CHARS = ";&|<>`$\n{}*?[]"
# 仅信任真实的 rm 可执行文件；/tmp/evil/rm 等任意绝对路径不放行
TRUSTED_RM = {os.path.realpath("/bin/rm"), os.path.realpath("/usr/bin/rm")}


def is_safe_tmp_rm(cmd, require_danger_option=True, cwd="", project_dir=""):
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
    # 仅接受裸 rm，或 realpath 后属于受信任 rm 的绝对路径
    exe = words[0]
    if exe != "rm" and not (exe.startswith("/") and os.path.realpath(exe) in TRUSTED_RM):
        return False
    if not cwd or not os.path.isabs(cwd):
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

    # /tmp 基线按真实路径解析（macOS 上 /tmp 是 /private/tmp 的符号链接）
    base = os.path.realpath("/tmp").rstrip("/")
    resolved = []
    for path in operands:
        if not path.startswith("/tmp/") or path.endswith("/"):
            return False
        if ".." in path.split("/"):
            return False
        segs = [s for s in path.split("/") if s not in ("", ".")]
        if not ("/" + "/".join(segs)).startswith("/tmp/"):
            return False
        real = os.path.realpath(path)
        # 符号链接逃逸：解析后必须严格位于 /tmp 基线之下（不等于基线本身）
        if real == base or not real.startswith(base + "/"):
            return False
        resolved.append(real)

    # 不代答 cwd、project-dir 及其父目录的删除，避免绕过 critical-path 保护
    protected = [os.path.realpath(cwd)]
    if project_dir and os.path.isabs(project_dir):
        protected.append(os.path.realpath(project_dir))
    for real in resolved:
        for keep in protected:
            if real == keep or keep.startswith(real.rstrip("/") + "/"):
                return False
    return True


def main():
    args = sys.argv[1:]
    cwd = ""
    if "--cwd" in args:
        idx = args.index("--cwd")
        if idx + 1 < len(args):
            cwd = args[idx + 1]
    project_dir = ""
    if "--project-dir" in args:
        idx = args.index("--project-dir")
        if idx + 1 < len(args):
            project_dir = args[idx + 1]
    cmd = sys.stdin.read()
    sys.exit(0 if is_safe_tmp_rm(cmd, "--require-danger-option" in args, cwd, project_dir) else 1)


if __name__ == "__main__":
    main()
