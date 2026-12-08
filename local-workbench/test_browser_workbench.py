"""Optional Chromium end-to-end regression, using a real local host/engine."""
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import threading
import unittest

from web_server import LocalServer, Project
from nested_test_fixture import shared_sequence


@unittest.skipUnless(os.environ.get("TP_LOCAL_RUNNER") and os.environ.get("TP_BROWSER"),
                     "Set TP_LOCAL_RUNNER and TP_BROWSER, and install Playwright")
class BrowserTest(unittest.TestCase):
    def test_bilingual_editor_validation_save_to_real_operator_fail(self):
        from playwright.sync_api import sync_playwright
        with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
            root = Path(temp)
            shutil.copytree(Path(__file__).parent / "example", root / "demo")
            procedure = root / "demo" / "procedure.yaml"
            project = Project(procedure,Path(os.environ["TP_LOCAL_RUNNER"]).resolve(),
                              Path(sys.executable),root/"results",False)
            old = os.environ.get("TOFUPILOT_HOME")
            os.environ["TOFUPILOT_HOME"] = str(root)
            server = LocalServer(project)
            thread=threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            browser=None
            try:
                browser = pw.chromium.launch(executable_path=os.environ["TP_BROWSER"])
                page = browser.new_page()
                browser_errors=[]
                external=[]
                page.on("pageerror",lambda error:browser_errors.append(str(error)))
                def route(request):
                    if request.request.url.startswith(server.origin+"/"):
                        request.continue_()
                    else:
                        external.append(request.request.url)
                        request.abort()
                page.route("**/*",route)
                page.goto(server.origin+"/editor/")
                page.get_by_text("Check voltage",exact=True).first.click()
                page.locator("#language").select_option("zh-CN")
                page.get_by_text("运行方式",exact=True).first.wait_for()
                page.locator("#language").select_option("en")
                page.locator("#section-measurements details summary").first.click()
                page.get_by_role("button",name="Add validator",exact=True).click()
                dialog=page.get_by_role("dialog")
                dialog.get_by_role("textbox",name="Expected value").fill("8")
                dialog.get_by_role("button",name="Add",exact=True).click()
                page.locator("#save").click()
                page.get_by_text("Saved locally",exact=True).first.wait_for()
                self.assertIn("expected_value: 8",procedure.read_text(encoding="utf-8"))
                page.locator("#run").click()
                page.get_by_role("button",name="Open operator view").click()
                frame=page.frame_locator("#studio-operator")
                serial=frame.get_by_role("textbox",name="Serial Number",exact=True)
                serial.fill("DEMO-241")
                original_generation=project.generation
                page.locator("#inspect").click()
                page.get_by_text("Runtime",exact=True).first.wait_for()
                page.locator("#language").select_option("zh-CN")
                page.locator("#run").click()
                translated=frame.get_by_role("textbox",name="序列号",exact=True)
                self.assertEqual(translated.input_value(),"DEMO-241")
                frame.get_by_role("button",name=re.compile(r"^开始测试")).click()
                frame.get_by_text("FAIL",exact=True).first.wait_for()
                self.assertEqual(project.generation,original_generation)
                self.assertTrue(page.url.endswith("/editor/"))
                self.assertTrue(list((root/"results").glob("*/events.ndjson")))
                page.locator("#inspect").click()
                page.get_by_role("button",name="单独运行此步骤",exact=False).click()
                page.get_by_role("dialog").get_by_role("button",name="开始调试",exact=False).click()
                translated.fill("DEMO-242")
                frame.get_by_role("button",name=re.compile(r"^开始测试")).click()
                frame.get_by_text("FAIL",exact=True).first.wait_for()
                frame.get_by_role("button",name=re.compile(r"^返回序列编辑器")).click()
                page.get_by_text("运行方式",exact=True).first.wait_for()
                self.assertNotEqual(project.generation,original_generation)
                self.assertFalse(browser_errors)
                self.assertFalse(external)
            finally:
                if browser:
                    browser.close()
                if project.child:
                    try:
                        project.respond({"type":"stop"})
                    except ValueError:
                        pass
                server.shutdown()
                server.server_close()
                if old is None:
                    os.environ.pop("TOFUPILOT_HOME",None)
                else:
                    os.environ["TOFUPILOT_HOME"]=old

    def test_embedded_debugger_preserves_sidebar_and_disconnects_on_exit(self):
        from playwright.sync_api import sync_playwright
        with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
            root=Path(temp)
            shutil.copytree(Path(__file__).parent/"example",root/"demo")
            procedure=root/"demo"/"procedure.yaml"
            before=procedure.read_bytes()
            project=Project(procedure,Path(os.environ["TP_LOCAL_RUNNER"]).resolve(),
                            Path(sys.executable),root/"reports",False)
            old_home=os.environ.get("TOFUPILOT_HOME")
            os.environ["TOFUPILOT_HOME"]=str(root)
            server=LocalServer(project)
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                browser=pw.chromium.launch(executable_path=os.environ["TP_BROWSER"])
                page=browser.new_page(viewport={"width":1460,"height":900})
                errors=[]
                page.on("pageerror",lambda error:errors.append(str(error)))
                url=server.origin+"/editor/"
                page.goto(url)
                page.get_by_role("button",name="Simulated supply",exact=True).click()
                page.locator("#run").click()
                frame=page.frame_locator("#studio-debugger")
                frame.get_by_role("button",name="Connect",exact=True).click()
                frame.locator("#state").filter(has_text="Connected").wait_for(timeout=12000)
                self.assertEqual(page.url,url)
                nav=page.locator("#navigation")
                self.assertTrue(nav.get_by_text("Check voltage",exact=True).is_visible())
                self.assertFalse(frame.locator("aside").is_visible())
                page.locator("#language").select_option("zh-CN")
                frame.locator("#state").filter(has_text="已连接").wait_for()
                frame.get_by_text("voltage()",exact=True).click()
                frame.get_by_role("button",name="调用",exact=True).click()
                frame.get_by_text("voltage · 成功",exact=False).first.click()
                frame.locator("#history pre").filter(has_text="5").wait_for()
                path=os.environ.get("TP_DEBUG_SCREENSHOT")
                if path:
                    page.screenshot(path=path)
                page.locator("#inspect").click()
                page.locator("#studio-debug").wait_for(state="hidden",timeout=15000)
                self.assertFalse(project.debugger.busy)
                self.assertTrue(nav.get_by_text("Check voltage",exact=True).is_visible())
                page.locator("#run").click()
                frame.get_by_role("button",name="连接",exact=True).wait_for()
                frame.get_by_role("button",name="连接",exact=True).click()
                frame.locator("#state").filter(has_text="已连接").wait_for(timeout=12000)
                nav.get_by_text("Check voltage",exact=True).click()
                page.locator("#studio-debug").wait_for(state="hidden",timeout=15000)
                page.locator("#selection").get_by_text("Check voltage",exact=True).wait_for()
                self.assertFalse(project.debugger.busy)
                self.assertEqual(procedure.read_bytes(),before)
                self.assertEqual(page.url,url)
                self.assertEqual(len(page.context.pages),1)
                self.assertFalse(errors)
                browser.close()
            finally:
                if project.debugger.busy:
                    project.debugger.disconnect({})
                server.shutdown()
                server.server_close()
                if old_home is None:
                    os.environ.pop("TOFUPILOT_HOME",None)
                else:
                    os.environ["TOFUPILOT_HOME"]=old_home

    def test_edit_shared_sequence_in_chinese_and_run_both_calls(self):
        from playwright.sync_api import sync_playwright
        with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
            root=Path(temp)
            procedure, outer, leaf=shared_sequence(root)
            project=Project(procedure,Path(os.environ["TP_LOCAL_RUNNER"]).resolve(),
                            Path(sys.executable),root/"reports",False)
            previous_home=os.environ.get("TOFUPILOT_HOME")
            os.environ["TOFUPILOT_HOME"]=str(root)
            server=LocalServer(project)
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                browser=pw.chromium.launch(executable_path=os.environ["TP_BROWSER"])
                page=browser.new_page(viewport={"width":1450,"height":900})
                errors=[]
                page.on("pageerror",lambda e: errors.append(str(e)))
                page.goto(server.origin+"/editor/")
                page.locator("#language").select_option("zh-CN")
                for key in ("alpha","beta"):
                    outer_call=page.locator(".nested-call").filter(has=page.locator("summary small",has_text=key)).first
                    outer_call.locator(":scope > summary").click()
                    outer_call.locator("summary[aria-label='Shared inner']").click()
                page.get_by_role("button",name="Meter read",exact=True).first.click()
                dialog=page.get_by_role("dialog")
                dialog.get_by_text("源 YAML: nested/inner/steps.yaml",exact=True).wait_for()
                dialog.get_by_role("textbox",name="名称",exact=True).fill("复测电压")
                dialog.get_by_role("button",name="保存",exact=True).click()
                dialog.wait_for(state="hidden")
                self.assertEqual(page.get_by_role("button",name="复测电压",exact=True).count(),2)
                self.assertIn("name: 复测电压",leaf.read_text(encoding="utf-8"))
                self.assertNotIn("复测电压",procedure.read_text(encoding="utf-8")+outer.read_text(encoding="utf-8"))
                page.locator("#run").click()
                page.get_by_role("dialog").get_by_role("button",name="打开执行界面").click()
                page.frame_locator("#studio-operator").get_by_text("PASS",exact=True).first.wait_for(timeout=15000)
                with project.lock:
                    events=[event for _,event in project.events]
                keys={event.get("phase_key") for event in events}
                self.assertTrue({"alpha/inside/read","beta/inside/read"}.issubset(keys),events)
                self.assertFalse(errors)
                browser.close()
            finally:
                if project.child:
                    try:
                        project.respond({"type":"stop"})
                    except ValueError:
                        pass
                server.shutdown()
                server.server_close()
                if previous_home is None:
                    os.environ.pop("TOFUPILOT_HOME",None)
                else:
                    os.environ["TOFUPILOT_HOME"]=previous_home


if __name__=="__main__":
    unittest.main()
