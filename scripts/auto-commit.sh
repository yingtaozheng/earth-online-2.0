#!/usr/bin/env bash
# Commit every change in the repo, then try to push to GitHub.
#
# Runs automatically at the end of every Claude Code turn (Stop hook in
# .claude/settings.json) and manually via `npm run save`.
# It never fails loudly: a hook must not block the session, so problems are
# reported as a message instead of an error exit.

set -u
cd "$(dirname "$0")/.." || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0

say() {
  # Stop hooks show `systemMessage` to the user; plain stdout is fine for `npm run save`.
  if [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
    printf '{"systemMessage": "%s"}\n' "$1"
  else
    echo "$1"
  fi
}

# Work reaches main only through pull requests, so never commit or push there.
branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
if [ -z "$branch" ] || [ "$branch" = main ] || [ "$branch" = master ]; then
  if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
    say "Not auto-committing on ${branch:-a detached HEAD}: changes go on a branch and reach main through a pull request."
  fi
  exit 0
fi

git add -A 2>/dev/null
if git diff --cached --quiet; then
  exit 0
fi

# This is the safety net. Claude is asked (CLAUDE.md) to commit with a real
# message before a turn ends; when that happened there is nothing left to do here.
# The fallback subject at least names what was touched.
count=$(git diff --cached --name-only | wc -l | tr -d ' ')
names=$(git diff --cached --name-only | xargs -n1 basename | sed 's/\.[^.]*$//' | awk '!seen[$0]++' | head -4 | paste -sd ',' - | sed 's/,/, /g')
subject="Update $names"
[ "$count" -gt 4 ] && subject="$subject and $((count - 4)) more"

if [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
  git commit -q -m "$subject" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" || { say "Auto-commit failed."; exit 0; }
else
  git commit -q -m "$subject" || { say "Auto-commit failed."; exit 0; }
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  say "Auto-committed $count file(s). No 'origin' remote, so nothing was pushed."
  exit 0
fi

# BatchMode stops SSH from waiting for a password prompt nobody can answer.
if GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes -o ConnectTimeout=10}" \
  timeout 60 git push -q -u origin HEAD >/dev/null 2>&1; then
  say "Auto-committed $count file(s) and pushed to GitHub."
else
  say "Auto-committed $count file(s). Push to GitHub failed — run 'git push' to see why."
fi
exit 0
