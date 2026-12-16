#!/usr/bin/python3
"""Reviewed one-time expansion of the existing isolated Hermes image pilot.
No Cloudflare flag changes. On failure restore the working pilot.
Run from a reviewed root-owned copy, not a user-writable directory.
"""
import fcntl, hashlib, ipaddress, json, os, pwd, socket, ssl, stat, subprocess, tempfile, time
from pathlib import Path

FIXTURES = [["httpbin.org","3.221.253.123","/image/png"],["www.gstatic.com","142.251.150.120","/images/branding/googlelogo/1x/googlelogo_color_74x24dp.png"],["github.githubassets.com","185.199.108.215","/favicons/favicon.png"],["www.paypalobjects.com","151.101.131.1","/devdoc/log-in-with-paypal-button.png"],["a0.awsstatic.com","18.245.124.109","/libra-css/images/logos/aws_logo_smile_179x109.png"],["cdn-dynmedia-1.microsoft.com","23.219.89.132","/is/image/microsoftcorp/microsoft%20logo-1?scl=1&fmt=png-alpha"],["res.cdn.office.net","23.211.246.234","/files/fabric-cdn-prod_20251117.001/assets/brand-icons/product/png/word_48x3.png"],["st1.zoom.us","170.114.45.1","/homepage/publish/assets/img/aic-testimonial-logo.png"],["static.licdn.com","104.18.33.206","/scds/common/u/images/logos/linkedin/logo-in-win8-tile-144_v1.png"],["www.apple.com","104.69.121.84","/ac/structured-data/images/knowledge_graph_logo.png"],["static.oracle.com","104.18.16.231","/cdn/apex/24.2.3/app_ui/img/icons/apex-edit-pencil.png"],["cfl.dropboxstatic.com","104.16.100.29","/static/images/logo_catalog/dropbox_webclip_152_m1.png"]]
CFG = Path("/etc/relnets-mail-image")
DROP = Path("/etc/systemd/system/relnets-mail-image@.service.d/10-pilot.conf")
SOCKET = "relnets-mail-image.socket"
FW = "relnets-mail-image-firewall.service"
CODE = {
    "/usr/local/lib/relnets-mail-image/engine.py":"3c2902be5103d9fc02346403a029dd67d236e52a377b398a0b06ddbbe25021b8",
    "/usr/local/lib/relnets-mail-image/image_worker.py":"13239603de694bebd03bc048937449ae107bcd696bff63127af98510251da81d",
    "/etc/systemd/system/relnets-mail-image@.service":"40295040080fcfa13d45ddcf989f00af5f6e5a1a2516ee49a8b8eba9b1e654c8",
}
def run(*args, timeout=30):
    return subprocess.run(args, check=True, timeout=timeout, text=True, stdout=subprocess.PIPE).stdout.strip()
def check(condition, message):
    if not condition: raise RuntimeError(message)
def trusted(path):
    st=path.lstat()
    check(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_mode&0o022==0,"Unexpected owner/mode: "+str(path))
