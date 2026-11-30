#!/usr/bin/env sh
set -eu

OS="$(uname -s)"

case "$OS" in
  Darwin)
    ./node_modules/.bin/tauri build --bundles app

    if [ -d "target/release/bundle/macos/aikido.app" ]; then
      APP_PATH="target/release/bundle/macos/aikido.app"
    elif [ -d "src-tauri/target/release/bundle/macos/aikido.app" ]; then
      APP_PATH="src-tauri/target/release/bundle/macos/aikido.app"
    else
      echo "error: aikido.app not found in target/release/bundle/macos or src-tauri/target/release/bundle/macos" >&2
      exit 1
    fi

    if [ -w "/Applications" ]; then
      DEST="/Applications"
    else
      DEST="$HOME/Applications"
      mkdir -p "$DEST"
    fi

    rm -rf "$DEST/aikido.app"
    cp -R "$APP_PATH" "$DEST/aikido.app"
    echo "installed $DEST/aikido.app"
    ;;

  Linux)
    ./node_modules/.bin/tauri build --no-bundle

    if [ -f "target/release/aikido" ]; then
      BIN_PATH="target/release/aikido"
    elif [ -f "src-tauri/target/release/aikido" ]; then
      BIN_PATH="src-tauri/target/release/aikido"
    else
      echo "error: aikido binary not found in target/release or src-tauri/target/release" >&2
      exit 1
    fi

    mkdir -p "$HOME/.local/bin" "$HOME/.local/share/icons/hicolor/256x256/apps" "$HOME/.local/share/applications"
    install -Dm755 "$BIN_PATH" "$HOME/.local/bin/aikido"
    install -Dm644 "src-tauri/icons/128x128@2x.png" "$HOME/.local/share/icons/hicolor/256x256/apps/aikido.png"

    cat > "$HOME/.local/share/applications/aikido.desktop" <<EOF
[Desktop Entry]
Name=aikido
Exec=$HOME/.local/bin/aikido
Icon=aikido
Type=Application
Categories=Game;
EOF

    echo "installed $HOME/.local/bin/aikido"
    echo "installed $HOME/.local/share/icons/hicolor/256x256/apps/aikido.png"
    echo "installed $HOME/.local/share/applications/aikido.desktop"
    ;;

  *)
    echo "error: unsupported OS: $OS" >&2
    exit 1
    ;;
esac
