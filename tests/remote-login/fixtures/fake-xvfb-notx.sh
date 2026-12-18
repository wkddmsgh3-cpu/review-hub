#!/bin/bash
# 시험용 가짜 Xvfb: 소켓 연결은 받지만 X 서버가 아니에요 → 화면 있는 브라우저 실행이 실패해야 해요
mkdir -p /tmp/.X11-unix
S=/tmp/.X11-unix/X978
rm -f "$S"
exec python3 -c '
import os, socket, sys
s = socket.socket(socket.AF_UNIX); s.bind(sys.argv[1]); s.listen(16)
os.write(3, b"978\n")
while True:
    c, _ = s.accept(); c.close()
' "$S"
