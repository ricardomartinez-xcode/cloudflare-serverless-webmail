#!/bin/sh
# One fixed synthetic public destination. No production flag or broad internet access.
set -eu
[ "$(id -u)" = 0 ] && [ "$(hostname)" = codex-node ] || exit 1
host=httpbin.org
ip=3.221.253.123
cfg=/etc/relnets-mail-image
worker=/usr/local/lib/relnets-mail-image
drop=/etc/systemd/system/relnets-mail-image@.service.d
uid="$(id -u relnets-image)"
case "$uid" in ''|*[!0-9]*) exit 1;; esac
test "$(cat "$cfg/pins.json")" = '{}'
test ! -e "$drop/10-pilot.conf"
test "$(sha256sum "$worker/engine.py" | cut -d' ' -f1)" = 3c2902be5103d9fc02346403a029dd67d236e52a377b398a0b06ddbbe25021b8
test "$(sha256sum "$worker/image_worker.py" | cut -d' ' -f1)" = 13239603de694bebd03bc048937449ae107bcd696bff63127af98510251da81d
test "$(sha256sum /etc/systemd/system/relnets-mail-image@.service | cut -d' ' -f1)" = 40295040080fcfa13d45ddcf989f00af5f6e5a1a2516ee49a8b8eba9b1e654c8
systemctl is-active --quiet relnets-mail-image-firewall.service
# A failed pilot deliberately stops the socket. Permit that safe state on retry.
systemctl is-enabled --quiet relnets-mail-image.socket
state="$(systemctl show relnets-mail-image.socket -p ActiveState --value)"
case "$state" in active|inactive) ;; *) echo "Unexpected socket state: $state" >&2; exit 1;; esac
test "$(systemctl show relnets-mail-image.socket -p NConnections --value)" = 0
nft list table inet relnets_mail_image >/dev/null
# Verify current DNS, route, and public address. The worker itself does not use DNS.
python3 - "$host" "$ip" <<'PY'
import ipaddress,socket,subprocess,sys,json
h,ip=sys.argv[1:]
assert ipaddress.ip_address(ip).is_global
assert ip in {r[4][0] for r in socket.getaddrinfo(h,443,socket.AF_INET,socket.SOCK_STREAM)}
route=json.loads(subprocess.check_output(["ip","-j","-4","route","get",ip]))[0]
assert route.get("dev")=="eno1" and route.get("gateway")=="192.168.3.1" and route.get("type","unicast")=="unicast"
print("Pilot pin and public default route verified")
PY
tmp="$(mktemp -d /root/relnets-image-pilot.XXXXXX)"
chmod 700 "$tmp"
cp "$cfg/egress.nft" "$cfg/pins.json" "$tmp/"
rollback() {
  rc=$?
  trap - EXIT
  if [ "$rc" -ne 0 ]; then
    systemctl stop relnets-mail-image.socket || true
    cp "$tmp/egress.nft" "$cfg/egress.nft"
    cp "$tmp/pins.json" "$cfg/pins.json"
    rm -f "$drop/10-pilot.conf"
    nft -f "$cfg/egress.nft" || true
    systemctl daemon-reload || true
    echo "Pilot failed; socket stopped, original deny policy restored. Backups: $tmp" >&2
  fi
  exit "$rc"
}
trap rollback EXIT
systemctl stop relnets-mail-image.socket
systemctl stop 'relnets-mail-image@*.service'
install -d -m 0755 "$drop"
printf '[Service]\nIPAddressAllow=%s/32\n' "$ip" > "$drop/10-pilot.conf"
printf '{"%s":"%s"}\n' "$host" "$ip" > "$cfg/pins.json"
cat > "$cfg/egress.nft" <<RULES
add table inet relnets_mail_image
flush table inet relnets_mail_image
table inet relnets_mail_image {
    set approved_v4 {
        type ipv4_addr
        elements = { $ip }
    }
    chain output {
        type filter hook output priority 10; policy accept;
        meta skuid $uid oifname "eno1" ip daddr @approved_v4 tcp dport 443 counter accept
        meta skuid $uid counter drop
    }
}
RULES
chmod 644 "$drop/10-pilot.conf" "$cfg/pins.json" "$cfg/egress.nft"
nft -c -f "$cfg/egress.nft"
nft -f "$cfg/egress.nft"
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/relnets-mail-image.socket /etc/systemd/system/relnets-mail-image@.service
# Confirm the UID cannot reach a real local listener or the approved IP on port 80.
python3 - "$ip" <<'PY'
import socket,subprocess,sys
ip=sys.argv[1]
code="import socket,sys\ntry:\n s=socket.create_connection((sys.argv[1],int(sys.argv[2])),timeout=1)\nexcept OSError: sys.exit(0)\nelse: s.close();sys.exit(1)"
with socket.socket() as listener:
    listener.bind(("127.0.0.1",0));listener.listen(2)
    port=listener.getsockname()[1]
    with socket.create_connection(("127.0.0.1",port),timeout=2):pass
    c,_=listener.accept();c.close()
    for target,p in [("127.0.0.1",port),(ip,80)]:
        subprocess.run(["runuser","-u","relnets-image","--","/usr/bin/python3","-I","-c",code,target,str(p)],check=True,timeout=5)
