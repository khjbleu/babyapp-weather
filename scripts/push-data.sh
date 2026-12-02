#!/usr/bin/env bash
# site/ 의 바뀐 파일을 data 브랜치에 올린다. 바뀐 게 없으면 그냥 끝낸다.
set -euo pipefail
cd site
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A
if git diff --cached --quiet; then
  echo "바뀐 것 없음"
  exit 0
fi
git commit --quiet -m "$1"
for i in 1 2 3; do
  if git push --quiet origin data; then exit 0; fi
  git pull --quiet --rebase origin data || true
  sleep $((i * 5))
done
exit 1
