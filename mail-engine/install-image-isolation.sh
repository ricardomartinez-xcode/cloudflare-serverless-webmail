#!/bin/sh
# Initial installation only. Deliberately installs an empty destination allowlist.
# Run by an authorized Hermes administrator after reviewing the release.
set -eu
[ "$(id -u)" = 0 ] || { echo "Root authorization required." >&2; exit 1; }
cd "$(dirname "$0")"
[ "$(hostname)" = codex-node ] || { echo "This installer targets Hermes (codex-node)." >&2; exit 1; }
getent group relnets >/dev/null
for path in /etc/relnets-mail-image /usr/local/lib/relnets-mail-image /etc/systemd/system/relnets-mail-image.socket /etc/systemd/system/relnets-mail-image@.service /etc/systemd/system/relnets-mail-image-firewall.service; do
  [ ! -e "$path" ] || { echo "Existing installation: review manually, not overwritten." >&2; exit 1; }
done
if getent passwd relnets-image >/dev/null || getent group relnets-image >/dev/null; then
  echo "Existing image service identity: review manually." >&2; exit 1
fi
if nft list table inet relnets_mail_image >/dev/null 2>&1; then
  echo "Existing image firewall table: review manually." >&2; exit 1
fi
/usr/bin/python3 -I -c 'from PIL import Image; print("Pillow",Image.__version__)'
# Check sources before any privileged change.
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v test_engine test_image_worker
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin relnets-image
uid="$(id -u relnets-image)"
case "$uid" in ''|*[!0-9]*) exit 1;; esac
install -d -o root -g root -m 0755 /usr/local/lib/relnets-mail-image /etc/relnets-mail-image
install -o root -g root -m 0644 engine.py image_worker.py /usr/local/lib/relnets-mail-image/
printf '{}\n' > /etc/relnets-mail-image/pins.json
chmod 0644 /etc/relnets-mail-image/pins.json
# The independent nftables table affects only the new dedicated UID.
# Initially no allowed destination. Future approved IPv4 pins are explicit
# and must be vetted for public routing and organization-owned addresses.
cat > /etc/relnets-mail-image/egress.nft <<RULES
add table inet relnets_mail_image
flush table inet relnets_mail_image
table inet relnets_mail_image {
    set approved_v4 {
        type ipv4_addr
    }
    chain output {
        type filter hook output priority 10; policy accept;
        meta skuid $uid oifname "eno1" ip daddr @approved_v4 tcp dport 443 counter accept
        meta skuid $uid counter drop
    }
}
RULES
chmod 0644 /etc/relnets-mail-image/egress.nft
nft -c -f /etc/relnets-mail-image/egress.nft
for unit in relnets-mail-image.socket relnets-mail-image@.service relnets-mail-image-firewall.service; do
    install -o root -g root -m 0644 "$unit" "/etc/systemd/system/$unit"
done
systemd-analyze verify /etc/systemd/system/relnets-mail-image.socket /etc/systemd/system/relnets-mail-image@.service /etc/systemd/system/relnets-mail-image-firewall.service
systemctl daemon-reload
# If any following check fails, leave the deny firewall in place; stop socket.
trap 'systemctl stop relnets-mail-image.socket >/dev/null 2>&1 || true; echo "Installation incomplete; socket stopped, egress remains denied." >&2' EXIT
systemctl start relnets-mail-image-firewall.service
nft list table inet relnets_mail_image
# Confirm a real listening loopback service cannot be reached by the new UID.
python3 - <<'PY'
import socket,subprocess,sys
with socket.socket() as listener:
    listener.bind(("127.0.0.1",0));listener.listen(2)
    port=listener.getsockname()[1]
    with socket.create_connection(("127.0.0.1",port),timeout=2):pass
    client,_=listener.accept();client.close()
    code="import socket,sys\ntry:\n s=socket.create_connection(('127.0.0.1',int(sys.argv[1])),timeout=1)\nexcept OSError: sys.exit(0)\nelse: s.close();sys.exit(1)"
    subprocess.run(["runuser","-u","relnets-image","--","/usr/bin/python3","-I","-c",code,str(port)],check=True,timeout=5)
    print("Dedicated UID: local TCP denied")
PY
systemctl start relnets-mail-image.socket
# A request to an unapproved host must return a zero-length response.
runuser -u relnets -- /usr/bin/python3 -I - <<'PY'
import socket
url=b"https://images.example.test/test.png"
with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
    s.settimeout(8);s.connect("/run/relnets-mail-image.sock")
    s.sendall(len(url).to_bytes(4,"big")+url)
    with s.makefile("rb") as f:
        assert f.read(4)==b"\0\0\0\0","unapproved request was not rejected"
print("Private socket: unapproved image rejected")
PY
systemctl enable relnets-mail-image.socket
trap - EXIT
echo "Installed with ALL image destinations denied. Do not enable Worker or origin flags yet."
