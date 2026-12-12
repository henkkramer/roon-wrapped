#!/bin/sh
set -eu
dest=${1:?Pass the destination directory}
case "$(uname -m)" in
  x86_64) arch=x86_64; sum=f88a379d561883f59d1b4b2b7a4b2c51bd4a4d29683c30cbd2093763008f41cc ;;
  aarch64) arch=aarch64; sum=b0b648fd3439cc9a8bf2921ff19542287978ef841194beffd959d5a6417eb9c7 ;;
  *) echo 'Loom supports x86_64 and aarch64 Linux.' >&2; exit 1 ;;
esac
mkdir -p "$dest"
cd "$dest"
curl -fLsS --retry 3 "https://github.com/noas-slopware/loom/releases/download/v1.0.0-beta.5/Loom-gtk-$arch.AppImage" -o Loom.AppImage
echo "$sum  Loom.AppImage" | sha256sum -c -
chmod +x Loom.AppImage
./Loom.AppImage --appimage-extract >/dev/null
