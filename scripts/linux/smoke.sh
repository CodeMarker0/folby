#!/usr/bin/env bash
# Verify the actual package in an isolated D-Bus session and X server.
set -euo pipefail
if [[ $# != 1 ]] || [[ ! -f $1 ]]; then
  echo 'Usage: bash scripts/linux/smoke.sh release/Folby_VERSION_ARCH.deb' >&2
  exit 2
fi
for tool in dpkg-deb ldd dbus-run-session xvfb-run xdotool xclip python3; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done

# Older CI jobs can keep their QIYE_SMOKE_* names. An explicit Folby value wins.
for option in BINARY CONTROL DOC DURATION HIDE_SIDEBAR IME LANGUAGE LINGER LIVE RECOVERY SCREENSHOT SETTLE; do
  prior="QIYE_SMOKE_$option"
  current="FOLBY_SMOKE_$option"
  if [[ -v $prior && ! -v $current ]]; then export "$current=${!prior}"; fi
done

export LC_ALL=C.UTF-8
stage=$(mktemp -d /tmp/qiye-smoke.XXXXXXXXXX)
trap '[[ $stage == /tmp/qiye-smoke.?????????? ]] && rm -rf -- "$stage"' EXIT
dpkg-deb --raw-extract "$1" "$stage/unpacked"
(cd "$stage/unpacked"; md5sum -c DEBIAN/md5sums)
export QIYE_BIN="$stage/unpacked/usr/bin/qiye"
ldd "$QIYE_BIN" > "$stage/links"
if grep 'not found' "$stage/links"; then exit 1; fi

export HOME="$stage/home"
export XDG_RUNTIME_DIR="$stage/run" XDG_CONFIG_HOME="$HOME/config"
export XDG_CACHE_HOME="$HOME/cache" XDG_DATA_HOME="$HOME/data" XDG_STATE_HOME="$HOME/state"
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR"
language=${FOLBY_SMOKE_LANGUAGE:-zh-CN}
case "$language" in
  zh-CN|en|ja|zh-TW|ko|de|es|fr|pt-BR|ru)
    mkdir -p "$XDG_DATA_HOME/studio.qiye.writer"
    printf '{"language":"%s"}\n' "$language" >"$XDG_DATA_HOME/studio.qiye.writer/settings.json" ;;
  system) ;;
  *) echo 'Unsupported FOLBY_SMOKE_LANGUAGE' >&2; exit 2 ;;
esac
unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY IBUS_ADDRESS IBUS_ADDRESS_FILE
if [[ ${FOLBY_SMOKE_RECOVERY:-0} != 0 ]]; then
  xvfb-run -a -s '-noreset -screen 0 1440x960x24' dbus-run-session -- python3 -B "$(dirname "$0")/recovery.py"
  exit
fi
if [[ ${FOLBY_SMOKE_IME:-0} != 0 ]]; then
  unset FCITX_CONFIG_HOME FCITX_DATA_HOME
  case "$FOLBY_SMOKE_IME" in
    1|ibus) export GTK_IM_MODULE=ibus XMODIFIERS=@im=ibus GSETTINGS_BACKEND=memory ;;
    fcitx5) export GTK_IM_MODULE=fcitx XMODIFIERS=@im=fcitx ;;
    *) echo 'FOLBY_SMOKE_IME must be ibus or fcitx5' >&2; exit 2 ;;
  esac
  if [[ -n ${FOLBY_SMOKE_DURATION:-} ]]; then
    printf 'PACKAGE %s\n' "$(sha256sum "$1" | cut -d' ' -f1)"
  fi
  xvfb-run -a -s '-noreset -screen 0 1440x960x24' dbus-run-session -- python3 -B "$(dirname "$0")/ime.py"
  exit
fi
if [[ -n ${FOLBY_SMOKE_DURATION:-} ]]; then
  echo 'FOLBY_SMOKE_DURATION requires FOLBY_SMOKE_IME=ibus or fcitx5' >&2
  exit 2
