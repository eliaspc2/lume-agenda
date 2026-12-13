#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
export GIT_TERMINAL_PROMPT=0 GH_PROMPT_DISABLED=1

calendars=(':(glob)data/courses/*/calendar.json' ':(glob)data/groups/*/calendar.json')
remote=https://github.com/eliaspc2/lume-agenda.git
message='Sync Lume Agenda calendars'
tracking=refs/remotes/origin/main

fail() { printf '%s\n' "$*" >&2; exit 1; }

exec 9>"$(git rev-parse --git-path lume-calendar-sync.lock)"
flock -n 9 || exit 0

[[ $(git symbolic-ref --quiet HEAD) == refs/heads/main ]] || fail 'Calendar sync requires main.'
for operation in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-merge rebase-apply; do
  [[ ! -e $(git rev-parse --git-path "$operation") ]] || fail 'Calendar sync paused during a Git operation.'
done
git diff --cached --quiet || fail 'Calendar sync paused while there are staged changes.'
[[ $(git remote get-url --push --all origin) == "$remote" ]] || fail 'Unexpected GitHub destination.'

changes=$(git status --porcelain --untracked-files=all -- "${calendars[@]}")
head=$(git rev-parse HEAD)
if [[ -z $changes && $head == "$(git rev-parse --verify "$tracking")" ]]; then
  exit 0
fi

[[ $(gh repo view "$remote" --json isPrivate --jq .isPrivate) == true ]] || fail 'Could not verify that the GitHub repository is private.'
git fetch --no-tags origin refs/heads/main:"$tracking"
git merge-base --is-ancestor "$tracking" "$head" || fail 'Calendar sync paused: local main is behind or diverged.'

while IFS= read -r subject; do
  [[ $subject == "$message" ]] || fail 'Calendar sync paused: main has other unpublished commits.'
done < <(git log --format=%s "$tracking..$head")
[[ -z $(git rev-list --merges "$tracking..$head") ]] || fail 'Calendar sync paused: main has an unpublished merge.'
[[ -z $(git log --format= --name-only "$tracking..$head" -- . \
  ':(exclude,glob)data/courses/*/calendar.json' ':(exclude,glob)data/groups/*/calendar.json') ]] \
  || fail 'Calendar sync paused: an unpublished commit includes other files.'

if [[ -n $changes ]]; then
  git add --intent-to-add -- "${calendars[@]}"
  git commit --only -m "$message" -- "${calendars[@]}"
  head=$(git rev-parse HEAD)
fi

if [[ $head != "$(git rev-parse "$tracking")" ]]; then
  git push origin "$head:refs/heads/main"
fi
