import http.client
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from web_server import LocalServer, Project
from nested_test_fixture import shared_sequence

EXAMPLE = Path(__file__).parent / 'example'
RUNNER = os.environ.get("TP_LOCAL_RUNNER")


@unittest.skipUnless(RUNNER,"Set TP_LOCAL_RUNNER to the local Rust host")
class WebTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        shutil.copytree(EXAMPLE,self.root/'example')
        self.procedure=self.root/'example'/'procedure.yaml'
        old=os.environ.get('TOFUPILOT_HOME')
        os.environ['TOFUPILOT_HOME']=str(self.root)
        self.addCleanup(lambda: os.environ.pop("TOFUPILOT_HOME",None) if old is None else
                        os.environ.__setitem__("TOFUPILOT_HOME",old))

    def start(self,operator_only=False):
        project=Project(self.procedure,Path(RUNNER).resolve(),Path(sys.executable),
                        self.root/'reports',operator_only)
        self.http=LocalServer(project)
        thread=threading.Thread(target=self.http.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def request(self,path,body=None,headers=None):
        conn=http.client.HTTPConnection("127.0.0.1",self.http.server_port,timeout=10)
        try:
            chosen=headers or {}
            if body is not None:
                chosen={"Content-Type":"application/json",**chosen}
            conn.request("GET" if body is None else "POST",path,
                         body=None if body is None else json.dumps(body),headers=chosen)
            response=conn.getresponse()
            data=response.read()
            if response.getheader("content-type","").startswith("application/json"):
                data=json.loads(data)
            return response.status,data
        finally:
            conn.close()

    def test_validated_save_preserves_comments_rejects_stale_revision(self):
        self.start()
        status,state=self.request('/api/procedure')
        self.assertEqual(status,200)
        self.assertIn('phases/check_voltage.py',state['symbols'])
        update={k:state[k] for k in ('document','revision')}
        update['document']['main'][0]['name']='更新后的步骤'
        code,saved=self.request('/api/procedure',update)
        self.assertEqual(code,200,saved)
        self.assertIn('更新后的步骤',saved['yaml'])
        self.assertIn('# Standalone example',saved['yaml'])
        self.assertEqual(self.request('/api/procedure',update)[0],409)
        self.assertEqual(self.request('/api/yaml',{'revision':saved['revision'],'yaml':'['})[0],422)
        self.assertEqual(self.procedure.read_text(encoding="utf-8"),saved['yaml'])

    def test_origin_validation_and_operator_only(self):
        self.start(operator_only=True)
        self.assertEqual(self.request('/editor/')[0],404)
        self.assertEqual(self.request('/api/procedure')[0],404)
        self.assertEqual(self.request('/api/sequence-phase',{})[0],404)
        self.assertEqual(self.request('/api/run',{},{"Origin":"https://example.com"})[0],403)
        self.assertEqual(self.request('/api/run',headers={"Host":"example.com"})[0],403)
        self.assertFalse(self.request('/api/run')[1]['active'])

    def assert_frame_policy(self,path,policy,ancestors):
        conn=http.client.HTTPConnection("127.0.0.1",self.http.server_port,timeout=10)
        try:
            conn.request("GET",path)
            response=conn.getresponse()
            self.assertEqual(response.status,200)
            self.assertEqual(response.getheader("X-Frame-Options"),policy)
            self.assertIn("frame-ancestors "+ancestors+";",response.getheader("Content-Security-Policy"))
            response.read()
        finally:
            conn.close()

    def test_studio_console_frame_policy(self):
        self.start()
        self.assert_frame_policy("/operator/?studio=1","SAMEORIGIN","'self'")
        self.assert_frame_policy("/operator/","DENY","'none'")
        self.assert_frame_policy("/editor/?studio=1","DENY","'none'")
        self.assert_frame_policy("/debugger/?studio=1&plug=supply","SAMEORIGIN","'self'")
        self.assert_frame_policy("/debugger/?plug=supply","DENY","'none'")

    def test_static_assets_ignore_system_mime_and_keep_nosniff(self):
        self.start()
        # Match systems where Windows reports a plain-text .js association.
        with patch("mimetypes.guess_type",return_value=("text/plain",None)):
            for path, kind in [
                ("/editor/studio.js","text/javascript"),
                ("/operator/operator.js","text/javascript"),
                ("/debugger/debugger.js","text/javascript"),
                ("/editor/studio.css","text/css"),
                ("/editor/","text/html"),
            ]:
                with self.subTest(path=path):
                    conn=http.client.HTTPConnection("127.0.0.1",self.http.server_port,timeout=10)
                    try:
                        conn.request("GET",path)
                        response=conn.getresponse()
                        self.assertEqual(response.status,200)
                        self.assertEqual(response.getheader("Content-Type"),kind+"; charset=utf-8")
                        self.assertEqual(response.getheader("X-Content-Type-Options"),"nosniff")
                        self.assertTrue(response.read())
                    finally:
                        conn.close()

    def test_operator_only_cannot_be_embedded(self):
        self.start(operator_only=True)
        self.assert_frame_policy("/operator/?studio=1","DENY","'none'")
        self.assertEqual(self.request("/debugger/?studio=1")[0],404)

    def test_shared_nested_sequence_updates_only_owning_yaml(self):
        self.procedure, outer, leaf = shared_sequence(self.root)
        self.start()
        before = [(f, f.read_bytes()) for f in (self.procedure, outer)]
        graph = self.request("/api/procedure")[1]["sequences"]
        self.assertEqual(graph["root"]["main"]["0"]["source"], graph["root"]["main"]["1"]["source"])
        edit = {"revision": graph["revision"], "source": "nested/inner/steps.yaml",
                "stage": "main", "index": 0, "name": "Meter updated", "description": "Read the mock supply"}
        code, result = self.request("/api/sequence-phase",edit)
        self.assertEqual(code,200,result)
        saved = leaf.read_text(encoding="utf-8")
        self.assertIn("# Keep this comment",saved)
        self.assertIn("name: Meter updated",saved)
        self.assertIn("key: read",saved)
        self.assertTrue(all(f.read_bytes()==data for f,data in before))
        self.assertEqual(self.request("/api/sequence-phase",edit)[0],409)
        edit["revision"] = result["sequences"]["revision"]
        leaf.write_text(saved+"\n# external change\n",encoding="utf-8")
        self.assertEqual(self.request("/api/sequence-phase",edit)[0],409)
        edit["revision"] = self.request("/api/procedure")[1]["sequences"]["revision"]
        self.assertEqual(self.request("/api/sequence-phase",{**edit,"source":"../outside.yaml"})[0],400)

    def test_invalid_nested_edit_does_not_touch_original(self):
        self.procedure, outer, leaf = shared_sequence(self.root,with_dependency=True)
        self.start()
        before = [(f, f.read_bytes()) for f in (self.procedure,outer,leaf)]
        graph = self.request("/api/procedure")[1]["sequences"]
        edit = {"revision":graph["revision"],"source":"nested/inner/steps.yaml",
                "stage":"main","index":0,"name":"New implicit key","description":""}
        code, result = self.request("/api/sequence-phase",edit)
        self.assertEqual(code,400,result)
        self.assertIn("meter_read",result["error"])
        self.assertTrue(all(f.read_bytes()==data for f,data in before))

    def test_real_operator_run(self):
        self.start(operator_only=True)
        self.assertEqual(self.request('/api/run',{})[0],200)
        deadline=time.monotonic()+15
        cursor=0
        seen=[]
        while time.monotonic()<deadline:
            code,status=self.request(f'/api/run?after={cursor}')
            self.assertEqual(code,200)
            cursor=status['cursor']
            seen.extend(status['events'])
            for event in status['events']:
                if event['type']=='identify_request':
                    command={"type":"respond","request_id":event["request_id"],
                             "values":{"serial_number":"DEMO-042"}}
                    self.assertEqual(self.request('/api/input',command)[0],200)
            if not status['active']:
                break
            time.sleep(.04)
        self.assertFalse(status['active'],seen)
        self.assertTrue(any(e.get('type')=='local_outcome' and e.get('outcome')=='pass' for e in seen),seen)
        self.assertTrue(Path(status['report']).is_file())


if __name__=="__main__":
    unittest.main()
