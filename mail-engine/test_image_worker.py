import io,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from engine import Rejected,fetch_image
from image_worker import load_pins,fetch_pinned,serve
class ImageWorkerTests(unittest.TestCase):
    def test_pin_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"pins.json"
            p.write_text(json.dumps({"images.example.test":"93.184.216.34"}))
            self.assertEqual(load_pins(p),{"images.example.test":"93.184.216.34"})
            for ip in ["127.0.0.1","192.168.1.1","100.64.0.1","::1","8.8.8.8/32"]:
                p.write_text(json.dumps({"images.example.test":ip}))
                with self.assertRaises((Rejected,ValueError)):load_pins(p)
    def test_exact_pins_no_dns(self):
        pins={"images.example.test":"93.184.216.34"}
        def downloader(h,ip,path):
            self.assertEqual((h,ip,path),("images.example.test","93.184.216.34","/logo.png?q=1"))
            return b"image"
        with patch("socket.getaddrinfo",side_effect=AssertionError("unexpected DNS")):
            self.assertEqual(fetch_pinned("https://images.example.test/logo.png?q=1",pins,downloader),b"image")
            for url in ["https://other.example.test/logo.png","https://127.0.0.1/a","http://images.example.test/a","https://images.example.test:8443/a","https://user@images.example.test/a"]:
                with self.assertRaises(Rejected):fetch_pinned(url,pins,downloader)
    def test_bounded_protocol(self):
        url=b"https://images.example.test/logo.png"
        png=b"\x89PNG\r\n\x1a\n"+b"synthetic"
        out=io.BytesIO()
        serve(io.BytesIO(len(url).to_bytes(4,"big")+url),out,{},lambda u,p:png)
        self.assertEqual(out.getvalue(),len(png).to_bytes(4,"big")+png)
        for data in [b"",b"\0\0\0\0",b"\0\0\x20\0",b"\0\0\0\x02x"]:
            out=io.BytesIO()
            serve(io.BytesIO(data),out,{},lambda u,p: self.fail("invalid frame fetched"))
            self.assertEqual(out.getvalue(),b"\0\0\0\0")
if __name__=="__main__":unittest.main()
