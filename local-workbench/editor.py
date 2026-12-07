"""Windows development UI. Uses the same YAML and engine validator as the runner."""
import argparse
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap, CommentedSeq

STAGES = ("setup", "main", "teardown")
TEXT = {
    "title": ("Sequence Workbench", "序列工作台"), "open": ("Open YAML", "打开 YAML"),
    "save": ("Save", "保存"), "validate": ("Validate", "校验"),
    "add": ("Add phase", "新增步骤"), "remove": ("Delete", "删除"),
    "up": ("Move up", "上移"), "down": ("Move down", "下移"),
    "setup": ("Setup", "准备"), "main": ("Main", "主测试"), "teardown": ("Teardown", "收尾"),
    "name": ("Display name", "显示名称"), "python": ("Python reference", "Python 函数引用"),
    "details": ("Phase / sequence YAML (measurements, validators, settings)",
                "步骤或子序列 YAML（测量项、判定条件、配置）"),
    "apply": ("Apply changes", "应用修改"),
    "measurements": ("Measurements…", "测量项…"), "measurement": ("Measurement", "测量项"),
    "key": ("Key", "字段键"), "unit": ("Unit", "单位"), "validators": ("Validators (YAML list)", "判定条件（YAML 列表）"),
    "add_measurement": ("Add measurement", "新增测量项"),
    "phase_required": ("Select a test phase first", "请先选择测试步骤"), "discard": ("Discard unsaved changes?", "放弃未保存的修改？"),
    "valid": ("Engine validation passed", "引擎校验通过"), "saved": ("Saved", "已保存"),
    "error": ("Error", "错误"), "new": ("New phase", "新步骤"),
}


def yaml():
    reader = YAML(typ="rt")
    reader.preserve_quotes = True
    reader.indent(mapping=2, sequence=4, offset=2)
    return reader


def dump(value):
    out = io.StringIO()
    yaml().dump(value, out)
    return out.getvalue()


def read_mapping(text):
    node = yaml().load(text)
    if not isinstance(node, CommentedMap):
        raise ValueError("Expected a YAML mapping / 需要 YAML 映射")
    return node


class Document:
    def __init__(self, path):
        self.path = Path(path).resolve(strict=True)
        self.original = self.path.read_bytes()
        self.root = read_mapping(self.original.decode("utf-8-sig"))
        for stage in STAGES:
            if stage in self.root and not isinstance(self.root[stage], list):
                raise ValueError(f"{stage}: expected a phase list")
        self.dirty = False

    def stage(self, key, create=False):
        return self.root.setdefault(key, CommentedSeq()) if create else self.root.get(key, [])

    def change(self, stage, index, data):
        self.stage(stage)[index] = data
        self.dirty = True

    def validate(self, runner, save=False):
        if save and self.original != self.path.read_bytes():
            raise ValueError("File changed outside the editor / 文件已被其他程序修改")
        content = dump(self.root).encode("utf-8")
        fd, raw = tempfile.mkstemp(prefix=".tofupilot-edit-", suffix=".yaml", dir=self.path.parent)
        scratch = Path(raw)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            result = subprocess.run([str(runner), "validate", str(scratch)], capture_output=True,
                                    text=True, encoding="utf-8", timeout=30, check=False)
            if result.returncode:
                raise ValueError(result.stdout.strip() or result.stderr.strip() or "Validation failed")
            if save:
                if self.original != self.path.read_bytes():
                    raise ValueError("File changed outside the editor / 文件已被其他程序修改")
                os.chmod(scratch, stat.S_IMODE(self.path.stat().st_mode))
                os.replace(scratch, self.path)
                self.original, self.dirty = content, False
        finally:
            scratch.unlink(missing_ok=True)


