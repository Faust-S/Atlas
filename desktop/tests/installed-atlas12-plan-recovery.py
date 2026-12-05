"""Installed Atlas deadline recovery: real IWXA import and real UIA.
The joint reduction of three parallel critical Works is calculated on the
same current plan. A normal proposal is drafted, saved, approved, applied
and restored. No test IPC, browser automation or Store injection.
"""
import importlib.util
import json
import os
import sys
import time
import zipfile
from pathlib import Path
import win32gui
from pywinauto import keyboard

sys.stdout.reconfigure(encoding='utf-8',errors='replace')
source=Path(__file__).with_name('installed-atlas12-plan-alternatives.py')
spec=importlib.util.spec_from_file_location('atlas_recovery_driver',source)
base=importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
native,v,d,click,find=base.native,base.v,base.d,base.click,base.find
ARCHIVE=Path(os.environ['ATLAS12_PLAN_ALTERNATIVES_IWXA'])
PROJECT='Плановая загрузка оборудования'
TITLE='Пересмотр срока: Совместный вариант'

def launch():
    d.launch()
    win32gui.MoveWindow(d.handle,0,0,820,650,True)
    d.activate()
    d.wait_text('Настроить дашборд',45)

def open_project():
    native.click_named('Портфель','Button')
    native.click_named('Показать или скрыть левую панель','Button')
    d.set_text('Найти проект по работе, этапу или источнику',PROJECT)
    d.wait_text('Найдено проектов: 1',35)
    native.click_named('Открыть найденный проект '+PROJECT,'Button')
    d.wait_text('Готовность работ по плану',35)
    native.click_named('Показать или скрыть левую панель','Button')
    native.click_named('Изменения и решения','Button')
    d.wait_text('Предложения и утверждённые изменения',35)

def fill(name,value):
    control=find(name)
    control.click_input()
    keyboard.send_keys('^a')
    keyboard.send_keys(value,with_spaces=True)
    time.sleep(.35)

def require_visible_now(name,scope=None):
    """Verify navigation reached a real visible UIA element without scrolling."""
    wanted=''.join(name.split())
    until=time.monotonic()+6
    while time.monotonic()<until:
        left,top=win32gui.ClientToScreen(d.handle,(0,0))
        _,_,width,height=win32gui.GetClientRect(d.handle)
        root=d.window()
        if scope:
            groups=[g for g in root.descendants(control_type='Group') if str(g.window_text() or '')==scope]
            if len(groups)>1:raise AssertionError('Ambiguous recovery detail '+scope)
            if not groups:
                time.sleep(.2)
                continue
            root=groups[0]
        for e in root.descendants():
            if ''.join(str(e.window_text() or '').split())!=wanted or not e.is_visible():continue
            r=e.rectangle()
            if r.width()>0 and r.height()>0 and r.left>=left+4 and r.right<=left+width-4 and r.top>=top+4 and r.bottom<=top+height-4:
                return e
        time.sleep(.2)
    raise AssertionError('Recovery navigation did not expose '+name)

def require_comparison_start(count):
    """Require real result rows immediately after the action, without UIA scrolling."""
    status=require_visible_now('Рассчитано вариантов: '+str(count)+' из '+str(count))
    heading=require_visible_now('Сопоставление вариантов восстановления срока')
    baseline=require_visible_now('Текущий план')
    _,top=win32gui.ClientToScreen(d.handle,(0,0))
    _,_,_,height=win32gui.GetClientRect(d.handle)
    assert status.rectangle().top<=top+height*.35,'Recovery results stayed at the bottom of the window'
    assert status.rectangle().top<=heading.rectangle().top<=baseline.rectangle().top,'Recovery summary ordering invalid'