fi
export FOLBY_TEST_DIR="$(cd "$(dirname "$0")" && pwd -P)"
xvfb-run -a -s '-noreset -screen 0 1440x960x24' dbus-run-session -- bash -seu <<'CHECK'
sample="$HOME/栖页 smoke.md"
python3 -B - "$sample" <<'PY'
import os, sys
from pathlib import Path
sys.path.insert(0, os.environ["FOLBY_TEST_DIR"])
from desktop import dense_document

kind = os.getenv("FOLBY_SMOKE_DOC", "small")
intro = '\ufeff# 纸上笔记\r\n\r\nLinux smoke test\r\n'
heading = '## 云与光\r\n\r\n'
sentence = '在水上的清晨，**松树**下有一条小路。'
if kind in ('dense', 'control', 'binary'):
    raw, units = dense_document(kind == 'binary')
    if kind == 'control':
        raw = raw.replace(b'## ', b'xx ')
    print(f'Normalized length: {units} UTF-16 units')
else:
    if kind == 'long':
        intro += (heading + (sentence * 6 + '\r\n\r\n') * 15) * 200
    elif kind != 'small':
        raise SystemExit('FOLBY_SMOKE_DOC must be small, long, dense, control or binary')
    raw = intro.encode('utf-8')
Path(sys.argv[1]).write_bytes(raw)
Path.home().joinpath('original.bin').write_bytes(raw)
print(f'Fixture {kind}: {len(raw)} UTF-8 bytes')
PY
start=$(date +%s%3N)
"$QIYE_BIN" "$sample" > "$HOME/run.log" 2>&1 &
app=$!
trap 'if kill -0 "$app" 2>/dev/null; then kill "$app"; fi; cat "$HOME/run.log"' EXIT
# xdotool --sync polls only every 500 ms on Ubuntu 22.04. Use a shorter
# interval so time-to-window data is useful on machines starting in <500 ms.
window=''
deadline=$((SECONDS + 45))
while (( SECONDS < deadline )) && kill -0 "$app" 2>/dev/null; do
  window=$(xdotool search --onlyvisible --pid "$app" | head -n 1 || true)
  if [[ -n $window ]]; then break; fi
  sleep .02
done
[[ -n $window ]] || { echo 'No visible editor window' >&2; exit 1; }
echo "Launch to visible X window: $(($(date +%s%3N) - start)) ms"
xdotool windowfocus --sync "$window"
xdotool getwindowname "$window"
sleep 1
python3 - "$app" <<'PY'
from pathlib import Path
import sys
pending = [sys.argv[1]]
seen = set()
total = 0
anonymous = 0
while pending:
    pid = pending.pop()
    if pid in seen:
        continue
    seen.add(pid)
    top = Path("/proc") / pid
    try:
        for children in top.glob("task/*/children"):
            pending.extend(children.read_text().split())
        stats = (top / "smaps_rollup").read_text().splitlines()
        total += sum(int(line.split()[1]) for line in stats if line.startswith("Pss:"))
        anonymous += sum(int(line.split()[1]) for line in stats if line.startswith("Pss_Anon:"))
    except OSError:
        print("Process tree PSS unavailable")
        break
else:
    if total:
        print(f"One document, process tree PSS: {total / 1024:.1f} MiB across {len(seen)} processes")
        if anonymous:
            print(f"Of which anonymous PSS: {anonymous / 1024:.1f} MiB")
PY
if [[ ${FOLBY_SMOKE_HIDE_SIDEBAR:-0} == 1 ]]; then
  xdotool key --clearmodifiers ctrl+backslash
  sleep .25
fi
xdotool key --clearmodifiers ctrl+e
if [[ ${FOLBY_SMOKE_LIVE:-0} == 1 ]]; then
  sleep .25
  xdotool key --clearmodifiers ctrl+e
fi
sleep .4
xdotool key --clearmodifiers ctrl+End
xdotool type --delay 30 'Folby on Linux'
printf '，测试完成' | xclip -selection clipboard
xdotool key --clearmodifiers ctrl+v
sleep .15
save=$(date +%s%3N)
xdotool key --clearmodifiers ctrl+s
for _ in {1..450}; do
  if grep -q 'Folby on Linux，测试完成' "$sample"; then break; fi
  sleep .02
