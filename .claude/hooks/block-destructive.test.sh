#!/bin/bash
H="$(dirname "$0")/block-destructive.sh"; fail=0
run(){ jq -nc --arg c "$2" '{tool_input:{command:$c}}' | "$H" 2>/dev/null; rc=$?
  want=$([ "$1" = block ] && echo 2 || echo 0)
  if [ "$rc" != "$want" ]; then echo "FALHOU ($1, rc=$rc): $2"; fail=1; fi; }
# deve bloquear
for c in 'git push --no-verify' 'git push --no-verify -u origin claude/x' 'git push origin claude/x --no-verify' 'git push --no-veri origin x' \
 'git -c core.hooksPath=/dev/null push origin x' 'git -c "core.hookspath=/tmp/x" push' 'git config core.hooksPath /dev/null' 'git config --local core.hooksPath "/tmp/x"' 'git push --force' 'git push -f origin x' 'git push -uf origin x' 'git push origin +x' \
 'git push origin main' 'git push origin HEAD:main' 'git -C repo push origin master' 'git push origin --delete x' \
 'git push origin :x' 'git reset --hard HEAD~1' 'git clean -fd' 'git branch -D x' 'git checkout .' 'git restore .' \
 'git stash clear' 'git filter-repo --path x' 'git worktree remove --force ../w' \
 'rm -rf /' 'rm -rf ~' 'rm -rf "$HOME"' 'rm -rf .' 'rm -rf ..' 'rm -rf *' 'rm -rf .git' 'rm -rf .data' \
 'sudo rm -rf /etc' 'rm -r -f ./*' 'rm .data/api.sqlite' 'cd x && rm -rf ../..' 'rm -rf /mnt/project-files/' \
 'sqlite3 .data/api.sqlite "DROP TABLE tasks"' 'sqlite3 db "delete from tasks;"' 'psql -c "truncate users"' \
 'dropdb braid' 'docker compose -f infra/x.yml down -v' 'docker volume rm postgres-data' 'docker system prune -af' \
 'rm -rf .data/*' 'rm -rf .git/*' 'rm -rf /mnt/project-files/*' 'git restore -W .' 'git checkout -- .' 'rm -rf ./.git' 'rm -rf /tmp/repo/.git' 'git restore -- .' 'git restore --source=HEAD .' 'git restore --staged --worktree .' 'git restore --staged --work .' 'git restore --staged . && git restore -- .' 'git restore --staged .; git restore .' 'gh repo delete x' 'gh api -X DELETE repos/a/b/git/refs/heads/x' 'bash -c "git push --force"' 'git "push" -f'; do run block "$c"; done
# deve liberar
for c in 'git push -u origin claude/project-thread-1yo5o9' 'git config --get core.hooksPath' 'git config --get core.hooksPath 2>/dev/null; ls' 'git commit --no-verify -m x' 'grep -rn "core.hooksPath" scripts' \
 'git push --force-with-lease origin claude/x' \
 'git push origin claude/main-fix' 'git branch -d x' 'git status' 'git checkout -b feat' 'git restore src/a.ts' 'git restore --staged .' 'rm -rf apps/web/.gitkeep-dir' 'git restore .claude/settings.json' 'git checkout .github/workflows/ci.yml' 'git checkout -- .agents/hooks.json' \
 'rm -rf node_modules' 'rm -rf apps/web/dist .turbo' 'rm file.txt' 'rm -rf /tmp/claude-0/x' \
 'grep -rn "DROP TABLE" apps/api' 'sqlite3 .data/api.sqlite "select count(*) from tasks"' \
 'sqlite3 db "delete from tasks where id=1"' 'pnpm compose:down' 'docker compose down' 'pnpm worktree:teardown ../w' \
 'git log --oneline' 'pnpm test'; do run allow "$c"; done
[ $fail = 0 ] && echo "todos os casos passaram"
