"""Synthetic, installed Windows Atlas → Admin Center. Real user file dialogs,
ordinary draft commands, exact WorkRef readback, no signing or publication."""
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import win32con
import win32gui
import win32process
from comtypes import COMError
from pywinauto import Desktop, keyboard, mouse

sys.stdout.reconfigure(encoding='utf-8',errors='replace')

def load(name):
    spec=importlib.util.spec_from_file_location('atlas_audit_helper',Path(__file__).with_name(name))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

native=load('installed-atlas11-v6-design.py')
v,d=native.v,native.d
ROOT=Path(os.environ['ATLAS_CENTER_HANDOFF_DIR'])
CENTER=Path(os.environ['ATLAS_AUDIT_CENTER_EXE'])
CENTER_DATA=Path(os.environ['LOCALAPPDATA'])/'ru.iwxa.admin-center'/'atlas-store-v1'
HANDOFF_DRAFT=CENTER_DATA/'preparation'/'draft.json'
SENTINEL='Audit exact source reference'
PROC=None

def wait(read, label, seconds=30):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        try:
            value=read()
            if value is not None and value is not False:
                return value
        except (KeyError,COMError,FileNotFoundError,PermissionError):
            pass
        time.sleep(.18)
    raise AssertionError(label)

def pid(hwnd):
    return win32process.GetWindowThreadProcessId(hwnd)[1] if hwnd else None

def owner_chain(h,app,p):
    while h:
        if h==app or pid(h)==p:return True
        h=win32gui.GetWindow(h,win32con.GW_OWNER)
    return False

def choose_file(app,p,path,expected_title=None,diagnose=False):
    assert not any(c in str(path) for c in '~%^+{}()')
    def own_dialog():
        h=win32gui.GetForegroundWindow()
        if not h or h==app or win32gui.GetClassName(h)!='#32770' or not owner_chain(h,app,p):return None
        if expected_title is not None and win32gui.GetWindowText(h)!=expected_title:return None
        return h
    try:
        h=wait(own_dialog,'Expected owned Windows file dialog: '+str(expected_title))
    except AssertionError:
        if diagnose:
            foreground=win32gui.GetForegroundWindow()
            def classify(candidate):
                return {
                    'foreground':candidate==foreground,
                    'centerWindow':candidate==app,
                    'standardDialog':win32gui.GetClassName(candidate)=='#32770',
                    'matchesOwner':owner_chain(candidate,app,p),
                }
            dialogs=[]
            win32gui.EnumWindows(lambda item,_:dialogs.append(classify(item))
                if win32gui.IsWindowVisible(item) and
                   (item==foreground or win32gui.GetClassName(item)=='#32770') else None,None)
            print('ATLAS_CENTER_NATIVE_DIALOG_CLASSIFICATION',json.dumps(dialogs[:12]),flush=True)
        raise
    keyboard.send_keys('%n')
    keyboard.send_keys('^a')
    keyboard.send_keys(str(path),with_spaces=True)
    wrapper=Desktop(backend='uia').window(handle=h)
    wait(lambda:any(str(e.get_value()).casefold()==str(path).casefold()
                    for e in wrapper.descendants(control_type='Edit')),
         'Windows dialog filename did not match the chosen synthetic file',6)
    assert own_dialog()==h
    keyboard.send_keys('{ENTER}')
    wait(lambda:not win32gui.IsWindow(h) or not win32gui.IsWindowVisible(h),
         'Windows file dialog remained open')

def hash_bytes(b):
    return hashlib.sha256(b).hexdigest()

def store_witness():
    raw=(d.STORE/'head.json').read_bytes()
    h=json.loads(raw)
    for p in h['projects']:
        assert len(p['sha256'])==64
        assert hash_bytes((d.STORE/'blocks'/(p['sha256']+'.json')).read_bytes())==p['sha256']
    return hash_bytes(raw)

def import_atlas(path):
    before=v.saved_head_or_none()
    # The current Chrome menu exposes File as a Button (not the old summary).
    native.click_named('Файл','Button')
    native.click_named('Открыть архив .iwxa','Button')
    choose_file(d.handle,d.process.pid,path,'Открыть архив проектов IWXA')
    d.wait_text('Заменить портфель в черновике',35)
    assert v.saved_head_or_none()==before
    d.click_button('Заменить портфель в черновике')
    assert v.saved_head_or_none()==before
    d.click_button('Сохранить')
    h=v.await_saved(before)
    assert len(h['projects'])==1
    if before:assert h['revision']>before['revision']
    return h

def export_atlas(prefix):
    head=store_witness()
    for ext,name,title in (
        ('json','Сохранить копию JSON','Сохранить резервную копию Atlas JSON'),
        ('iwxa','Сохранить архив .iwxa','Сохранить архив проектов IWXA'),
    ):
        destination=ROOT/(prefix+'.'+ext)
        assert not destination.exists()
        native.click_named('Файл','Button')
        native.click_named(name,'Button')
        choose_file(d.handle,d.process.pid,destination,title)
        wait(lambda:destination.is_file() and destination.stat().st_size>0,
             'Atlas native export did not produce '+ext)
        assert store_witness()==head
    raw=json.loads((ROOT/(prefix+'.json')).read_bytes())
    with zipfile.ZipFile(ROOT/(prefix+'.iwxa')) as z:
        archived=json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    assert raw==archived and str(raw['revision'])==str(d.head()['revision'])
    return raw

