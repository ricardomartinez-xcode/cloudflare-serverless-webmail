"""Private, bounded Mail Engine. No credential, URL or content logging."""
import hashlib
import hmac
import http.client
import io
import ipaddress
import json
import os
import re
import signal
import socket
import ssl
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlsplit

from PIL import Image, ImageOps

MAX_IMAGE = 2 * 1024 * 1024
MAX_SCAN = 20 * 1024 * 1024
MAX_PIXELS = 4_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
TLS = ssl.create_default_context()
FORMATS = {"JPEG", "PNG", "WEBP", "GIF"}

class Rejected(Exception):
    pass

def public_ip(value):
    if "%" in value:
        raise Rejected("non_public_destination")
    ip = ipaddress.ip_address(value)
    # Do not accept mapped/translated addresses, scoped addresses, transition networks,
    # multicast, private, link-local, reserved or non-global addresses.
    if not ip.is_global or ip.is_multicast or ip.is_reserved or ip.is_loopback:
        raise Rejected("non_public_destination")
    if ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo or
        ip in ipaddress.ip_network("64:ff9b::/96") or
        ip in ipaddress.ip_network("64:ff9b:1::/48") or
        ip not in ipaddress.ip_network("2000::/3")):
        raise Rejected("non_public_destination")
    return str(ip)

def resolve_url(url, resolver=socket.getaddrinfo):
    if not isinstance(url,str) or not 1 <= len(url) <= 4096 or any(ord(c)<=32 or ord(c)==127 for c in url):
        raise Rejected("invalid_url")
    try:
        parts=urlsplit(url)
        host=parts.hostname
        if parts.scheme!="https" or not host or parts.username is not None or parts.password is not None or parts.port not in (None,443):
            raise Rejected("https_only")
        host=host.encode("idna").decode("ascii").lower()
        if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?",host) or "." not in host:
            raise Rejected("invalid_host")
        # Reject literals, including alternative numeric IPv4 spellings.
        if re.fullmatch(r"[0-9.]+",host) or any(label.startswith("0x") for label in host.split(".")):
            raise Rejected("invalid_host")
        records=resolver(host,443,type=socket.SOCK_STREAM)
        addresses=list(dict.fromkeys(public_ip(r[4][0]) for r in records))
        if not addresses or len(addresses)>16:
            raise Rejected("invalid_dns")
        path=parts.path or "/"
        if parts.query:
            path+="?"+parts.query
        if not path.startswith("/") or not path.isascii():
            raise Rejected("invalid_path")
        return host,addresses,path
    except (ValueError,UnicodeError,OSError) as exc:
        raise Rejected("invalid_destination") from exc

class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self,host,ip):
        super().__init__(host,443,timeout=5,context=TLS)
        self.ip=ip
    def connect(self):
        # Use the validated numeric sockaddr, with no second DNS lookup.
        family=socket.AF_INET6 if ":" in self.ip else socket.AF_INET
        raw=socket.socket(family,socket.SOCK_STREAM)
        raw.settimeout(self.timeout)
        try:
            raw.connect((self.ip,443,0,0) if family==socket.AF_INET6 else (self.ip,443))
            self.sock=self._context.wrap_socket(raw,server_hostname=self.host)
        except BaseException:
            raw.close()
            raise

def rasterize(data):
    if not data or len(data)>MAX_IMAGE:
        raise Rejected("image_size")
    try:
        with Image.open(io.BytesIO(data),formats=list(FORMATS)) as image:
            if image.format not in FORMATS or image.width*image.height>MAX_PIXELS or getattr(image,"n_frames",1)!=1:
                raise Rejected("image_format")
            image.load()
            image=ImageOps.exif_transpose(image).convert("RGBA")
            # Copy pixels into a fresh image; strip metadata, profiles and original bytes.
            clean=Image.new("RGBA",image.size)
            clean.paste(image)
            result=io.BytesIO()
            clean.save(result,format="PNG",compress_level=3)
            if result.tell()>MAX_IMAGE:
                raise Rejected("image_size")
            return result.getvalue()
    except (OSError,ValueError,Image.DecompressionBombError) as exc:
        raise Rejected("invalid_image") from exc

