#!/bin/bash
# 시험용 가짜 Xvfb: 준비됐다고 번호만 알리고 실제로는 연결을 받지 않아요 (죽은 Xvfb 가 남긴 소켓 상황)
echo 977 >&3
exec sleep 60
