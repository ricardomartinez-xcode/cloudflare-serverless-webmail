"""One socket-activated request; no credentials, runtime DNS or persistent data."""
import json
import socket
import sys
from pathlib import Path
from engine import Rejected, MAX_IMAGE, public_ip, resolve_url, download_image

PIN_FILE=Path("/etc/relnets-mail-image/pins.json")

def load_pins(path=PIN_FILE):
    data=json.loads(path.read_text())
    if not isinstance(data,dict) or len(data)>16:
        raise Rejected("invalid_pins")
    for host,address in data.items():
        if not isinstance(host,str) or not isinstance(address,str):
            raise Rejected("invalid_pins")
        # Pilot is IPv4 only: no IPv6 translation or alternate routes.
        if ":" in address or public_ip(address)!=address:
            raise Rejected("invalid_pins")
        checked,ips,_=resolve_url("https://"+host+"/",lambda *a,**k:[
            (socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP,"",(address,443))
        ])
        if checked!=host or ips!=[address]:
            raise Rejected("invalid_pins")
    return data

def fetch_pinned(url,pins,downloader=download_image):
    def pinned_resolver(host,port,**kwargs):
        address=pins.get(host)
        if not address or port!=443:
            raise Rejected("host_not_allowed")
        return [(socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP,"",(address,443))]
    host,addresses,path=resolve_url(url,pinned_resolver)
    return downloader(host,addresses[0],path)

def serve(inp,out,pins,fetcher=fetch_pinned):
    try:
        head=inp.read(4)
        if len(head)!=4:
            raise Rejected("invalid_frame")
        size=int.from_bytes(head,"big")
        if not 1<=size<=4096:
            raise Rejected("invalid_frame")
        data=inp.read(size)
        if len(data)!=size:
            raise Rejected("invalid_frame")
        result=fetcher(data.decode("utf-8"),pins)
        if not 8<=len(result)<=MAX_IMAGE or not result.startswith(b"\x89PNG\r\n\x1a\n"):
            raise Rejected("invalid_response")
    except Exception:
        result=b""
    out.write(len(result).to_bytes(4,"big")+result)
    out.flush()

if __name__=="__main__":
    # No logs, no URL or response data in the journal.
    try: serve(sys.stdin.buffer,sys.stdout.buffer,load_pins())
    except Exception: sys.exit(1)