def fetch_image(url):
    # Separate origin-side policy from the Worker's message authorization.
    # Default closed: operator must approve exact hosts and egress isolation.
    allowed={h.strip().lower() for h in os.environ.get("MAIL_IMAGE_HOST_ALLOWLIST","").split(",") if h.strip()}
    if not isinstance(url,str) or not 1<=len(url)<=4096:
        raise Rejected("invalid_destination")
    try:
        candidate=urlsplit(url).hostname
    except (ValueError,TypeError):
        raise Rejected("invalid_destination")
    if os.environ.get("MAIL_IMAGE_EGRESS_VERIFIED")!="true" or not candidate or candidate.lower() not in allowed:
        raise Rejected("image_origin_not_allowed")
    # The credential-bearing engine delegates all image network requests.
    # A separate system service owns the allowlisted egress and decoder.
    data=url.encode("utf-8")
    if len(data)>4096:
        raise Rejected("invalid_destination")
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as conn:
            conn.settimeout(18)
            conn.connect("/run/relnets-mail-image.sock")
            conn.sendall(len(data).to_bytes(4,"big")+data)
            with conn.makefile("rb") as stream:
                header=stream.read(4)
                if len(header)!=4:
                    raise Rejected("image_worker_response")
                size=int.from_bytes(header,"big")
                if not 8<=size<=MAX_IMAGE:
                    raise Rejected("image_worker_response")
                result=stream.read(size)
                if len(result)!=size or not result.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise Rejected("image_worker_response")
                return result
    except OSError as exc:
        raise Rejected("image_worker_unavailable") from exc

def download_image(host,address,path):
    connection=PinnedHTTPS(host,address)
    try:
        connection.request("GET",path,headers={"Accept":"image/png,image/jpeg,image/webp,image/gif",
            "Accept-Encoding":"identity","User-Agent":"RelNets-Mail-ImageProxy/1","Connection":"close"})
        response=connection.getresponse()
        # No redirects, compressed responses, cookies or origin authentication.
        if response.status!=200 or response.getheader("Content-Encoding","identity").lower()!="identity":
            raise Rejected("origin_response")
        if response.getheader("Content-Type","").split(";")[0].strip().lower() not in {
                "image/png","image/jpeg","image/webp","image/gif"}:
            raise Rejected("image_type")
        declared=response.getheader("Content-Length")
        if declared is not None and (not declared.isdecimal() or int(declared)>MAX_IMAGE):
            raise Rejected("image_size")
        return rasterize(response.read(MAX_IMAGE+1))
    finally:
        connection.close()

def clamd_record(client):
    reply=bytearray()
    while len(reply)<2048:
        chunk=client.recv(256)
        if not chunk:
            break
        reply.extend(chunk)
        if b"\0" in reply:
            return bytes(reply) if reply.endswith(b"\0") and reply.count(b"\0")==1 else b""
    return b""

def scanner_version(path, now=None):
    """Accept only a fresh database reported by the daemon, running with TZ=UTC."""
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
            client.settimeout(3)
            client.connect(path)
            client.sendall(b"zVERSION\0")
            reply=clamd_record(client).decode("ascii")
        match=re.fullmatch(r"ClamAV ([0-9]+\.[0-9]+\.[0-9]+(?:[-.][A-Za-z0-9.-]+)?)/([0-9]+)/(.+)\x00",reply)
        if not match:
            return None
        # ctime day spacing varies. Interpret only the configured UTC daemon date.
        stamp=datetime.strptime(match.group(3),"%a %b %d %H:%M:%S %Y").replace(tzinfo=timezone.utc)
        age=((now or datetime.now(timezone.utc))-stamp).total_seconds()
        if not -300 <= age <= 48*3600:
            return None
        return match.group(1)+"/"+match.group(2)
    except (OSError,ValueError,UnicodeError):
        return None

