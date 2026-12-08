"""Offline Studio end-to-end smoke test using real Rust engine and Chromium."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--engine", type=Path, required=True)
    ap.add_argument("--chromium", type=Path)
    ap.add_argument("--evidence", type=Path)
    inputs = ap.parse_args()
    with ExitStack() as ctx:
        root = Path(ctx.enter_context(tempfile.TemporaryDirectory(prefix="studio-accept-")))
        demo = root/"demo"
        shutil.copytree(HERE/"demo", demo, ignore=shutil.ignore_patterns("__pycache__"))
        child = subprocess.Popen([sys.executable,str(HERE/"server.py"),str(demo/"procedure.yaml"),
                                  "--engine",str(inputs.engine.resolve()),"--data",str(root/"state"),"--no-open"],
                                 stdout=subprocess.PIPE, text=True)
        def close():
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=8)
        ctx.callback(close)
        url = child.stdout.readline().strip()
        assert url.startswith("http://127.0.0.1:"), url
        play = ctx.enter_context(sync_playwright())
        browser = play.chromium.launch(executable_path=str(inputs.chromium) if inputs.chromium else None,
                                        args=["--no-sandbox","--disable-background-networking","--no-proxy-server"])
        ctx.callback(browser.close)
        page = browser.new_page(viewport={"width":1430,"height":920})
        outside, errors = [], []
        page.on("pageerror",lambda err:errors.append(str(err)))
        def route(req):
            if req.request.url.startswith(url):
                req.continue_()
            else:
                outside.append(req.request.url)
                req.abort()
        page.route("**/*",route)
        def snap(name):
            if inputs.evidence:
                inputs.evidence.mkdir(parents=True,exist_ok=True)
                page.screenshot(path=str(inputs.evidence/name))
        page.goto(url)
        page.get_by_role("button",name="Output voltage",exact=True).click()
        page.locator("#language").select_option("zh")
        page.get_by_role("heading",name="测量项").wait_for()
        page.get_by_role("button",name="运行此阶段").click()
        page.locator("#result").get_by_text("通过",exact=True).wait_for()
        assert "Power on" in page.locator("#jobs").inner_text()
        assert "Power off" in page.locator("#jobs").inner_text()
        snap("Studio-Offline-Phase-PASS.png")
        page.get_by_role("button",name="Output voltage",exact=True).click()
        page.get_by_label("限值 1.2",exact=True).fill("4.9")
        with page.expect_response(lambda r:"/api/save" in r.url) as saved:
            page.get_by_role("button",name="保存",exact=True).last.click()
        result=saved.value
        assert result.ok, result.text()
        page.get_by_text("已写回本地",exact=True).wait_for()
        assert "expected_value: 4.9" in (demo/"procedure.yaml").read_text()
        snap("Studio-Offline-Edit-ZH.png")
        page.get_by_role("button",name="运行",exact=True).click()
        page.get_by_role("button",name="运行整套流程").click()
        page.locator("#result").get_by_text("失败",exact=True).wait_for()
        assert len(list((root/"state/results").glob("*/events.ndjson")))==2
        page.get_by_role("button",name="Power Supply",exact=True).click()
        page.get_by_label("构造参数（JSON）",exact=True).fill('{"voltage":5.5}')
        page.get_by_role("button",name="连接",exact=True).click()
        page.get_by_label("方法",exact=True).select_option("output")
        page.get_by_label("位置参数（JSON）",exact=True).fill("[true]")
        page.get_by_role("button",name="调用",exact=True).click()
        page.locator("#plug-result").get_by_text('"success": true',exact=False).wait_for()
        page.get_by_label("方法",exact=True).select_option("measure_voltage")
        page.get_by_label("位置参数（JSON）",exact=True).fill("[]")
        page.get_by_role("button",name="调用",exact=True).click()
        page.wait_for_function("""() => {
          const t=document.querySelector('#plug-result').textContent;
          try {const n=Number(JSON.parse(t).result_json);return n>=5.44&&n<=5.56}catch(e){return false}
        }""")
        snap("Studio-Offline-Plug-ZH.png")
        page.get_by_role("button",name="断开",exact=True).click()
        page.get_by_role("button",name="连接",exact=True).wait_for()
        for path in ("login","upload","deploy","telemetry"):
            code=page.evaluate("""async path => {const p=await (await fetch('/api/project')).json();
            return (await fetch('/api/'+path,{method:'POST',headers:{'X-Studio-Token':p.token,'Content-Type':'application/json'},body:'{}'})).status}""",path)
            assert code==404, (path,code)
        assert not errors, errors
        assert not outside, outside
        print("PASS: bilingual UI / single phase including setup and teardown / edit YAML / full FAIL / stateful plug with parameters / no cloud routes or outbound page requests")


if __name__=="__main__":
    main()