class Workbench:
    def __init__(self, root, runner):
        self.root, self.runner = root, runner
        self.document = self.selected = self.snapshot = None
        self.settings = Path.home() / ".tofupilot-local-workbench.json"
        try:
            self.lang = int(json.loads(self.settings.read_text(encoding="utf-8"))["language"] == "zh-CN")
        except (OSError, KeyError, ValueError, TypeError):
            self.lang = 0
        self.bindings = []
        root.geometry("1080x680")
        toolbar = ttk.Frame(root, padding=10)
        toolbar.pack(fill="x")
        for key, action in (("open", self.open), ("validate", self.validate),
                            ("save", lambda: self.validate(save=True))):
            self.button(toolbar, key, action)
        self.language = ttk.Combobox(toolbar, values=("English", "中文"), state="readonly", width=12)
        self.language.current(self.lang)
        self.language.pack(side="right")
        self.language.bind("<<ComboboxSelected>>", self.set_language)
        self.path = ttk.Label(root, padding=(10, 0, 10, 8))
        self.path.pack(fill="x")
        paned = ttk.Panedwindow(root, orient="horizontal")
        paned.pack(fill="both", expand=True, padx=10, pady=(0, 10))
        left, right = ttk.Frame(paned, padding=5), ttk.Frame(paned, padding=5)
        paned.add(left, weight=1)
        paned.add(right, weight=3)
        self.tree = ttk.Treeview(left, show="tree", selectmode="browse")
        self.tree.pack(fill="both", expand=True)
        self.tree.bind("<<TreeviewSelect>>", self.select)
        row = ttk.Frame(left)
        row.pack(fill="x", pady=(6, 0))
        for key, action in (("add", self.add), ("remove", self.remove),
                            ("up", lambda: self.move(-1)), ("down", lambda: self.move(1))):
            self.button(row, key, action)
        self.name, self.python = tk.StringVar(), tk.StringVar()
        for key, var in (("name", self.name), ("python", self.python)):
            label = ttk.Label(right)
            self.bindings.append((label, key))
            label.pack(anchor="w")
            ttk.Entry(right, textvariable=var).pack(fill="x", pady=(0, 8))
        label = ttk.Label(right)
        self.bindings.append((label, "details"))
        label.pack(anchor="w")
        self.details = tk.Text(right, wrap="none", undo=True, height=12, font="TkFixedFont")
        self.details.pack(fill="both", expand=True, pady=6)
        self.button(right, "apply", self.apply_changes)
        self.button(right, "measurements", self.measurements)
        root.protocol("WM_DELETE_WINDOW", lambda: root.destroy() if self.may_discard() else None)
        self.localize()
        self.redraw()

    def t(self, key):
        return TEXT[key][self.lang]

    def button(self, owner, key, action):
        button = ttk.Button(owner, command=action)
        button.pack(side="left", padx=(0, 5))
        self.bindings.append((button, key))

    def localize(self):
        self.root.title(self.t("title"))
        for widget, key in self.bindings:
            widget.configure(text=self.t(key))
        for stage in STAGES:
            if self.tree.exists(stage):
                self.tree.item(stage, text=self.t(stage))

    def set_language(self, _event=None):
        # Re-label in place: do not reconstruct controls or touch pending edits.
        self.lang = self.language.current()
        self.localize()
        try:
            self.settings.write_text(json.dumps({"language": "zh-CN" if self.lang else "en"}), encoding="utf-8")
        except OSError:
            pass

    def form(self):
        return self.name.get(), self.python.get(), self.details.get("1.0", "end-1c")

    def may_discard(self):
        dirty = self.document and (self.document.dirty or self.snapshot != self.form())
        return not dirty or messagebox.askyesno(self.t("title"), self.t("discard"), parent=self.root)

    def open(self):
        if self.may_discard():
            path = filedialog.askopenfilename(parent=self.root, filetypes=[("YAML", "*.yaml *.yml")])
            if path:
                self.load(path)

    def load(self, path):
        try:
            self.document = Document(path)
        except Exception as error:
            self.error(error)
            return
        self.selected = self.snapshot = None
        self.path.configure(text=str(self.document.path))
        self.redraw()

    def redraw(self, selected=None):
        for child in self.tree.get_children():
            self.tree.delete(child)
        for stage in STAGES:
            self.tree.insert("", "end", iid=stage, text=self.t(stage), open=True)
            for i, entry in enumerate(self.document.stage(stage) if self.document else []):
                name = (entry.get("name") or entry.get("uses") or entry.get("key")) if isinstance(entry, dict) else str(entry)
                self.tree.insert(stage, "end", iid=f"{stage}:{i}", text=name or f"#{i+1}")
        if selected and self.tree.exists(selected):
            self.tree.selection_set(selected)
            self.tree.see(selected)
        self.show(selected)

    def show(self, selected):
        self.selected = selected
        node = {}
        if selected and ":" in selected and self.document:
            stage, index = selected.split(":")
            node = self.document.stage(stage)[int(index)]
        self.name.set(str(node.get("name", "")) if isinstance(node, dict) else "")
        self.python.set(str(node.get("python", "")) if isinstance(node, dict) else "")
        self.details.delete("1.0", "end")
        self.details.insert("1.0", dump(node) if node else "")
        self.details.edit_reset()
        self.snapshot = self.form()

    def select(self, _event=None):
        selection = self.tree.selection()
        if not selection or selection[0] == self.selected:
            return
        if not self.commit():
            if self.selected:
                self.tree.selection_set(self.selected)
            return
        self.show(selection[0])

    def commit(self):
        if not self.selected or ":" not in self.selected or self.form() == self.snapshot:
            return True
        try:
            name, python, text = self.form()
            node = read_mapping(text)
            for key, value, previous in (("name", name, self.snapshot[0]), ("python", python, self.snapshot[1])):
                if value != previous:
                    if value.strip():
                        node[key] = value.strip()
                    else:
                        node.pop(key, None)
            stage, index = self.selected.split(":")
            self.document.change(stage, int(index), node)
            self.tree.item(self.selected, text=node.get("name") or node.get("uses") or node.get("key") or f"#{int(index)+1}")
            self.show(self.selected)
            return True
        except Exception as error:
            self.error(error)
            return False

    def apply_changes(self):
        self.commit()

    def add(self):
        if self.document and self.commit():
            stage = self.selected.split(":")[0] if self.selected else "main"
            items = self.document.stage(stage, create=True)
            items.append(CommentedMap(name=self.t("new"), python="phases.example"))
            self.document.dirty = True
            self.redraw(f"{stage}:{len(items)-1}")

    def remove(self):
        if self.document and self.selected and ":" in self.selected and self.commit():
            if messagebox.askyesno(self.t("title"), self.t("remove") + "?", parent=self.root):
                stage, index = self.selected.split(":")
                del self.document.stage(stage)[int(index)]
                self.document.dirty = True
                self.redraw(stage)

    def move(self, direction):
        if not self.document or not self.selected or ":" not in self.selected or not self.commit():
            return
        stage, index = self.selected.split(":")
        items, index = self.document.stage(stage), int(index)
        next_index = index + direction
        if 0 <= next_index < len(items):
            # Reorder both nodes and sequence-level comments.
            left, right = items.ca.items.pop(index, None), items.ca.items.pop(next_index, None)
            items[index], items[next_index] = items[next_index], items[index]
            if left is not None:
                items.ca.items[next_index] = left
            if right is not None:
                items.ca.items[index] = right
            self.document.dirty = True
            self.redraw(f"{stage}:{next_index}")

    def measurements(self):
        if not self.selected or ":" not in self.selected:
            self.error(self.t("phase_required"))
            return
        if not self.commit():
            return
        stage, index = self.selected.split(":")
        phase = self.document.stage(stage)[int(index)]
        if not isinstance(phase, dict) or "uses" in phase:
            self.error(self.t("phase_required"))
            return
        window = tk.Toplevel(self.root)
        window.title(self.t("measurements"))
        window.transient(self.root)
        window.grab_set()
        row = ttk.Frame(window, padding=10)
        row.pack(fill="both", expand=True)
        listbox = tk.Listbox(row, width=24, exportselection=False)
        listbox.pack(side="left", fill="y", padx=(0, 10))
        panel = ttk.Frame(row)
        panel.pack(side="left", fill="both", expand=True)
        fields = {key: tk.StringVar() for key in ("name", "key", "unit")}
        for key, var in fields.items():
            ttk.Label(panel, text=self.t(key)).pack(anchor="w")
            ttk.Entry(panel, textvariable=var).pack(fill="x")
        ttk.Label(panel, text=self.t("validators")).pack(anchor="w")
        validators = tk.Text(panel, width=44, height=8, undo=True, font="TkFixedFont")
        validators.pack(fill="both", expand=True)
        items = phase.get("measurements", CommentedSeq())
        active = None
        def display(index):
            nonlocal active
            active = index
            node = items[index] if index is not None else {}
            for key, var in fields.items():
                var.set(str(node.get(key, "")))
            validators.delete("1.0", "end")
            validators.insert("1.0", dump(node.get("validators", CommentedSeq())))
        def fill(index):
            listbox.delete(0, "end")
            for node in items:
                listbox.insert("end", node.get("name") or node.get("key") or self.t("measurement"))
            if index is not None:
                listbox.selection_set(index)
            display(index)
        def commit_measurement():
            if active is None:
                return True
            try:
                node = items[active]
                limits = yaml().load(validators.get("1.0", "end-1c"))
                if not isinstance(limits, list) or any(not isinstance(rule, dict) for rule in limits):
                    raise ValueError("Expected a YAML list of validators / 需要 YAML 判定条件列表")
                if not fields["name"].get().strip() and not fields["key"].get().strip():
                    raise ValueError("Enter a name or key / 请输入名称或字段键")
                for key, var in fields.items():
                    if var.get().strip():
                        node[key] = var.get().strip()
                    else:
                        node.pop(key, None)
                if limits or "validators" in node:
                    node["validators"] = limits
                phase["measurements"] = items
                self.document.dirty = True
                self.show(self.selected)
                return True
            except Exception as error:
                messagebox.showerror(self.t("error"), str(error), parent=window)
                return False
        def choose(_event=None):
            selected = listbox.curselection()
            if selected and selected[0] != active:
                if commit_measurement():
                    fill(selected[0])
                else:
                    listbox.selection_clear(0, "end")
                    if active is not None:
                        listbox.selection_set(active)
        def add():
            if commit_measurement():
                items.append(CommentedMap(name=self.t("measurement")))
                fill(len(items)-1)
        def remove():
            if active is not None and messagebox.askyesno(self.t("title"), self.t("remove")+"?", parent=window):
                del items[active]
                phase["measurements"] = items
                self.document.dirty = True
                fill(min(active, len(items)-1) if items else None)
                self.show(self.selected)
        def done():
            if commit_measurement():
                window.destroy()
        listbox.bind("<<ListboxSelect>>", choose)
        actions = ttk.Frame(window, padding=(10, 0, 10, 10))
        actions.pack(fill="x")
        ttk.Button(actions, text=self.t("add_measurement"), command=add).pack(side="left")
        ttk.Button(actions, text=self.t("remove"), command=remove).pack(side="left", padx=5)
        ttk.Button(actions, text=self.t("apply"), command=done).pack(side="right")
        window.protocol("WM_DELETE_WINDOW", done)
        fill(0 if items else None)

    def validate(self, save=False):
        if not self.document or not self.commit():
            return
        try:
            self.document.validate(self.runner, save=save)
            messagebox.showinfo(self.t("title"), self.t("saved" if save else "valid"), parent=self.root)
        except Exception as error:
            self.error(error)

    def error(self, error):
        messagebox.showerror(self.t("error"), str(error), parent=self.root)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runner", type=lambda p: Path(p).resolve(strict=True), required=True)
    parser.add_argument("procedure", nargs="?")
    args = parser.parse_args()
    root = tk.Tk()
    workbench = Workbench(root, args.runner)
    if args.procedure:
        workbench.load(args.procedure)
    root.mainloop()


if __name__ == "__main__":
    main()