done
echo "Ctrl+S to observed disk change: $(($(date +%s%3N) - save)) ms"
python3 - "$sample" <<'PY'
from pathlib import Path
from sys import argv
expected = Path.home().joinpath('original.bin').read_bytes() + 'Folby on Linux，测试完成'.encode()
actual = Path(argv[1]).read_bytes()
if actual != expected:
    raise SystemExit(f'Unexpected file suffix: {actual[-96:]!r}')
print('PASS: window, file argument, typing, paste, save, BOM, CRLF')
PY
if [[ ${FOLBY_SMOKE_DOC:-small} == small ]]; then
  # WebKitGTK may expose only the async clipboard API for a native image.
  # One paste should produce exactly one Markdown link and one sibling PNG.
  png="$(dirname "$QIYE_BIN")/../share/icons/hicolor/128x128/apps/qiye.png"
  cp "$sample" "$HOME/after-text.bin"
  sleep .7
  xclip -selection clipboard -t image/png -i < "$png"
  xdotool key --clearmodifiers ctrl+v
  for _ in {1..100}; do
    if compgen -G "$HOME/assets/*.png" >/dev/null; then break; fi
    sleep .05
  done
  sleep .4
  xdotool key --clearmodifiers ctrl+s
  sleep .5
  python3 - "$sample" "$png" <<'PY'
import hashlib
import os
from pathlib import Path
from sys import argv
import re
doc = Path(argv[1])
links = re.findall(r'!\[[^\]]*\]\((assets/[^)]+\.png)\)', doc.read_text(encoding='utf-8'))
images = list((doc.parent / 'assets').glob('*.png'))
if len(links) != 1 or images != [doc.parent / links[0]]:
    raise SystemExit('Expected one relative link and one inserted PNG')
desktop = Path(os.environ['QIYE_BIN']).parents[1] / 'share/applications/qiye.desktop'
original = Path(argv[2]).read_bytes()
if 'Name=Folby' in desktop.read_text(encoding='utf-8').splitlines():
    digest = hashlib.sha256(original).hexdigest()[:24]
    if links[0] != f'assets/folby-{digest}.png':
        raise SystemExit('Expected the Folby asset name in the Markdown link')
    print('PASS: new PNG uses the Folby prefix')
if images[0].read_bytes() != original:
    raise SystemExit('The pasted image differs from the original')
PY
  xdotool key --clearmodifiers ctrl+z
  sleep .3
  xdotool key --clearmodifiers ctrl+s
  sleep .5
  cmp "$sample" "$HOME/after-text.bin"
  echo 'PASS: PNG clipboard, one link, one identical image, undo'
fi
if [[ ${FOLBY_SMOKE_LIVE:-0} != 1 ]]; then xdotool key --clearmodifiers ctrl+e; fi
sleep .4
if [[ -n ${FOLBY_SMOKE_SCREENSHOT:-} ]]; then
  python3 -c 'import os; from PIL import ImageGrab; ImageGrab.grab().save(os.environ["FOLBY_SMOKE_SCREENSHOT"])'
fi
case "${FOLBY_SMOKE_LANGUAGE:-zh-CN}" in
  zh-CN|en|ja|system) ;;
  *)
    guide=$(python3 - "$FOLBY_TEST_DIR" "$FOLBY_SMOKE_LANGUAGE" <<'PY'
import json, sys
from pathlib import Path
pack = Path(sys.argv[1]).parents[1] / 'src-tauri/locales' / (sys.argv[2] + '.json')
print(json.loads(pack.read_text('utf-8'))['写作指南.md'])
PY
)
    xdotool key --clearmodifiers F1
    for _ in {1..100}; do
      if xdotool getwindowname "$window" | grep -Fq "$guide"; then break; fi
      sleep .1
    done
    xdotool getwindowname "$window" | grep -Fq "$guide"
    echo "PASS: $FOLBY_SMOKE_LANGUAGE · $guide"
    ;;
esac
second="$HOME/第二篇 Linux.md"
printf '# 第二篇\n' > "$second"
timeout 15s "$QIYE_BIN" "$second"
for _ in {1..100}; do
  if xdotool getwindowname "$window" | grep -q '第二篇 Linux'; then
    echo 'PASS: opening a second document reuses the first window'
    exit 0
  fi
  sleep .1
done
echo 'The second document did not appear in the initial window' >&2
exit 1
CHECK