def atomic(path, data):
    fd, name=tempfile.mkstemp(prefix=".relnets-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(data); f.flush(); os.fsync(f.fileno())
        os.chmod(name,0o644); os.replace(name,path)
    finally:
        if os.path.exists(name): os.unlink(name)
def idle():
    deadline=time.monotonic()+10
    while time.monotonic()<deadline:
        if run("systemctl","show",SOCKET,"-p","NConnections","--value")=="0":return
        time.sleep(.15)
    raise RuntimeError("Socket busy")
def is_public_v4(value):
    try:
        addr=ipaddress.ip_address(value)
        return addr.version==4 and addr.is_global and not addr.is_multicast and not addr.is_reserved
    except ValueError:
        return False

def verify_pin(host,ip):
    route=json.loads(run("ip","-j","-4","route","get",ip))[0]
    check(route.get("dev")=="eno1" and route.get("gateway")=="192.168.3.1" and route.get("type","unicast")=="unicast","Unexpected route: "+host)
    with socket.create_connection((ip,443),timeout=5) as raw:
        with ssl.create_default_context().wrap_socket(raw,server_hostname=host):pass

def select_pin(host,previous,resolver=None,validator=None):
    # Resolve only the fixed catalog during the explicit administrator operation.
    # No DNS lookup or pin replacement in the running image service.
    resolver=resolver or socket.getaddrinfo
    validator=validator or verify_pin
    answers={r[4][0] for r in resolver(host,443,socket.AF_INET,socket.SOCK_STREAM)}
    check(0<len(answers)<=32 and all(is_public_v4(a) for a in answers),"Unsafe or empty DNS answers: "+host)
    ordered=sorted(answers,key=lambda a:(a!=previous,ipaddress.ip_address(a)))
    # Keep the previously reviewed address if still valid, otherwise choose
    # one current address. A failed route or TLS verification never grants access.
    for ip in ordered[:4]:
        try:
            validator(host,ip)
        except (OSError,RuntimeError,subprocess.SubprocessError,ValueError):
            continue
        print("DNS/TLS/route OK:",host,ip,("(unchanged)" if ip==previous else "(updated pin)"),flush=True)
        return ip
    raise RuntimeError("No validated public TLS pin: "+host)

# All images are decoded only by the existing dedicated UID service.
SOCKET_TEST = r'''
import socket,sys
b=sys.argv[1].encode()
with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
    s.settimeout(20);s.connect("/run/relnets-mail-image.sock")
    s.sendall(len(b).to_bytes(4,"big")+b)
    with s.makefile("rb") as f:
        header=f.read(4);assert len(header)==4
        size=int.from_bytes(header,"big");assert 0<=size<=2097152
        out=f.read(size);assert len(out)==size
assert (not out if sys.argv[2]=="deny" else len(out)>=24 and out.startswith(b"\x89PNG\r\n\x1a\n"))
print(len(out))
'''
# The existing private environment is edited only under its owner, not read
# or exposed by the privileged installer. Preserve the original mode and token.
ENGINE_UPDATE = r'''
import os,sys,stat,tempfile,subprocess,http.client,json,time
from pathlib import Path
p=Path.home()/".config/relnets-mail-engine/engine.env"
st=p.lstat();assert stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_mode&0o077==0
old=p.read_bytes()
lines=old.decode().splitlines()
assert "MAIL_IMAGE_EGRESS_VERIFIED=true" in lines
assert "MAIL_IMAGE_HOST_ALLOWLIST=httpbin.org" in lines
token=dict(x.split("=",1) for x in lines if "=" in x and not x.startswith("#"))["MAIL_ENGINE_TOKEN"]
def write(data):
    fd,n=tempfile.mkstemp(prefix=".engine-env-",dir=p.parent)
    with os.fdopen(fd,"wb") as f:f.write(data);f.flush();os.fsync(f.fileno())
    os.chmod(n,0o600);os.replace(n,p)
def restart():
    env=dict(os.environ,XDG_RUNTIME_DIR="/run/user/"+str(os.getuid()),DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/"+str(os.getuid())+"/bus")
    subprocess.run(["systemctl","--user","restart","relnets-mail-engine.service"],env=env,check=True,timeout=25)
def req(path,body):
    c=http.client.HTTPConnection("127.0.0.1",18781,timeout=22)
    try:
        c.request("POST",path,body,headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
        r=c.getresponse();return r.status,r.read(2097153)
    finally:c.close()
def idle():
    deadline=time.monotonic()+8
    while time.monotonic()<deadline:
        if subprocess.check_output(["systemctl","show","relnets-mail-image.socket","-p","NConnections","--value"],text=True,timeout=2).strip()=="0":return
        time.sleep(.1)
    raise RuntimeError("socket busy")
# Backup remains owned and readable only by relnets.
fd,bak=tempfile.mkstemp(prefix="engine.env.before-expansion.",dir=p.parent)
with os.fdopen(fd,"wb") as f:f.write(old)
try:
    write(("\n".join(x for x in lines if not x.startswith("MAIL_IMAGE_HOST_ALLOWLIST="))+"\nMAIL_IMAGE_HOST_ALLOWLIST="+sys.argv[1]+"\n").encode())
    restart()
    for i in range(10):
        try:
            status,body=req("/v1/health",b"{}");break
        except OSError:time.sleep(.4)
    else:raise RuntimeError("engine unavailable")
    assert status==200 and json.loads(body)["ok"] is True
    idle()
    status,body=req("/v1/image",json.dumps({"url":"https://static.oracle.com/cdn/apex/24.2.3/app_ui/img/icons/apex-edit-pencil.png"}).encode())
    assert status==200 and 24<=len(body)<=2097152 and body.startswith(b"\x89PNG\r\n\x1a\n")
    idle()
    assert req("/v1/image",b'{"url":"https://images.example.test/logo.png"}')[0]==422
    print("Authenticated engine: health, Oracle image and denial OK")
except BaseException:
    write(old);restart();raise
'''
def main():
    check(os.getuid()==0 and socket.gethostname()=="codex-node","Requires authorized Hermes administrator")
    check(len(FIXTURES)==12 and len({x[0] for x in FIXTURES})==12,"Invalid catalog")
    with open("/run/lock/relnets-mail-image-expansion.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        for name,digest in CODE.items():
            p=Path(name);trusted(p);check(hashlib.sha256(p.read_bytes()).hexdigest()==digest,"Installed code changed: "+name)
        files=[CFG/"pins.json",CFG/"egress.nft",DROP]
        for p in files:trusted(p)
        check(json.loads(files[0].read_bytes())=={"httpbin.org":"3.221.253.123"},"Expected pilot-only configuration")
        check(run("systemctl","is-active",SOCKET,FW)=="active\nactive","Pilot not active")
        run("nft","list","table","inet","relnets_mail_image")
        uid=pwd.getpwnam("relnets-image").pw_uid
        check(uid==997,"Unexpected image UID")
        pins={host:select_pin(host,ip) for host,ip,_ in FIXTURES}
        ips=sorted(set(pins.values()))
        data=("add table inet relnets_mail_image\nflush table inet relnets_mail_image\n"
              "table inet relnets_mail_image {\n set approved_v4 { type ipv4_addr; elements = { "+", ".join(ips)+" } }\n"
              " chain output { type filter hook output priority 10; policy accept;\n"
              f'  meta skuid {uid} oifname "eno1" ip daddr @approved_v4 tcp dport 443 counter accept\n'
              f"  meta skuid {uid} counter drop\n }}\n}}\n").encode()
        backup=Path(tempfile.mkdtemp(prefix="relnets-image-expansion.",dir="/root"))
        old={p:p.read_bytes() for p in files}
        for i,p in enumerate(files):(backup/str(i)).write_bytes(old[p])
        idle()
        try:
            run("systemctl","stop",SOCKET)
            idle()
            atomic(files[0],(json.dumps(pins)+"\n").encode())
            atomic(files[1],data)
            atomic(DROP,("[Service]\n"+"".join("IPAddressAllow="+ip+"/32\n" for ip in ips)).encode())
            run("nft","-c","-f",str(files[1]))
            run("nft","-f",str(files[1]))
            run("systemctl","daemon-reload")
            run("systemd-analyze","verify","/etc/systemd/system/relnets-mail-image.socket","/etc/systemd/system/relnets-mail-image@.service")
            run("systemctl","start",SOCKET)
            for h,ip,path in FIXTURES:
                idle()
                n=run("runuser","-u","relnets","--","/usr/bin/python3","-I","-c",SOCKET_TEST,"https://"+h+path,"allow",timeout=25)
                idle()
                print("Isolated PNG OK:",h,n,"bytes",flush=True)
            for url in ("https://127.0.0.1/a","https://images.example.test/logo.png","http://httpbin.org/image/png","https://httpbin.org:8443/image/png"):
                idle()
                run("runuser","-u","relnets","--","/usr/bin/python3","-I","-c",SOCKET_TEST,url,"deny",timeout=25)
                idle()
            print("Denied hosts and ports: OK",flush=True)
            # Retest the UID firewall with a live loopback listener and non-443.
            test=r"""import socket,sys
try:s=socket.create_connection((sys.argv[1],int(sys.argv[2])),timeout=1)
except OSError:sys.exit(0)
else:s.close();sys.exit(1)"""
            with socket.socket() as listener:
                listener.bind(("127.0.0.1",0));listener.listen(2)
                run("runuser","-u","relnets-image","--","/usr/bin/python3","-I","-c",test,"127.0.0.1",str(listener.getsockname()[1]),timeout=5)
            run("runuser","-u","relnets-image","--","/usr/bin/python3","-I","-c",test,ips[0],"80",timeout=5)
            print("Dedicated UID firewall: loopback and non-443 denied",flush=True)
            print(run("nft","list","table","inet","relnets_mail_image"))
            print(run("runuser","-u","relnets","--","/usr/bin/python3","-I","-c",ENGINE_UPDATE,",".join(pins),timeout=85))
        except BaseException:
            try:
                run("systemctl","stop",SOCKET)
                for p in files:atomic(p,old[p])
                run("nft","-f",str(files[1]))
                run("systemctl","daemon-reload")
                run("systemctl","start",SOCKET)
                print("Original pilot restored; backups:",backup,flush=True)
            except BaseException:
                subprocess.run(["systemctl","stop",SOCKET],check=False)
                print("Rollback incomplete; socket stopped. Backups:",backup,flush=True)
            raise
        print("12 hosts including pilot verified. Cloudflare user-mail flag unchanged. Backups:",backup)
if __name__=="__main__":main()
