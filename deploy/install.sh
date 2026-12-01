#!/usr/bin/env bash
# Installs or updates Cincinnemi on Debian 13. Run as root from the project folder:
#   bash deploy/install.sh
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run this script as root." >&2; exit 1; }
source_dir="$(cd "$(dirname "$0")/.." && pwd)"
app_dir=/opt/cincinnemi
node_dir=/opt/cincinnemi-node

echo "==> Installing system packages"
apt-get update
apt-get install -y --no-install-recommends ffmpeg curl ca-certificates xz-utils
# Drivers for converting video on Intel and AMD graphics. The server works without them.
apt-get install -y --no-install-recommends va-driver-all vainfo ||
  echo "Graphics drivers could not be installed; video will be converted on the processor."

case "$(dpkg --print-architecture)" in
  amd64) arch=x64 ;;
  arm64) arch=arm64 ;;
  *) echo "Unsupported processor architecture." >&2; exit 1 ;;
esac

if ! "$node_dir/bin/node" -e 'process.exit(process.versions.node.startsWith("24.") ? 0 : 1)' 2>/dev/null; then
  echo "==> Installing Node.js 24"
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  base=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$base/SHASUMS256.txt" -o "$work/SHASUMS256.txt"
  archive="$(awk -v suffix="linux-$arch.tar.xz" 'index($2, suffix) { print $2; exit }' "$work/SHASUMS256.txt")"
  curl -fsSL "$base/$archive" -o "$work/$archive"
  (cd "$work" && grep " $archive\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf "$node_dir"
  mkdir -p "$node_dir"
  tar -xJf "$work/$archive" -C "$node_dir" --strip-components=1
fi
export PATH="$node_dir/bin:$PATH"

echo "==> Building the application"
build="$(mktemp -d)"
(
  cd "$source_dir"
  cp -R server web package.json package-lock.json vite.config.ts LICENSE "$build/"
)
(
  cd "$build"
  npm ci --no-audit --no-fund
  npm run build
)

systemctl stop cincinnemi 2>/dev/null || true

# Keep a copy of the database before a new version may upgrade it. The last five are kept.
data_dir=""
if [ -f /etc/cincinnemi.env ]; then
  data_dir="$(sed -n 's/^CINCINNEMI_DATA_DIR=//p' /etc/cincinnemi.env | tail -n 1)"
fi
data_dir="${data_dir:-/var/lib/cincinnemi}"
if [ -f "$data_dir/cincinnemi.db" ]; then
  backup="$data_dir/backups/$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$backup"
  cp -a "$data_dir"/cincinnemi.db* "$backup/"
  [ -f "$data_dir/secret.key" ] && cp -a "$data_dir/secret.key" "$backup/"
  chmod 700 "$data_dir/backups"
  ls -1d "$data_dir"/backups/*/ | head -n -5 | xargs -r rm -rf
  echo "==> Database backed up to $backup"
fi
rm -rf "$app_dir"
mkdir -p "$app_dir"
# The server has no runtime packages, so node_modules stays behind.
cp -R "$build/server" "$build/dist" "$build/package.json" "$build/LICENSE" "$app_dir/"
rm -rf "$build"
chmod -R u=rwX,go=rX "$app_dir"

id cincinnemi >/dev/null 2>&1 || useradd --system --home-dir /var/lib/cincinnemi --shell /usr/sbin/nologin cincinnemi

# Access to the graphics card, where there is one.
for group in render video; do
  if getent group "$group" >/dev/null; then usermod -aG "$group" cincinnemi; fi
done

if [ ! -f /etc/cincinnemi.env ]; then
  install -m 640 -g cincinnemi "$source_dir/deploy/cincinnemi.env.example" /etc/cincinnemi.env
  echo "==> Created /etc/cincinnemi.env"
fi
install -m 644 "$source_dir/deploy/cincinnemi.service" /etc/systemd/system/cincinnemi.service
systemctl daemon-reload
systemctl enable --now cincinnemi

echo
echo "Done. Edit /etc/cincinnemi.env, then run: systemctl restart cincinnemi"
echo "Your first-time setup code:  journalctl -u cincinnemi | grep 'setup code'"
