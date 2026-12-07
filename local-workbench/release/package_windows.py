"""Build a portable Windows x64 ZIP from separately compiled Rust binaries."""
import argparse
import hashlib
from io import BytesIO
import os
from pathlib import Path
import shutil
import sys
import tempfile
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

PYTHON = (
    "https://www.python.org/ftp/python/3.13.13/python-3.13.13-embed-amd64.zip",
    "8766a8775746235e23cf5aee5027ab1060bb981d93110577adcf3508aa0cbd55",
)
YAML = (
    "https://files.pythonhosted.org/packages/0f/73/bb1bc2529f852e7bf64a2dec885e89ff9f5cc7bbf6c9340eed30ff2c69c5/ruamel.yaml-0.18.16-py3-none-any.whl",
    "048f26d64245bae57a4f9ef6feb5b552a386830ef7a826f235ffb804c59efbba",
)
HERE = Path(__file__).resolve().parent
WORKBENCH = HERE.parent
LAUNCH = r"""@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if "%~1"=="" (
  "%~dp0python\python.exe" -X utf8 "%~dp0start_workbench.py"
) else (
  "%~dp0python\python.exe" -X utf8 "%~dp0start_workbench.py" "%~f1"
)
if errorlevel 1 pause
"""
NOTES = """TofuPilot 本地工作台 | Windows x64 开发预览版

完整解压 ZIP，再双击 Start-Workbench.cmd。浏览器会打开本地工作台；
如果没有自动打开，请复制窗口中 Sequence editor 后面的地址。
关闭时请先结束测试或断开插件，再在窗口按 Ctrl+C。

包内有 Python、两个执行器和模拟项目，无需另装 Rust 或 Python，
无需登录，也不会连接 TofuPilot 云端。默认项目可安全试跑，不操作真实硬件。

试跑方法：
1. 用右上角选择中文。
2. 主测试 → Check voltage → 单独运行此步骤；确认范围后用 DEMO-001 启动。
3. 插件 → Simulated supply → 插件调试器，可连接并读取模拟电压。

也可以把受信任的 procedure.yaml 拖到 Start-Workbench.cmd 上。
自定义项目的设备驱动等依赖不在包内；可按源码 README 指定自己的 Python 环境。
这是开发预览版，不是 Pi 产线交付包，也不代表所有官方 UI 功能已覆盖。
测试报告默认保存在 ZIP 解压目录下的 local-results。
"""


def download(asset, cached):
    url, sha = asset
    if cached:
        blob = cached.read_bytes()
    else:
        with urlopen(url, timeout=90) as response:
            blob = response.read(35 * 1024 * 1024 + 1)
    if hashlib.sha256(blob).hexdigest() != sha:
        raise ValueError(f"SHA-256 mismatch: {url}")
    return BytesIO(blob)


def verify_x64(binary):
    with binary.open("rb") as stream:
        assert stream.read(2) == b"MZ", binary
        stream.seek(60)
        stream.seek(int.from_bytes(stream.read(4), "little"))
        assert stream.read(6) == b"PE\0\0\x64\x86", binary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binaries", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--python-zip", type=Path)
    parser.add_argument("--yaml-wheel", type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "TofuPilot-Local-Workbench"
        runtime = root / "python"
        runtime.mkdir(parents=True)
        with ZipFile(download(PYTHON, args.python_zip)) as source:
            source.extractall(runtime)
        with ZipFile(download(YAML, args.yaml_wheel)) as source:
            source.extractall(runtime / "Lib" / "site-packages")
        (runtime / "python313._pth").write_text(
            "python313.zip\n.\nLib\\site-packages\n..\\local-workbench\n", encoding="ascii"
        )
        binaries = root / "bin"
        binaries.mkdir()
        for name in ("tofupilot-local.exe", "tofupilot-plug-debug.exe"):
            binary = args.binaries / name
            verify_x64(binary)
            shutil.copy2(binary, binaries / name)
        bundle = root / "local-workbench"
        bundle.mkdir()
        for name in ("web_server.py", "plug_debug.py"):
            shutil.copy2(WORKBENCH / name, bundle / name)
        skip = shutil.ignore_patterns("__pycache__", "*.pyc", ".env*", "local-results")
        for name in ("web", "example"):
            shutil.copytree(WORKBENCH / name, bundle / name, ignore=skip)
        shutil.copy2(WORKBENCH.parent / "LICENSE", root / "LICENSE")
        shutil.copy2(HERE / "start_workbench.py", root / "start_workbench.py")
        (root / "Start-Workbench.cmd").write_bytes(LAUNCH.replace("\n", "\r\n").encode("ascii"))
        (root / "README-开始使用.txt").write_text(NOTES, encoding="utf-8-sig")
        (root / "VERSION.txt").write_text(args.version+"\n", encoding="ascii")
        with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=7) as archive:
            for path in sorted(root.rglob("*")):
                if path.is_file():
                    archive.write(path, path.relative_to(root.parent))
        with ZipFile(output) as archive:
            assert archive.testzip() is None
    with output.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    Path(str(output)+".sha256").write_text(f"{digest}  {output.name}\n", encoding="ascii")
    print(f"{output.name}  {output.stat().st_size} bytes  sha256:{digest}")


if __name__ == "__main__":
    main()