def center_start():
    global PROC
    PROC=subprocess.Popen([str(CENTER)],cwd=CENTER.parent)
    def handle():
        assert PROC.poll() is None,'Center exited before its UI'
        wins=[]
        win32gui.EnumWindows(lambda h,_:wins.append(h) if pid(h)==PROC.pid and
                             win32gui.IsWindowVisible(h) and win32gui.GetWindowText(h) else None,None)
        return wins[0] if len(wins)==1 else None
    h=wait(handle,'Unique installed Center window did not open',45)
    win32gui.MoveWindow(h,0,0,1110,720,True)
    return h

def center_stop(h):
    if PROC and PROC.poll() is None:
        win32gui.PostMessage(h,win32con.WM_CLOSE,0,0)
        assert PROC.wait(timeout=20)==0,'Center did not close normally'

def root(h):
    return Desktop(backend='uia').window(handle=h)

def locate(h,label,role='Button',enabled=True,offscreen=False):
    def read():
        matches=[e for e in root(h).descendants(control_type=role) if
                 str(e.window_text() or '').strip()==label and (offscreen or e.is_visible()) and
                 (not enabled or e.is_enabled())]
        return matches[0] if len(matches)==1 else None
    try:
        return wait(read,'No unique Center '+role+': '+label)
    except AssertionError:
        nodes=root(h).wrapper_object().element_info.descendants()
        names=[(n.control_type,n.name[:84]) for n in nodes if n.name and n.control_type in
               ('Window','Document','Button','Edit','ComboBox')]
        print('ATLAS_CENTER_UI_LABELS',repr(names[:36]),flush=True)
        raise

def physical(h,e):
    try:e.iface_scroll_item.ScrollIntoView()
    except (COMError,AttributeError):pass
    e.set_focus()
    point=wait(lambda:native.physical_button_point(e)
               if win32gui.GetForegroundWindow()==h and
               e.element_info.element.CurrentHasKeyboardFocus else None,
               'No unobstructed physical hit for focused Center control',8)
    mouse.click(button='left',coords=point)

def click(h,label):
    physical(h,locate(h,label,offscreen=True))

def text(h,fragment):
    wait(lambda:any(fragment in str(e.name or '') for e in root(h).wrapper_object().element_info.descendants()),
         'Center did not display: '+fragment)

def fill(h,label,value):
    e=locate(h,label,'Edit',offscreen=True)
    # The start form can be below the dashboard; use the editable
    # control's real accessibility focus to bring it into view.
    e.set_focus()
    wait(lambda:win32gui.GetForegroundWindow()==h and
         e.element_info.element.CurrentHasKeyboardFocus,
         'Center field did not receive foreground keyboard focus: '+label,6)
    keyboard.send_keys('^a')
    keyboard.send_keys(value,with_spaces=True)
    wait(lambda:e.get_value()==value,'Center typed value did not match: '+label,6)

