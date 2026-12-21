#!/usr/bin/env bash
# data 브랜치(공개 데이터)를 site/ 로. 없으면 새로 만든다.
# GitHub 연결이 가끔 멈춘다(2026-12-19 clone 이 300초 뒤 시간 초과): 짧게 끊고 세 번까지 다시 시도한다.
set -euo pipefail
url="https://x-access-token:${TOKEN}@github.com/${GITHUB_REPOSITORY}"
# 30초 동안 초당 1KB 도 못 받으면 끊는다.
export GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=30
# timeout 이 없는 곳(macOS 로컬)에선 시간 제한 없이 그냥 실행
command -v timeout >/dev/null || timeout() { shift; "$@"; }

for i in 1 2 3; do
  # --exit-code: 브랜치가 없으면 2, 연결 실패 등은 그 밖의 코드
  set +e
  timeout 60 git ls-remote --exit-code --heads "$url" data >/dev/null 2>&1
  code=$?
  set -e
  if [ "$code" -eq 0 ]; then
    rm -rf site
    if timeout 60 git clone --quiet --depth 1 --branch data "$url" site; then exit 0; fi
    echo "data 브랜치 받기 실패 ($i/3)"
  elif [ "$code" -eq 2 ]; then
    mkdir -p site
    git -C site init --quiet -b data
    git -C site remote add origin "$url"
    exit 0
  else
    # 연결 실패를 '브랜치 없음'으로 보면 빈 site 로 덮어쓸 수 있으니 새로 만들지 않는다.
    echo "GitHub 연결 실패 ($i/3, 코드 $code)"
  fi
  sleep $((i * 10))
done
rm -rf site
echo "data 브랜치를 받지 못했습니다."
exit 1