def qualify():
    assert ARCHIVE.is_file()
    with zipfile.ZipFile(ARCHIVE) as z:
        assert json.loads(z.read('manifest.json'))['format']=='iwxa.package'
        snapshot=json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    project=next(p for p in snapshot['projects'] if p['name']==PROJECT)
    child=next(p for p in snapshot['projects'] if p['id']!=project['id'])
    critical={w['id'] for w in project['items'] if w['estimateDays']==3}
    assert len(critical)==3 and project['dueDate']=='2026-11-25'
    previous=d.head()
    v.ARCHIVE=ARCHIVE
    launch()
    native.click_named('Портфель','Button')
    native.click_named('Файл','Button')
    d.wait_text('Открыть архив .iwxa',25)
    native.click_named('Открыть архив .iwxa','Button')
    v.choose_archive()
    d.wait_text('Заменить портфель в черновике',35)
    assert d.head()==previous
    native.click_named('Заменить портфель в черновике','Button')
    assert d.head()==previous
    native.click_named('Сохранить','Button')
    saved=v.await_saved(previous)
    assert base.stored_project(saved,project['id'])==project
    d.stop()
    launch()
    assert d.head()==saved
    open_project()
    click('Проверить восстановление срока')
    find('Контрольный срок: 2026-11-25',contains=True)
    find('Критических работ: 3',contains=True)
    # Critical Work sorts ahead of noncritical Work. Selecting each current
    # first available entry uses real controls, not fixture IDs or DOM hooks.
    for i in range(1,4):
        click('Добавить работу для расчёта')
        d.wait_text('Работ включено: '+str(i)+' из 4.',35)
        fill('Длительность варианта '+str(i),'2')
    # Reopen the first compact row and verify that its entered estimate
    # survived editing the later rows; then leave it folded for comparison.
    click('Изменить параметры варианта 1')
    first=find('Длительность варианта 1')
    try:
        entered=first.iface_range_value.CurrentValue
    except Exception:
        entered=first.iface_value.CurrentValue
    assert float(entered)==2
    click('Свернуть параметры варианта 1')
    click('Рассчитать восстановление срока')
    require_comparison_start(4)
    assert d.head()==saved,'Automatic comparison navigation wrote to Native Store'
    v.capture('atlas-recovery-overview-initial-position-820')
    print('ATLAS_RECOVERY_OVERVIEW_INITIAL_POSITION_PASS',flush=True)
    native.click_named('К параметрам расчёта','Button')
    require_visible_now('Параметры восстановления срока')
    assert d.head()==saved,'Returning to parameters wrote to Native Store'
    click('Изменить параметры варианта 1')
    first=find('Длительность варианта 1')
    try:
        entered=first.iface_range_value.CurrentValue
    except Exception:
        entered=first.iface_value.CurrentValue
    assert float(entered)==2,'Parameter navigation lost an entered estimate'
    click('Свернуть параметры варианта 1')
    click('Рассчитать восстановление срока')
    require_comparison_start(4)
    assert d.head()==saved
    print('ATLAS_RECOVERY_OVERVIEW_PARAMETERS_RETURN_PASS',flush=True)
    find('Рассчитано вариантов: 4 из 4',contains=True)
    find('Контрольный срок достигнут по расчёту',contains=True)
    find('Финиш варианта: 2026-11-25; оставшееся отставание: 0 дн.',contains=True)
    find('Календарная цель достигнута, но ресурсные ограничения не устранены.',contains=True)
    assert d.head()==saved,'Deadline comparison wrote to Native Store'
    # Explicitly add a sequence alternative on the current plan. A new
    # dependency must be treated as an assumption, not silently applied.
    click('Уточнить порядок работ')
    click('Включить добавление связи')
    click('Рассчитать восстановление срока')
    find('Рассчитано вариантов: 5 из 5',contains=True)
    find('Финиш позже',contains=True)
    assert d.head()==saved
    click('Убрать связь из расчёта 1')
    click('Скрыть выбор связей')
    click('Рассчитать восстановление срока')
    find('Рассчитано вариантов: 4 из 4',contains=True)
    find('Контрольный срок достигнут по расчёту',contains=True)
    # The new summary must be visible and its ordinary action must reveal
    # the selected detail, not just leave the old proposal buttons reachable.
    find('Сопоставление вариантов восстановления срока',contains=False)
    v.capture('atlas-recovery-overview-820')
    find('К подробностям варианта Совместный вариант','Button')
    click('К подробностям варианта Совместный вариант')
    detail='Подробности варианта Совместный вариант'
    require_visible_now('Совместный вариант',scope=detail)
    find('Финиш варианта: 2026-11-25; оставшееся отставание: 0 дн.',contains=True,scope=detail)
    find('Календарная цель достигнута, но ресурсные ограничения не устранены.',contains=True,scope=detail)
    assert d.head()==saved,'Recovery overview navigation wrote to Native Store'
    v.capture('atlas-recovery-overview-selected-820')
    click('К сравнению вариантов: Совместный вариант',scope=detail)
    require_comparison_start(4)
    assert d.head()==saved,'Returning to recovery comparison changed the plan'
    print('ATLAS_RECOVERY_OVERVIEW_NATIVE_NAVIGATION_PASS',flush=True)
    fill('Обоснование восстановления срока','Three planned estimates reviewed by owner')
    v.capture('atlas-recovery-compare-820')
    click('Подготовить заявку: Совместный вариант')
    d.wait_text('Заявка на пересмотр срока подготовлена в черновике.',35)
    assert d.head()==saved,'Proposal creation bypassed explicit Save'
    native.click_named('Сохранить','Button')
    drafted=v.await_saved(saved)
    p=base.stored_project(drafted,project['id'])
    assert p['items']==project['items'] and p['dependencies']==project['dependencies']
    assert p['planBaselines']==project['planBaselines'] and p['decisions']==project['decisions']
    assert p['changes'][:-1]==project['changes']
    proposal=p['changes'][-1]
    assert proposal['title']==TITLE and proposal['status']=='proposed' and not proposal.get('planAppliedAt')
    actions=proposal['planAmendments']
    assert len(actions)==3 and {a['itemId'] for a in actions}==critical
    assert all(a['kind']=='work' and a['before']['estimateDays']==3 and a['after']['estimateDays']==2 for a in actions)
    assert base.stored_project(drafted,child['id'])==child
    print('ATLAS12_NATIVE_RECOVERY_PROPOSAL_SAVE_PASS',flush=True)
    d.stop()
    launch()
    assert d.head()==drafted and base.stored_project(drafted,project['id'])==p
    open_project()
    click('Сценарий до / после')
    d.wait_text('Финиш проекта: 2026-11-26 → 2026-11-25.',35)
    click('Решение')
    d.window_title_contains('Форма: Решение:',25)
    v.set_editor_text('Почему принято это решение?','Owner confirmed the three planned estimates')
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    assert d.head()==drafted
    click('Применить утверждённый план')
    keyboard.send_keys('{ENTER}')
    d.wait_text('План изменён в черновике.',35)
    assert d.head()==drafted
    native.click_named('Сохранить','Button')
    committed=v.await_saved(drafted)
    applied=base.stored_project(committed,project['id'])
    expected=json.loads(json.dumps(project['items']))
    for w in expected:
        if w['id'] in critical:w['estimateDays']=2
    assert applied['items']==expected
    assert applied['dueDate']==project['dueDate'] and applied['planBaselines']==project['planBaselines']
    assert applied['changes'][-1]['planAppliedAt'] and applied['changes'][:-1]==project['changes']
    assert any(x.get('kind')=='plan_application' and x.get('changeId')==proposal['id'] for x in applied['decisions'])
    assert base.stored_project(committed,child['id'])==child
    v.capture('atlas-recovery-applied-820')
    d.stop()
    launch()
    assert d.head()==committed and base.stored_project(committed,project['id'])==applied
    print('ATLAS12_NATIVE_RECOVERY_APPROVE_APPLY_COLD_RESTORE_PASS',flush=True)

if __name__=='__main__':
    try:qualify()
    except Exception as error:
        print('ATLAS12_NATIVE_RECOVERY_HOLD '+repr(error),flush=True)
        try:v.capture('atlas-recovery-failure-820')
        except Exception:pass
        raise
    finally:d.stop()
