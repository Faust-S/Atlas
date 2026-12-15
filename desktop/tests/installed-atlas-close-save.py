"""Windows installed Atlas close/save/discard check on an empty disposable runner."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path

import win32con
import win32file
import win32gui
import win32process
from pywinauto import keyboard

assert os.environ.get("GITHUB_ACTIONS") == "true", "Disposable runner only"
spec = importlib.util.spec_from_file_location("atlas_close_existing_ui",
    Path(__file__).with_name("installed-atlas11-v6-design.py"))
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)
v, d = native.v, native.d
HEADER = d.STORE / "head.json"
LOCK = d.STORE / "atlas.lock"

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def witness():
    before = digest(HEADER)
    manifest = json.loads(HEADER.read_bytes())
    for project in manifest["projects"]:
        sha = project["sha256"]
        assert digest(d.STORE / "blocks" / (sha + ".json")) == sha
    assert before == digest(HEADER)
    return manifest, before

def button(label):
    control = v.find_control(label, types={"Button"}, scroll=False)
    assert win32gui.GetForegroundWindow() == d.handle
    point = native.physical_button_point(control)
    assert point, "No unobstructed hit for " + label
    native.mouse.click(button="left", coords=point)

def new_project(name):
    d.activate()
    keyboard.send_keys("^n")
    d.wait_text("Название проекта", 25)
    v.set_editor_text("Название проекта", name)
    v.find_control("Применить к черновику", types={"Button"}).click_input()
    v.await_no_form()
    d.wait_text(name, 25)

def request_close():
    assert d.process.poll() is None
    assert win32process.GetWindowThreadProcessId(d.handle)[1] == d.process.pid
    win32gui.PostMessage(d.handle, win32con.WM_CLOSE, 0, 0)
    d.wait_text("Закрыть IWXA Atlas?", 20)
    assert d.process.poll() is None

def qualify():
    assert not HEADER.exists(), "Existing Atlas profile is not an empty test profile"
    assert d.APP.is_file()
    d.launch()
    new_project("Audit close baseline")
    d.activate()
    keyboard.send_keys("^s")
    v.await_saved(None)
    baseline = witness()
    assert len(baseline[0]["projects"]) == 1
    new_project("Audit close after retry")
    assert witness() == baseline, "Draft unexpectedly wrote to disk"

    request_close()
    assert LOCK.is_file() and not LOCK.is_symlink()
    # The installed process opens this existing OS file read/write before
    # locking. A read handle allowing only read sharing rejects that open
    # immediately, without holding a blocking advisory lock or editing bytes.
    guard = win32file.CreateFile(str(LOCK), win32con.GENERIC_READ,
        win32con.FILE_SHARE_READ, None, win32con.OPEN_EXISTING,
        win32con.FILE_ATTRIBUTE_NORMAL, None)
    try:
        button("Сохранить и закрыть")
        d.wait_text("Не удалось завершить закрытие", 20)
        d.wait_text("Блокировка", 8)
        assert d.process.poll() is None and witness() == baseline
        print("ATLAS_NATIVE_CLOSE_WRITE_REFUSAL_RETAINS_SAVED_HEAD_PASS", flush=True)
    finally:
        guard.Close()
    d.wait_text("Закрыть IWXA Atlas?", 8)
    button("Сохранить и закрыть")
    assert d.process.wait(timeout=25) == 0
    saved = witness()
    assert saved[0]["revision"] == baseline[0]["revision"] + 1
    assert saved[0]["generation"] != baseline[0]["generation"]
    assert len(saved[0]["projects"]) == 2
    assert set(p["sha256"] for p in baseline[0]["projects"]).issubset(
        p["sha256"] for p in saved[0]["projects"])
    d.launch()
    d.wait_text("Audit close after retry", 25)
    assert witness() == saved
    print("ATLAS_NATIVE_CLOSE_RETRY_AND_COLD_READBACK_PASS", flush=True)

    new_project("Audit close discard draft")
    assert witness() == saved
    request_close()
    button("Закрыть без сохранения")
    assert d.process.wait(timeout=25) == 0
    assert witness() == saved
    d.launch()
    d.wait_text("Audit close after retry", 25)
    assert witness() == saved
    print("ATLAS_NATIVE_CLOSE_DISCARD_UNCHANGED_PASS", flush=True)

if __name__ == "__main__":
    try:
        qualify()
    finally:
        # On failed qualification, do not answer a save prompt automatically.
        if d.process is not None and d.process.poll() is None:
            d.process.terminate()
            d.process.wait(timeout=10)
