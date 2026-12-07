#!/bin/bash

# Fails closed: a command that cannot be read is a command that cannot be allowed.
INPUT=$(cat)
if ! COMMAND=$(printf '%s' "$INPUT" | jq -er '.tool_input.command | strings'); then
  echo "BLOCKED: could not read the command from the hook input (is jq installed?)." >&2
  exit 2
fi

# The command as git reads it: continued lines joined, blanks collapsed and the global
# options between `git` and its subcommand dropped (`git -C dir push` is a push).
WORD="(\"[^\"]*\"|'[^']*'|[^ \"';&|]+)"
OPTION="(-C|-c|--git-dir|--work-tree|--namespace|--config-env) $WORD|-[pP]|--[a-z-]+(=$WORD)?"
if ! NORMALIZED=$(printf '%s\n' "$COMMAND" |
  sed -e ':join' -e '/\\$/{N;s/\\\n/ /;b join' -e '}' |
  tr -s '[:blank:]' ' ' |
  sed -E -e ':option' -e "s/git ($OPTION) /git /" -e 't option'); then
  echo "BLOCKED: could not inspect the command." >&2
  exit 2
fi

# Any arguments of the same simple command.
ARGS="( [^;&|]*)?"
END="( |$|[;&|)\"'])"

DANGEROUS_PATTERNS=(
  "git push"
  "git reset$ARGS --hard"
  "git clean$ARGS (-[a-zA-Z]*f[a-zA-Z]*|--force)$END"
  "git branch$ARGS -[a-zA-Z]*(D|df|fd)[a-zA-Z]*$END"
  "git branch$ARGS (-d|--delete)$ARGS (-f|--force)$END"
  "git branch$ARGS (-f|--force)$ARGS (-d|--delete)$END"
  "git checkout \."
  "git checkout$ARGS \.$END"
  "git restore \."
  "git restore$ARGS (-W|--worktree)$ARGS \.$END"
  "push --force"
  "reset --hard"
)

for pattern in "${DANGEROUS_PATTERNS[@]}"; do
  if printf '%s\n' "$NORMALIZED" | grep -qE -- "$pattern"; then
    echo "BLOCKED: '$COMMAND' matches dangerous pattern '$pattern'. The user has prevented you from doing this." >&2
    exit 2
  fi
done

exit 0
