import io
import os
import unittest
from datetime import datetime, timezone
from unittest.mock import patch, MagicMock
from PIL import Image
from engine import Rejected, public_ip, resolve_url, rasterize, scan_bytes, scanner_version, clamd_record, fetch_image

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
    def test_image_requires_operator_policy_before_dns(self):
        for settings in [
            {"MAIL_IMAGE_EGRESS_VERIFIED":"false","MAIL_IMAGE_HOST_ALLOWLIST":"example.com"},
            {"MAIL_IMAGE_EGRESS_VERIFIED":"true","MAIL_IMAGE_HOST_ALLOWLIST":"other.example.com"},
            {"MAIL_IMAGE_EGRESS_VERIFIED":"true","MAIL_IMAGE_HOST_ALLOWLIST":""}
        ]:
            with patch.dict(os.environ,settings),patch("engine.resolve_url") as resolve:
                with self.assertRaises(Rejected):
                    fetch_image("https://example.com/logo.png")
                resolve.assert_not_called()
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
    def test_scanner_freshness(self):
        now=datetime(2026,12,14,10,0,tzinfo=timezone.utc)
        for reply,expected in [
            (b"ClamAV 1.4.7/123/Mon Dec 14 09:00:00 2026\0","1.4.7/123"),
            (b"ClamAV 1.4.7/123/Fri Dec 11 09:00:00 2026\0",None),
            (b"ClamAV 1.4.7/123/Mon Dec 14 11:00:00 2026\0",None),
            (b"COMMAND UNAVAILABLE\0",None),
        ]:
            with patch("engine.socket.socket") as sock:
                client=sock.return_value.__enter__.return_value
                client.recv.return_value=reply
                self.assertEqual(scanner_version("/synthetic",now),expected)
    def test_scan_policy_and_database_change(self):
        with patch.dict(os.environ,{"CLAMD_POLICY_VERIFIED":"true"}), patch("engine.socket.socket") as sock:
            client=sock.return_value.__enter__.return_value
            for reply,versions,expected in [
                (b"stream: OK\0",["1.4.7/123","1.4.7/123"],"clean"),
                (b"stream: OK\0",["1.4.7/123","1.4.7/124"],"unavailable"),
                (b"stream: Synthetic.Signature FOUND\0",["1.4.7/123"],"infected"),
                (b"INSTREAM size limit exceeded ERROR\0",["1.4.7/123"],"unavailable"),
                (b"stream: OK\0unexpected\0",["1.4.7/123"],"unavailable"),
                (b"",["1.4.7/123"],"unavailable")
            ]:
                with self.subTest(reply=reply),patch("engine.scanner_version",side_effect=versions):
                    client.recv.return_value=reply
                    self.assertEqual(scan_bytes(b"synthetic","/synthetic"),expected)
        with patch.dict(os.environ,{"CLAMD_POLICY_VERIFIED":"false"}),patch("engine.socket.socket") as sock:
            self.assertEqual(scan_bytes(b"test","/synthetic"),"unavailable")
            sock.assert_not_called()
if __name__=="__main__":
    unittest.main()