print("Dedicated UID: local TCP and non-443 access denied")
PY
systemctl start relnets-mail-image.socket
runuser -u relnets -- /usr/bin/python3 -I - <<'PY'
import socket,hashlib,subprocess,time
def wait_idle():
    # Accept=yes retains the connection slot until systemd reaps its service.
    # Receiving a complete response does not itself release MaxConnections=1.
    deadline=time.monotonic()+8
    while time.monotonic()<deadline:
        result=subprocess.check_output(["systemctl","show","relnets-mail-image.socket",
                                        "-p","NConnections","--value"],text=True,timeout=2).strip()
        if result=="0":return
        time.sleep(.1)
    raise RuntimeError("Image worker did not release its single connection slot")
def req(url):
    wait_idle()
    b=url.encode()
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
        s.settimeout(20);s.connect("/run/relnets-mail-image.sock");s.sendall(len(b).to_bytes(4,"big")+b)
        with s.makefile("rb") as f:
            head=f.read(4);assert len(head)==4
            n=int.from_bytes(head,"big");assert 0<=n<=2097152
            out=f.read(n);assert len(out)==n
    wait_idle()
    return out
for bad in ["https://images.example.test/test.png","https://127.0.0.1/test.png","http://httpbin.org/image/png","https://httpbin.org:8443/image/png"]:
    assert req(bad)==b"", "Unapproved destination not rejected"
out=req("https://httpbin.org/image/png")
assert out.startswith(b"\x89PNG\r\n\x1a\n")
print("Isolated image pilot:",len(out),"bytes; sha256",hashlib.sha256(out).hexdigest())
print("All sequential test connections released their single service slot.")
PY
nft list table inet relnets_mail_image
# Update the existing unprivileged engine only after the isolated socket passes.
# Access existing private config only as relnets, never echo tokens or URLs.
runuser -u relnets -- /usr/bin/python3 -I - <<'PY'
from pathlib import Path
import os,shutil,tempfile,subprocess,http.client,json,time
home=Path("/home/relnets")
d=home/".local/share/relnets-mail-engine"
p=d/"engine.py"
e=home/".config/relnets-mail-engine/engine.env"
source=Path("/usr/local/lib/relnets-mail-image/engine.py")
old=p.read_bytes();oldenv=e.read_bytes()
def write(path,data):
    fd,n=tempfile.mkstemp(prefix=path.name+".",dir=path.parent)
    with os.fdopen(fd,"wb") as f:f.write(data);f.flush();os.fsync(f.fileno())
    os.chmod(n,0o600);os.replace(n,path)
def service():
    env=dict(os.environ,XDG_RUNTIME_DIR="/run/user/1006",DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/1006/bus")
    subprocess.run(["systemctl","--user","restart","relnets-mail-engine.service"],env=env,check=True,timeout=25)
def request(path,data,token):
    c=http.client.HTTPConnection("127.0.0.1",18781,timeout=22)
    try:
        c.request("POST",path,body=data,headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
        r=c.getresponse();body=r.read(2097153)
        return r.status,body
    finally:c.close()
token=dict(x.split("=",1) for x in oldenv.decode().splitlines() if "=" in x and not x.startswith("#"))["MAIL_ENGINE_TOKEN"]
lines=[x for x in oldenv.decode().splitlines() if not x.startswith(("MAIL_IMAGE_EGRESS_VERIFIED=","MAIL_IMAGE_HOST_ALLOWLIST="))]
try:
    write(p,source.read_bytes())
    write(e,("\n".join(lines+["MAIL_IMAGE_EGRESS_VERIFIED=true","MAIL_IMAGE_HOST_ALLOWLIST=httpbin.org"])+"\n").encode())
    service()
    for _ in range(10):
        try:
            status,body=request("/v1/health",b"{}",token);break
        except OSError:time.sleep(.4)
    else:raise RuntimeError("engine unavailable")
    assert status==200 and json.loads(body)["ok"] is True
    status,png=request("/v1/image",b'{"url":"https://httpbin.org/image/png"}',token)
    assert status==200 and len(png)<=2097152 and png.startswith(b"\x89PNG\r\n\x1a\n")
    assert request("/v1/image",b'{"url":"https://images.example.test/test.png"}',token)[0]==422
    print("Authenticated local image route verified; other hosts rejected.")
except BaseException:
    write(p,old);write(e,oldenv);service();raise
PY
trap - EXIT
echo "Pilot complete. Only httpbin.org is approved; Worker user-mail feature remains OFF. Backups: $tmp"
