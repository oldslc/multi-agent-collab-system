#!/bin/bash
# claude-wrapper.sh - 用timeout防止Claude CLI卡住
# 用法: claude-wrapper.sh "prompt text" max-turns

PROMPT="$1"
MAX_TURNS="${2:-10}"
TIMEOUT_SEC=90

# 用timeout命令限制执行时间
timeout $TIMEOUT_SEC claude -p "$PROMPT" --output-format json --max-turns $MAX_TURNS 2>/dev/null
EXIT_CODE=$?

# timeout返回124表示超时
if [ $EXIT_CODE -eq 124 ]; then
    echo '{"type":"result","subtype":"timeout","is_error":true,"result":"Claude CLI timed out after '$TIMEOUT_SEC' seconds"}'
    exit 0
fi

exit $EXIT_CODE
