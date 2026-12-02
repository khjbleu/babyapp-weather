#!/usr/bin/env bash
# data 브랜치(공개 데이터)를 site/ 로. 없으면 새로 만든다.
set -euo pipefail
url="https://x-access-token:${TOKEN}@github.com/${GITHUB_REPOSITORY}"
if git ls-remote --exit-code --heads "$url" data >/dev/null 2>&1; then
  git clone --quiet --depth 1 --branch data "$url" site
else
  mkdir -p site
  git -C site init --quiet -b data
  git -C site remote add origin "$url"
fi
