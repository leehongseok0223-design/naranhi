#!/bin/sh
# 나란히 Mac 설치 스크립트
#
#   curl -fsSL https://leehongseok0223-design.github.io/naranhi/install.sh | sh
#
# 최신 정식 릴리스의 Mac ZIP을 내려받아 릴리스에 함께 올린 SHA-256과 대조한 뒤,
# 일치할 때만 응용 프로그램 폴더에 설치하고 엽니다. 값이 다르면 아무것도 설치하지 않습니다.


set -eu

REPO="leehongseok0223-design/naranhi"
ASSET="Naranhi-Unified-Mac.zip"
APP="naranhi.app"

say() { printf '%s\n' "$*"; }
fail() { printf '\n설치를 중단했습니다: %s\n' "$*" >&2; exit 1; }

main() {
  [ "$(uname -s)" = Darwin ] || fail "Mac에서만 실행할 수 있습니다."
  [ "$(uname -m)" = arm64 ] || fail "Apple Silicon Mac(M1 이상)이 필요합니다."
  major="$(sw_vers -productVersion | cut -d. -f1)"
  [ "$major" -ge 13 ] || fail "macOS 13 이상이 필요합니다. 현재 버전: $(sw_vers -productVersion)"

  version="${NARANHI_VERSION:-}"
  if [ -n "$version" ]; then
    base="https://github.com/$REPO/releases/download/$version"
  else
    base="https://github.com/$REPO/releases/latest/download"
  fi

  tmp="$(mktemp -d "${TMPDIR:-/tmp}/naranhi-install.XXXXXX")"
  trap 'rm -rf "$tmp"' EXIT INT TERM

  say "나란히 ${version:-최신 버전}을 내려받는 중입니다…"
  curl -fL --proto '=https' --tlsv1.2 --progress-bar -o "$tmp/$ASSET" "$base/$ASSET" \
    || fail "ZIP을 내려받지 못했습니다. 인터넷 연결을 확인하세요."

  sums=""
  for name in SHA256.txt SHA256SUMS.txt; do
    if curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp/$name" "$base/$name" 2>/dev/null; then
      sums="$tmp/$name"
      break
    fi
  done
  [ -n "$sums" ] || fail "릴리스에서 SHA-256 파일을 찾지 못했습니다."

  expected="$(awk -v f="$ASSET" '$2 == f || $2 == "*" f { print $1; exit }' "$sums")"
  [ -n "$expected" ] || fail "SHA-256 파일에 $ASSET 값이 없습니다."
  actual="$(shasum -a 256 "$tmp/$ASSET" | awk '{ print $1 }')"
  [ "$actual" = "$expected" ] || fail "SHA-256이 릴리스 값과 다릅니다. 파일을 실행하지 않았습니다."
  say "SHA-256 확인: $actual"

  ditto -x -k "$tmp/$ASSET" "$tmp/unzipped" || fail "ZIP을 풀지 못했습니다."
  [ -d "$tmp/unzipped/$APP" ] || fail "ZIP 안에서 ${APP}을 찾지 못했습니다."
  codesign --verify --strict "$tmp/unzipped/$APP" 2>/dev/null || fail "앱 서명 확인에 실패했습니다."

  # Keep a per-user installation in place instead of creating a second app.
  if [ -d "$HOME/Applications/$APP" ] && [ ! -e "/Applications/$APP" ]; then
    dest="$HOME/Applications"
  elif [ -w /Applications ]; then
    dest="/Applications"
  else
    dest="$HOME/Applications"
    mkdir -p "$dest"
  fi

  if [ -e "$dest/$APP" ] || [ -L "$dest/$APP" ]; then
    [ ! -L "$dest/$APP" ] && [ "$(plutil -extract CFBundleIdentifier raw "$dest/$APP/Contents/Info.plist" 2>/dev/null)" = "app.naranhi.unified" ] \
      || fail "설치 위치에 다른 앱이나 링크가 있습니다. 기존 항목을 그대로 두었습니다."
  fi

  if pgrep -xq NaranhiUnified; then
    say "실행 중인 나란히를 종료합니다…"
    osascript -e 'tell application id "app.naranhi.unified" to quit' >/dev/null 2>&1 || true
    attempt=0
    while pgrep -xq NaranhiUnified; do
      [ "$attempt" -lt 30 ] || fail "나란히가 아직 실행 중입니다. 작업을 저장하고 종료한 뒤 다시 시도하세요."
      attempt=$((attempt + 1))
      sleep 1
    done
  fi

  if [ -e "$dest/$APP" ]; then
    mv "$dest/$APP" "$tmp/previous.app" || fail "기존 앱을 교체하지 못했습니다."
  fi
  if ! ditto "$tmp/unzipped/$APP" "$dest/$APP"; then
    [ -e "$tmp/previous.app" ] && mv "$tmp/previous.app" "$dest/$APP"
    fail "${dest}에 설치하지 못했습니다."
  fi
  xattr -dr com.apple.quarantine "$dest/$APP" 2>/dev/null || true

  installed="$(plutil -extract CFBundleShortVersionString raw "$dest/$APP/Contents/Info.plist" 2>/dev/null || echo '?')"
  say "나란히 ${installed}을 ${dest}/${APP}에 설치했습니다. 보관함과 설정은 그대로 유지됩니다."
  if ! open "$dest/$APP"; then
    say "자동으로 열리지 않았습니다. Finder에서 ${dest}/${APP}을 열어 주세요."
  fi
}

main "$@"
