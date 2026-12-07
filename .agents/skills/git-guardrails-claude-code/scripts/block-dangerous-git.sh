#!/bin/bash

# Fails closed: a command that cannot be read is a command that cannot be allowed.
set -o pipefail
INPUT=$(cat)
if ! COMMAND=$(jq -er '.tool_input.command | strings' <<<"$INPUT"); then
  echo "BLOCKED: could not read the command from the hook input (is jq installed?)." >&2
  exit 2
fi

# The words as the shell hands them over: quotes and backslashes removed (`git "push"` is
# a push), and a blank or separator inside them turned into `_`, so it stays one word.
UNQUOTE='{
  out = ""; quote = ""
  for (i = 1; i <= length($0); i++) {
    c = substr($0, i, 1)
    if (quote == "" && (c == "\"" || c == "\047")) { quote = c; continue }
    if (c == quote) { quote = ""; continue }
    if (c == "\\" && quote != "\047") {
      c = substr($0, ++i, 1)
      if (c == " " || c == "\t") c = "_"
    } else if (quote != "" && index(" \t;&|", c)) c = "_"
    out = out c
  }
  print out
}'

# The command as git reads it: continued lines joined, then both as written (what a nested
# `bash -c "..."` runs) and unquoted. Blanks are collapsed and the global options before
# the subcommand dropped (`git -C dir push`).
WORD="(\"[^\"]*\"|'[^']*'|[^ \"';&|]+)"
OPTION="(-C|-c|--git-dir|--work-tree|--namespace|--config-env) $WORD|-[pP]|--[a-z-]+(=$WORD)?"
if ! JOINED=$(sed -e ':join' -e '/\\$/{N;s/\\\n/ /;b join' -e '}' <<<"$COMMAND") ||
  ! UNQUOTED=$(awk "$UNQUOTE" <<<"$JOINED") ||
  ! NORMALIZED=$(printf '%s\n' "$JOINED" "$UNQUOTED" |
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
  # Not a pipe: `grep -q` leaving early would break it and let the command through.
  if grep -qE -- "$pattern" <<<"$NORMALIZED"; then
    echo "BLOCKED: '$COMMAND' matches dangerous pattern '$pattern'. The user has prevented you from doing this." >&2
    exit 2
  fi
done

exit 0