def scan_bytes(data, path=None):
    """Clamd UNIX socket INSTREAM. Unavailable never means clean."""
    path=path or os.environ.get("CLAMD_SOCKET")
    if os.environ.get("CLAMD_POLICY_VERIFIED")!="true" or not path or not data or len(data)>MAX_SCAN:
        return "unavailable"
    before=scanner_version(path)
    if not before:
        return "unavailable"
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
            client.settimeout(25)
            client.connect(path)
            client.sendall(b"zINSTREAM\0")
            for start in range(0,len(data),65536):
                block=data[start:start+65536]
                client.sendall(len(block).to_bytes(4,"big")+block)
            client.sendall(b"\0\0\0\0")
            reply=clamd_record(client)
            if re.fullmatch(rb"stream: [^\x00\r\n]{1,512} FOUND\x00",reply):
                return "infected"
            if reply==b"stream: OK\0" and scanner_version(path)==before:
                return "clean"
    except OSError:
        pass
    return "unavailable"

class Deadline(Exception):
    pass

def deadline(_signal, _frame):
    raise Deadline()

class PrivateServer(HTTPServer):
    def handle_error(self,request,client_address):
        # Never emit tracebacks which might expose URLs or request data.
        pass

class Handler(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.0"
    def log_message(self,*args):
        pass
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def respond(self,status,data,content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type",content_type)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Connection","close")
        self.end_headers()
        self.wfile.write(data)
    def result(self,status,value):
        self.respond(status,json.dumps(value,separators=(",",":")).encode())
    def handle_one_request(self):
        # Also bound slow request lines and headers, not just the handler body.
        signal.alarm(50)
        try:
            super().handle_one_request()
        except Deadline:
            self.close_connection=True
        finally:
            signal.alarm(0)
    def do_POST(self):
        # Overall deadline includes resolver, connection, headers and body.
        signal.alarm(45)
        try:
            self.handle_post()
        except Deadline:
            self.close_connection=True
        finally:
            signal.alarm(0)
    def handle_post(self):
        self.close_connection=True
        supplied=self.headers.get("Authorization","").encode()
        expected=b"Bearer "+self.server.token
        if not hmac.compare_digest(supplied,expected):
            return self.result(401,{"error":"unauthorized"})
        if self.path not in ("/v1/image","/v1/scan","/v1/health"):
            return self.result(404,{"error":"not_found"})
        try:
            lengths=self.headers.get_all("Content-Length") or []
            if len(lengths)!=1 or not lengths[0].isdecimal() or self.headers.get("Transfer-Encoding"):
                raise Rejected("invalid_length")
            size=int(lengths[0])
            limit=MAX_SCAN if self.path=="/v1/scan" else 8192
            if size>limit:
                return self.result(413,{"error":"request_too_large"})
            body=self.rfile.read(size)
            if len(body)!=size:
                raise Rejected("invalid_length")
            if self.path=="/v1/health":
                return self.result(200,{"ok":True,"scannerConfigured":bool(os.environ.get("CLAMD_SOCKET")) and os.environ.get("CLAMD_POLICY_VERIFIED")=="true"})
            if self.path=="/v1/scan":
                verdict=scan_bytes(body)
                return self.result(503 if verdict=="unavailable" else 200,{"verdict":verdict,"sha256":hashlib.sha256(body).hexdigest()})
            data=json.loads(body)
            if not isinstance(data,dict) or set(data)!={"url"}:
                raise Rejected("invalid_request")
            return self.respond(200,fetch_image(data["url"]),"image/png")
        except (Rejected,ValueError,TypeError):
            return self.result(422,{"error":"content_rejected"})
        except (OSError,http.client.HTTPException):
            return self.result(503,{"error":"engine_unavailable"})
    def do_GET(self):
        return self.result(404,{"error":"not_found"})

def main():
    token=os.environ.get("MAIL_ENGINE_TOKEN","").encode()
    if len(token)<43:
        raise SystemExit("MAIL_ENGINE_TOKEN is missing or too short")
    signal.signal(signal.SIGALRM,deadline)
    server=PrivateServer(("127.0.0.1",18781),Handler)
    server.token=token
    server.serve_forever()

if __name__=="__main__":
    main()
