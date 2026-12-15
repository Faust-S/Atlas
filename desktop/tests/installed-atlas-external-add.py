"""One synthetic installed external add-only route. Existing Atlas UIA and Native Store.
Never writes the Store, never chooses replacement, no private inputs or installer delivery.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import win32gui
import win32process
from pywinauto import keyboard
from pywinauto.controls.uiawrapper import NoPatternInterfaceError

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
assert os.environ.get("GITHUB_ACTIONS") == "true", "Only the disposable qualification runner"
ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ["ATLAS_EXTERNAL_NATIVE_DIR"]).resolve()
EXTERNAL = OUT / "external.iwxa"
INVALID = OUT / "tampered.iwxa"
REEXPORT = OUT / "reexport.iwxa"
INPUT = OUT / "plan-input.json"
assert EXTERNAL.is_file() and INVALID.is_file() and not REEXPORT.exists()
# The original visual driver reads this variable at import time.
os.environ["ATLAS06_VISUAL_IWXA"] = str(EXTERNAL)
spec = importlib.util.spec_from_file_location("atlas_external_existing_ui", Path(__file__).with_name("installed-atlas11-v6-design.py"))
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)
v, d = native.v, native.d
click = native.click_named
PROJECT = "Heat exchanger maintenance"
WORK = "Dismantle equipment"
OWNER = "Existing independent owner project"
records = {}

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def capture(stage):
    assert stage not in records
    index = d.STORE / "head.json"
    raw = index.read_bytes()
    head = json.loads(raw)
    assert head["schema"] == "atlas.store/1"
    root = head["root"]
    assert root["schema"] == "atlas.project/1" and root["revision"] == head["revision"]
    assert "projects" not in root
    assert sha(json.dumps(root, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) == head["rootSha256"]
    projects = []
    for ref in head["projects"]:
        digest = ref["sha256"]
        assert len(digest) == 64 and all(ch in "0123456789abcdef" for ch in digest)
        data = (d.STORE / "blocks" / (digest + ".json")).read_bytes()
        assert sha(data) == digest
        project = json.loads(data)
        assert project["id"] == ref["id"]
        projects.append(project)
    assert len({p["id"] for p in projects}) == len(projects)
    assert index.read_bytes() == raw, "Head changed during observation"
    records[stage] = {"headSha":sha(raw), "head":head, "snapshot":{**root, "projects":projects}}
    print("ATLAS_EXTERNAL_NATIVE_CHECKPOINT",stage,head["generation"],head["revision"],sha(raw),flush=True)
    return records[stage]

def same(stage, previous):
    assert capture(stage)["headSha"] == records[previous]["headSha"], "Unexpected saved write: " + stage

def launch():
    d.launch()
    win32gui.MoveWindow(d.handle, 0, 0, 820, 650, True)
    d.activate()
    d.wait_text("\u041d\u0430\u0441\u0442\u0440\u043e\u0438\u0442\u044c \u0434\u0430\u0448\u0431\u043e\u0440\u0434",45)

def picker(title, path=None):
    until = time.monotonic() + 35
    while time.monotonic() < until:
        matches = []
        def visit(hwnd, _):
            if (win32gui.IsWindowVisible(hwnd) and win32gui.GetClassName(hwnd) == "#32770"
                and win32gui.GetWindowText(hwnd) == title
                and win32process.GetWindowThreadProcessId(hwnd)[1] == d.process.pid):
                matches.append(hwnd)
            return True
        win32gui.EnumWindows(visit, None)
        assert len(matches) <= 1, "Ambiguous file picker"
        if matches:
            hwnd = matches[0]
            win32gui.SetForegroundWindow(hwnd)
            assert win32gui.GetForegroundWindow() == hwnd
            if path is None:
                keyboard.send_keys("{ESC}")
            else:
                value = str(path)
                assert not any(ch in value for ch in "~%^+{}()")
                keyboard.send_keys("%n")
                keyboard.send_keys("^a")
                keyboard.send_keys(value, with_spaces=True)
                keyboard.send_keys("{ENTER}")
            return
        time.sleep(.2)
    raise AssertionError("Owned native file picker not found: " + title)

def file_action(command):
    click("\u0424\u0430\u0439\u043b","Button")
    click(command,"Button")

def open_archive(path=None):
    file_action("\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0430\u0440\u0445\u0438\u0432 .iwxa")
    picker("\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0430\u0440\u0445\u0438\u0432 \u043f\u0440\u043e\u0435\u043a\u0442\u043e\u0432 IWXA",path)

def add_available():
    return any(e.window_text()=="\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u043f\u0440\u043e\u0435\u043a\u0442\u044b \u0432 \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a" and e.is_visible() and e.is_enabled()
               for e in d.window().descendants(control_type="Button"))

def open_work():
    click("\u041f\u043e\u0440\u0442\u0444\u0435\u043b\u044c","Button")
    d.activate()
    keyboard.send_keys("^k")
    d.set_text("\u041d\u0430\u0439\u0442\u0438 \u043f\u0440\u043e\u0435\u043a\u0442 \u043f\u043e \u0440\u0430\u0431\u043e\u0442\u0435, \u044d\u0442\u0430\u043f\u0443 \u0438\u043b\u0438 \u0438\u0441\u0442\u043e\u0447\u043d\u0438\u043a\u0443",PROJECT)
    d.wait_text("\u041d\u0430\u0439\u0434\u0435\u043d\u043e \u043f\u0440\u043e\u0435\u043a\u0442\u043e\u0432: 1",35)
    click("\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043d\u0430\u0439\u0434\u0435\u043d\u043d\u044b\u0439 \u043f\u0440\u043e\u0435\u043a\u0442 "+PROJECT,"Button")
    d.wait_text("\u0413\u043e\u0442\u043e\u0432\u043d\u043e\u0441\u0442\u044c \u0440\u0430\u0431\u043e\u0442 \u043f\u043e \u043f\u043b\u0430\u043d\u0443",35)
    d.activate()
    keyboard.send_keys("^1")
    d.window_title_contains(PROJECT+" \u2014 \u0422\u0430\u0431\u043b\u0438\u0446\u0430",35)
    label="\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0440\u0430\u0431\u043e\u0442\u0443 "+WORK
    d.wait_text(label,35)
    v.find_control(label,types={"Button"}).click_input()
    d.window_title_contains("\u0424\u043e\u0440\u043c\u0430: \u0420\u0430\u0431\u043e\u0442\u0430: "+WORK,25)
    assert v.editor_field("\u041d\u0430\u0437\u0432\u0430\u043d\u0438\u0435 \u0440\u0430\u0431\u043e\u0442\u044b",types=("Edit",)).get_value()==WORK

def duration_value():
    control=v.editor_field("\u041f\u043b\u0430\u043d\u043e\u0432\u0430\u044f \u0434\u043b\u0438\u0442\u0435\u043b\u044c\u043d\u043e\u0441\u0442\u044c, \u0434\u043d\u0435\u0439")
    # Native WebView2 exposes HTML number inputs as spin buttons, not EditWrapper.
    try:
        return float(control.iface_range_value.CurrentValue)
    except NoPatternInterfaceError:
        return float(control.iface_value.CurrentValue)

def qualify():
    assert v.saved_head_or_none() is None, "Native profile is not empty"
    original_sha = sha(EXTERNAL.read_bytes())
    input_sha = sha(INPUT.read_bytes())
    assert input_sha == "20272a80a6aea5f5cafaca09374d1efef3af5c191b6b444faae5fdee9ae057c8", "Exact source fixture not preserved"
    launch()
    d.activate()
    keyboard.send_keys("^n")
    d.wait_text("\u041d\u0430\u0437\u0432\u0430\u043d\u0438\u0435 \u043f\u0440\u043e\u0435\u043a\u0442\u0430",35)
    v.set_editor_text("\u041d\u0430\u0437\u0432\u0430\u043d\u0438\u0435 \u043f\u0440\u043e\u0435\u043a\u0442\u0430",OWNER)
    v.find_control("\u041f\u0440\u0438\u043c\u0435\u043d\u0438\u0442\u044c \u043a \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a\u0443",types={"Button"}).click_input()
    v.await_no_form()
    d.wait_text(OWNER,35)
    assert v.saved_head_or_none() is None
    click("\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c","Button")
    v.await_saved(None)
    baseline = capture("baseline")
    assert len(baseline["snapshot"]["projects"])==1 and baseline["snapshot"]["projects"][0]["name"]==OWNER
    click("\u041f\u043e\u0440\u0442\u0444\u0435\u043b\u044c","Button")
    open_archive()
    d.wait_text("\u041e\u0442\u043a\u0440\u044b\u0442\u0438\u0435 \u0430\u0440\u0445\u0438\u0432\u0430 .iwxa \u043e\u0442\u043c\u0435\u043d\u0435\u043d\u043e.",30)
    same("picker-cancel","baseline")
    open_archive(EXTERNAL)
    d.wait_text("\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u043f\u0440\u043e\u0435\u043a\u0442\u044b \u0432 \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a",35)
    click("\u041e\u0442\u043c\u0435\u043d\u0438\u0442\u044c \u0438\u043c\u043f\u043e\u0440\u0442","Button")
    same("preview-cancel","baseline")
    open_archive(INVALID)
    d.wait_text("\u043a\u043e\u043d\u0442\u0440\u043e\u043b\u044c\u043d\u0430\u044f \u0441\u0443\u043c\u043c\u0430 \u0444\u0430\u0439\u043b\u0430 \u043d\u0435 \u0441\u043e\u0432\u043f\u0430\u0434\u0430\u0435\u0442",35)
    assert not add_available()
    same("invalid-refused","baseline")
    open_archive(EXTERNAL)
    d.wait_text("\u041c\u043e\u0436\u043d\u043e \u0434\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u043f\u0440\u043e\u0435\u043a\u0442\u044b \u0431\u0435\u0437 \u0437\u0430\u043c\u0435\u043d\u044b",35)
    click("\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u043f\u0440\u043e\u0435\u043a\u0442\u044b \u0432 \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a","Button")
    d.wait_text("\u0414\u043e\u0431\u0430\u0432\u043b\u0435\u043d\u043e \u043f\u0440\u043e\u0435\u043a\u0442\u043e\u0432: 1.",35)
    same("add-draft","baseline")
    click("\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c","Button")
    v.await_saved(baseline["head"])
    added = capture("added")
    assert len(added["snapshot"]["projects"])==2
    open_archive(EXTERNAL)
    d.wait_text("\u041f\u0440\u043e\u0435\u043a\u0442\u044b \u0441 \u0442\u0430\u043a\u0438\u043c\u0438 \u0438\u0434\u0435\u043d\u0442\u0438\u0444\u0438\u043a\u0430\u0442\u043e\u0440\u0430\u043c\u0438 \u0443\u0436\u0435 \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u044e\u0442",35)
    assert not add_available()
    click("\u041e\u0442\u043c\u0435\u043d\u0438\u0442\u044c \u0438\u043c\u043f\u043e\u0440\u0442","Button")
    same("duplicate-cancel","added")
    # Verify the completed add phase before any later UI action can fail.
    assert sha(EXTERNAL.read_bytes())==original_sha and sha(INPUT.read_bytes())==input_sha
    (OUT/"checkpoints.json").write_text(json.dumps({"records":records,"inputSha":input_sha,"externalSha":original_sha},ensure_ascii=False),encoding="utf-8")
    subprocess.run(["node",str(Path(__file__).with_name("verify-external-add-native.mjs")),str(OUT),"--added-only"],cwd=ROOT,check=True)
    open_work()
    assert duration_value()==3
    v.set_editor_text("\u041f\u043b\u0430\u043d\u043e\u0432\u0430\u044f \u0434\u043b\u0438\u0442\u0435\u043b\u044c\u043d\u043e\u0441\u0442\u044c, \u0434\u043d\u0435\u0439","5")
    v.find_control("\u041f\u0440\u0438\u043c\u0435\u043d\u0438\u0442\u044c \u043a \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a\u0443",types={"Button"}).click_input()
    v.await_no_form()
    d.wait_text("\u0420\u0430\u0431\u043e\u0442\u0430 \u0438\u0437\u043c\u0435\u043d\u0435\u043d\u0430 \u0432 \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a\u0435.",35)
    same("edit-draft","added")
    click("\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c","Button")
    v.await_saved(added["head"])
    edited = capture("edited")
    file_action("\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u0430\u0440\u0445\u0438\u0432 .iwxa")
    picker("\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u0430\u0440\u0445\u0438\u0432 \u043f\u0440\u043e\u0435\u043a\u0442\u043e\u0432 IWXA",REEXPORT)
    end = time.monotonic()+35
    while time.monotonic()<end:
        if REEXPORT.is_file() and REEXPORT.stat().st_size>100:
            break
        time.sleep(.25)
    else:
        raise AssertionError("Native export not created")
    same("exported","edited")
    pid = d.process.pid
    previous = d.process
    d.stop()
    assert previous.poll() is not None
    launch()
    assert d.process.pid!=pid, "Cold process restart not witnessed"
    open_work()
    assert duration_value()==5
    click("\u0417\u0430\u043a\u0440\u044b\u0442\u044c \u0440\u0435\u0434\u0430\u043a\u0442\u043e\u0440","Button")
    v.await_no_form()
    same("reopened","edited")
    assert sha(EXTERNAL.read_bytes())==original_sha and sha(INPUT.read_bytes())==input_sha
    (OUT/"checkpoints.json").write_text(json.dumps({"records":records,"pidBefore":pid,"pidAfter":d.process.pid,"inputSha":input_sha,"externalSha":original_sha},ensure_ascii=False),encoding="utf-8")
    subprocess.run(["node",str(Path(__file__).with_name("verify-external-add-native.mjs")),str(OUT)],cwd=ROOT,check=True)
    print("ATLAS_EXTERNAL_NATIVE_ADD_ONLY_PASS",flush=True)

if __name__ == "__main__":
    try:
        qualify()
    except Exception as error:
        print("ATLAS_EXTERNAL_NATIVE_ADD_ONLY_HOLD",repr(error),flush=True)
        try:
            v.capture("external-add-only-failure")
        except Exception:
            pass
        raise
    finally:
        d.stop()
