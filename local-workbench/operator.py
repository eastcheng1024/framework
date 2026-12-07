"""Local operator window for the engine. No network, accounts or vendor UI."""
import argparse
import json
from pathlib import Path
import queue
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import messagebox, ttk


class Operator:
    def __init__(self, root, runner, procedure, python, reports):
        self.root, self.command = root, [runner, "run", procedure, python, reports, "--interactive"]
        self.child, self.messages, self.forms = None, queue.Queue(), {}
        root.title("本地测试工站")
        root.geometry("900x650")
        toolbar = ttk.Frame(root, padding=12)
        toolbar.pack(fill="x")
        self.start_button = ttk.Button(toolbar, text="开始测试 / 下一件", command=self.start)
        self.start_button.pack(side="left")
        self.stop_button = ttk.Button(toolbar, text="停止", command=self.stop, state="disabled")
        self.stop_button.pack(side="left", padx=8)
        self.result = ttk.Label(toolbar, text="就绪", font=("TkDefaultFont", 18, "bold"))
        self.result.pack(side="right")
        self.report = ttk.Label(root, padding=(12, 0, 12, 8))
        self.report.pack(fill="x")
        self.prompts = ttk.Frame(root, padding=(12, 0, 12, 8))
        self.prompts.pack(fill="x")
        self.log = tk.Text(root, state="disabled", wrap="word", height=16)
        self.log.pack(fill="both", expand=True, padx=12, pady=(0, 12))
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(40, self.poll)

    def start(self):
        if self.child is not None:
            return
        try:
            self.child = subprocess.Popen(self.command, text=True, encoding="utf-8", bufsize=1,
                                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        except OSError as error:
            messagebox.showerror("无法启动测试", str(error), parent=self.root)
            return
        self.start_button.config(state="disabled")
        self.stop_button.config(state="normal")
        self.result.config(text="运行中")
        self.report_path, self.outcome, self.finished, self.report_error = None, None, False, None
        self.report.config(text="本地日志：等待完成")
        self.log.config(state="normal")
        self.log.delete("1.0", "end")
        self.log.config(state="disabled")
        threading.Thread(target=self.read, args=(self.child,), daemon=True).start()

    def read(self, child):
        for line in child.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                message = {"type": "diagnostic", "message": line.rstrip()}
            self.messages.put(message)
        code = child.wait()
        child.stdout.close()
        child.stdin.close()
        self.messages.put({"type": "process_end", "code": code})

    def send(self, message):
        if self.child is not None:
            try:
                self.child.stdin.write(json.dumps(message) + "\n")
                self.child.stdin.flush()
            except (OSError, ValueError):
                self.line("执行进程已退出")

    def stop(self):
        self.send({"type": "stop"})
        self.stop_button.config(state="disabled")

    def close(self):
        if self.child is not None:
            if messagebox.askyesno("测试仍在运行", "停止测试，并等待清理完成？", parent=self.root):
                self.stop()
        else:
            self.root.destroy()

    def line(self, text):
        self.log.config(state="normal")
        self.log.insert("end", f"{text}\n")
        if int(self.log.index("end-1c").split(".")[0]) > 3000:
            self.log.delete("1.0", "250.0")
        self.log.see("end")
        self.log.config(state="disabled")

    def prompt(self, event):
        request = event["request_id"]
        config = event.get("config", {})
        frame = ttk.LabelFrame(self.prompts, text=event.get("phase_key", "操作员输入"), padding=8)
        frame.pack(fill="x", pady=3)
        values, displays = {}, {}
        first = None
        inputs = event.get("components", config.get("components", []))
        needs_submit = event["type"] == "identify_request" or bool(config.get("requires_input"))
        for component in inputs:
            key = component["key"]
            value = component.get("value", component.get("default_value", ""))
            ttk.Label(frame, text=component.get("label") or key).pack(anchor="w")
            if not component.get("is_input") or component.get("locked"):
                label = ttk.Label(frame, text=str(value))
                label.pack(anchor="w")
                displays[key] = label
                continue
            needs_submit = True
            kind = component.get("type")
            var = tk.StringVar(value=str(value))
            if kind in {"select", "radio"}:
                options = {item["label"]: item["value"] for item in (component.get("options") or [])}
                var.set(next((label for label, val in options.items() if val == value), ""))
                field = ttk.Combobox(frame, values=list(options), textvariable=var, state="readonly")
                values[key] = lambda v=var, o=options: str(o.get(v.get(), ""))
            elif kind in {"multiselect", "checklist"}:
                opts = component.get("options") or []
                field = tk.Listbox(frame, selectmode="multiple", exportselection=False, height=min(5, max(1, len(opts))))
                for index, option in enumerate(opts):
                    field.insert("end", option["label"])
                    if isinstance(value, list) and option["value"] in value:
                        field.selection_set(index)
                values[key] = lambda w=field, o=opts: ",".join(o[i]["value"] for i in w.curselection())
            elif kind == "switch":
                var.set("true" if value is True or value == "true" else "false")
                field = ttk.Checkbutton(frame, variable=var, onvalue="true", offvalue="false", text="启用")
                values[key] = var.get
            elif kind == "textarea":
                field = tk.Text(frame, height=3)
                field.insert("1.0", str(value))
                values[key] = lambda w=field: w.get("1.0", "end-1c")
            else:
                field = ttk.Entry(frame, textvariable=var)
                values[key] = var.get
            field.pack(fill="x", pady=(0, 4))
            if first is None:
                first = field
        def submit(_event=None):
            self.send({"type": "respond", "request_id": request,
                       "values": {key: get() for key, get in values.items()}})
        if needs_submit:
            ttk.Button(frame, text="继续", command=submit).pack(anchor="e")
        if first is not None:
            first.focus_set()
            if not isinstance(first, tk.Text):
                first.bind("<Return>", submit)
        for name in (config.get("panel") or {}).get("events", []):
            ttk.Button(frame, text=name, command=lambda n=name:
                       self.send({"type": "press", "request_id": request, "name": n})).pack(anchor="w")
        self.forms[request] = frame, event.get("job_id"), displays

    def drop_prompt(self, request):
        form = self.forms.pop(request, None)
        if form:
            form[0].destroy()

    def handle(self, event):
        kind = event.get("type")
        if kind in {"identify_request", "ui_request"}:
            self.prompt(event)
        elif kind == "response_accepted":
            self.drop_prompt(event["request_id"])
        elif kind == "local_unit":
            for request, (_, job, _) in list(self.forms.items()):
                if job is None:
                    self.drop_prompt(request)
        elif kind == "ui_update":
            if event.get("action") == "set_value":
                payload = event.get("data", {})
                if isinstance(payload, str):
                    payload = json.loads(payload)
                for _, job, displays in self.forms.values():
                    key = payload.get("id")
                    if job == event.get("job_id") and key in displays:
                        displays[key].config(text=str(payload.get("value", "")))
        elif kind == "job_complete":
            for request, (_, job, _) in list(self.forms.items()):
                if job == event["job_id"]:
                    self.drop_prompt(request)
            self.line(f"{event['phase_name']}: {event['outcome'].upper()}")
        elif kind == "measurement_recorded":
            self.line(f"{event['name']}: {event.get('value')} {event.get('unit') or ''}")
        elif kind in {"response_error", "local_error", "diagnostic", "phase_log_line", "input_error"}:
            self.line(event.get("message") or event.get("error") or event.get("errors") or str(event))
        elif kind == "local_run":
            self.report_path = event["report"]
        elif kind == "local_outcome":
            self.outcome = event["outcome"]
        elif kind == "local_finished":
            self.finished = True
            self.report_error = event.get("report_error")
        elif kind == "process_end":
            for request in list(self.forms):
                self.drop_prompt(request)
            self.child = None
            self.start_button.config(state="normal")
            self.stop_button.config(state="disabled")
            if self.outcome is None:
                self.result.config(text="ERROR")
            else:
                self.result.config(text=self.outcome.upper())
            if self.report_error:
                self.report.config(text=f"本地日志保存失败：{self.report_error}")
            elif self.finished and self.report_path:
                self.report.config(text=f"本地日志：{self.report_path}")
            else:
                self.report.config(text="本地日志未确认保存")

    def poll(self):
        for _ in range(100):
            try:
                event = self.messages.get_nowait()
            except queue.Empty:
                break
            try:
                self.handle(event)
            except (KeyError, TypeError, ValueError, tk.TclError) as error:
                self.line(f"界面事件处理失败：{error}")
                self.stop()
        self.root.after(40, self.poll)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runner", required=True)
    parser.add_argument("--python", default=sys.executable)
    parser.add_argument("--reports", default="local-results")
    parser.add_argument("procedure")
    args = parser.parse_args()
    root = tk.Tk()
    Operator(root, str(Path(args.runner).resolve()), str(Path(args.procedure).resolve()),
             str(Path(args.python).absolute()), str(Path(args.reports).resolve()))
    root.mainloop()


if __name__ == "__main__":
    main()