def choose_in_center(h,filename):
    label='Открыть портфель Atlas'
    # The workspace form sits higher on this scrollable page. Resolve the unique
    # enabled button even when it is initially outside the WebView viewport.
    e=locate(h,label,offscreen=True)
    try:e.iface_scroll_item.ScrollIntoView()
    except (COMError,AttributeError):pass
    e.set_focus()
    def focused_in_window():
        if (win32gui.GetForegroundWindow()!=h or not e.is_visible() or
                not e.element_info.element.CurrentHasKeyboardFocus):
            return False
        rect=e.rectangle()
        if rect.width()<=0 or rect.height()<=0:
            return False
        hit=win32gui.WindowFromPoint(((rect.left+rect.right)//2,(rect.top+rect.bottom)//2))
        return hit!=0 and win32gui.GetAncestor(hit,win32con.GA_ROOT)==h
    wait(focused_in_window,'Center file button did not become visible and focused',8)
    print('ATLAS_CENTER_NATIVE_FILE_BUTTON_FOCUSED',flush=True)
    point=wait(lambda:native.physical_button_point(e) if focused_in_window() else None,
               'No unobstructed physical hit on Center file button',8)
    mouse.click(button='left',coords=point)
    print('ATLAS_CENTER_NATIVE_FILE_BUTTON_PHYSICAL_CLICK',flush=True)
    choose_file(h,PROC.pid,ROOT/filename,diagnose=True)
    print('ATLAS_CENTER_NATIVE_OWNED_DIALOG_ACCEPTED',flush=True)
    # UIA can expose a React label and the adjacent filename as separate
    # text nodes. Require both the product's success notice and the marked
    # filename, without claiming success solely because the picker closed.
    def accepted_copy():
        nodes=root(h).wrapper_object().element_info.descendants()
        names=[' '.join(str(n.name or '').split()) for n in nodes]
        page=' '.join(n for n in names if n)
        if 'Портфель Atlas прочитан:' in page and 'Открыта копия: '+filename in page:
            return True
        return False
    try:
        wait(accepted_copy,'Center did not confirm portfolio contents for '+filename)
    except AssertionError:
        nodes=root(h).wrapper_object().element_info.descendants()
        page=' '.join(' '.join(str(n.name or '').split()) for n in nodes)
        # Report only known product-status categories, never UI contents.
        statuses={
            'readNotice':'Портфель Atlas прочитан:',
            'copyLabel':'Открыта копия:',
            'filename':filename,
            'invalidType':'Выберите архив проектов .iwxa',
            'size':'Файл проекта пуст или превышает',
            'invalidArchive':'Не удалось открыть архив .iwxa.',
            'invalidSnapshot':'Не удалось прочитать портфель Atlas.',
            'digestUnavailable':'Не удалось сравнить содержимое архива на этом компьютере.',
            'readerError':'Не удалось прочитать выбранный файл Atlas',
            'previousRetained':'Предыдущая копия осталась на экране',
        }
        print('ATLAS_CENTER_NATIVE_READ_CLASSIFICATION',json.dumps(
            {key:marker in page for key,marker in statuses.items()}),flush=True)
        raise
    print('ATLAS_CENTER_NATIVE_COPY_READ_PASS '+filename,flush=True)

def center_ref():
    current=json.loads(HANDOFF_DRAFT.read_bytes())
    items=[a for o in current['organizations'] for a in o['assignments'] if a['title']==SENTINEL]
    return items[0]['atlasRef'] if len(items)==1 else None

def verify():
    assert os.environ.get('GITHUB_ACTIONS')=='true','Disposable hosted runner required'
    assert v.saved_head_or_none() is None and not CENTER_DATA.exists()
    assert CENTER.is_file()
    d.launch()
    first=import_atlas(ROOT/'source-a.iwxa')
    a=export_atlas('from-atlas-a')
    project=a['projects'][0]
    old_work=project['items'][0]
    assert old_work['title']=='Audit mount fixture'
    ref={'projectId':project['id'],'workId':old_work['id'],'revision':str(first['revision'])}
    print('ATLAS_CENTER_NATIVE_OWNER_EXPORTS_PASS',flush=True)
    d.stop()
    initial_hash=store_witness()
    h=center_start()
    click(h,'Создать организацию')
    fill(h,'Название','Atlas audit organization')
    click(h,'Создать черновик организации')
    text(h,'Atlas audit organization')
    print('ATLAS_CENTER_NATIVE_ORG_FORM_PASS',flush=True)
    click(h,'Планы Atlas')
    fill(h,'Название рабочей области','Audit work workspace')
    click(h,'Добавить')
    choose_in_center(h,'from-atlas-a.json')
    choose_in_center(h,'from-atlas-a.iwxa')
    text(h,'Содержимое портфеля совпадает с предыдущей копией.')
    # Center selects the one imported project itself. Clicking its card
    # would open a separate inspector, which is not needed for file linking.
    text(h,'Audit handoff project')
    select=locate(h,'Рабочая область для файла Atlas','ComboBox',offscreen=True)
    physical(h,select)
    keyboard.send_keys('{HOME}{DOWN}{ENTER}{TAB}')
    click(h,'Связать с планом')
    text(h,'Связь с редакцией файла подтверждена')
    click(h,'Подготовить поручение: Audit mount fixture')
    fill(h,'Что нужно сделать',SENTINEL)
    fill(h,'Критерии приёмки','Exact synthetic work reference')
    click(h,'Сохранить черновик')
    click(h,'Сохранить на компьютере')
    assert wait(center_ref,'Center did not persist the linked draft')==ref
    assert store_witness()==initial_hash
    center_stop(h)
    print('ATLAS_CENTER_NATIVE_PAIR_EXACT_WORKREF_PASS',flush=True)
    d.launch()
    second=import_atlas(ROOT/'source-b.iwxa')
    b=export_atlas('from-atlas-b')
    d.stop()
    assert b['projects'][0]['items'][0]['id']==ref['workId']
    assert b['projects'][0]['items'][0]['title']=='Audit mount and check fixture'
    assert second['revision']>first['revision']
    new_hash=store_witness()
    h=center_start()
    click(h,'Планы Atlas')
    text(h,'Файл Atlas не открыт')
    choose_in_center(h,'from-atlas-b.iwxa')
    text(h,'Старые ссылки сохранены.')
    text(h,'Audit handoff project')
    assert center_ref()==ref
    assert not locate(h,'Подготовить поручение: Audit mount and check fixture','Button',enabled=False,offscreen=True).is_enabled()
    choose_in_center(h,'from-atlas-b.json')
    text(h,'Содержимое портфеля совпадает с предыдущей копией.')
    assert center_ref()==ref and store_witness()==new_hash
    center_stop(h)
    print('ATLAS_CENTER_NATIVE_PAIR_COLD_STALE_REF_PASS',flush=True)

if __name__=='__main__':
    try:
        verify()
    finally:
        if d.process is not None:
            d.stop()
        if PROC is not None and PROC.poll() is None:
            PROC.terminate()
            PROC.wait(timeout=10)
