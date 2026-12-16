"""Offline regression tests for the explicit admin-only pin selection."""
import importlib.util
import socket
import ssl
import unittest
from pathlib import Path

spec=importlib.util.spec_from_file_location("expand_allowlist",Path(__file__).with_name("expand-image-allowlist.py"))
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

def dns(*ips):
    return lambda *a: [(socket.AF_INET,socket.SOCK_STREAM,6,"",(ip,443)) for ip in ips]

class SelectPinTests(unittest.TestCase):
    def test_keeps_current_preferred(self):
        calls=[]
        result=mod.select_pin("cdn.example.test","8.8.8.8",dns("1.1.1.1","8.8.8.8"),lambda h,i:calls.append(i))
        self.assertEqual(result,"8.8.8.8")
        self.assertEqual(calls,["8.8.8.8"])

    def test_rotated_preferred(self):
        self.assertEqual(mod.select_pin("cdn.example.test","8.8.8.8",dns("1.1.1.1"),lambda h,i:None),"1.1.1.1")

    def test_rejects_private_and_mixed_answers(self):
        for addresses in [(),("10.0.0.1",),("1.1.1.1","127.0.0.1"),("169.254.169.254",),("224.0.0.1",),("100.64.0.1",),("::1",)]:
            with self.subTest(addresses=addresses):
                with self.assertRaises(RuntimeError):
                    mod.select_pin("cdn.example.test","8.8.8.8",dns(*addresses),lambda h,i:self.fail("unsafe DNS reached verifier"))

    def test_tls_failure_falls_back_only_to_current_answer(self):
        def verify(h,i):
            if i=="8.8.8.8":raise ssl.SSLCertVerificationError("bad certificate")
        self.assertEqual(mod.select_pin("cdn.example.test","8.8.8.8",dns("1.1.1.1","8.8.8.8"),verify),"1.1.1.1")

    def test_no_verified_route_fails_closed(self):
        def reject(h,i):raise RuntimeError("route denied")
        with self.assertRaises(RuntimeError):
            mod.select_pin("cdn.example.test","8.8.8.8",dns("1.1.1.1"),reject)

if __name__=="__main__":unittest.main()
