import io
import unittest
from PIL import Image
from engine import Rejected, public_ip, resolve_url, rasterize, scan_bytes

def dns(*args, **kwargs):
    return [(2,1,6,"",("93.184.216.34",443))]
def private(*args, **kwargs):
    return dns()+[(2,1,6,"",("127.0.0.1",443))]

class EngineTests(unittest.TestCase):
    def test_public_only(self):
        for address in ["127.0.0.1","10.0.0.1","169.254.169.254","100.64.0.1","192.168.1.1","::1","::ffff:8.8.8.8","64:ff9b::a00:1","2002:0a00:0001::","ff02::1","0.0.0.0"]:
            with self.subTest(address=address),self.assertRaises(Rejected):
                public_ip(address)
    def test_dns_pinning_plan(self):
        self.assertEqual(resolve_url("https://example.com/a?q=x",dns),("example.com",["93.184.216.34"],"/a?q=x"))
        with self.assertRaises(Rejected):
            resolve_url("https://example.com/",private)
    def test_invalid_urls(self):
        for url in ["http://example.com","https://user@example.com","https://example.com:8443","https://127.0.0.1","https://0x7f.0.0.1","https://[::1]/","https://localhost","https://example.com/a\r\n"]:
            with self.subTest(url=url),self.assertRaises(Rejected):
                resolve_url(url,dns)
    def test_raster(self):
        data=io.BytesIO()
        Image.new("RGB",(16,16),"red").save(data,format="JPEG",comment=b"secret metadata")
        out=rasterize(data.getvalue())
        self.assertTrue(out.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertNotIn(b"secret metadata",out)
        for bad in [b"<svg></svg>",b"not an image",b"x"*(2*1024*1024+1)]:
            with self.assertRaises(Rejected):
                rasterize(bad)
    def test_scan_fail_closed(self):
        self.assertEqual(scan_bytes(b"test","/nonexistent/clamd.sock"),"unavailable")
if __name__=="__main__":
    unittest.main()
