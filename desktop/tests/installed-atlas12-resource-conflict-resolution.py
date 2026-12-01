"""One installed Atlas decision route from a known resource conflict.
Original IWXA, physical Windows UIA, ordinary proposal and native readback.
No browser automation, Store injection or test-only IPC.
"""
import importlib.util
import json
import os
import sys
import subprocess
import time
import zipfile
from pathlib import Path
import win32gui
from pywinauto import keyboard

sys.stdout.reconfigure(encoding='utf-8',errors='replace')
source=Path(__file__).with_name('installed-atlas12-plan-alternatives.py')
spec=importlib.util.spec_from_file_location('atlas_conflict_driver',source)
base=importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
native,v,d,click,find=base.native,base.v,base.d,base.click,base.find
ARCHIVE=Path(os.environ['ATLAS12_CONFLICT_RESOLUTION_IWXA'])
FOUR_ARCHIVE=Path(os.environ['ATLAS12_CONFLICT_FOUR_IWXA'])
REASON='The owner confirms the available mounting crew can take the selected job.'

def launch():
    d.launch()
    win32gui.MoveWindow(d.handle,0,0,820,650,True)
    d.activate()
    d.wait_text('Настроить дашборд',45)

def select_last(name):
    control=find(name,role='ComboBox')
    control.click_input()
    keyboard.send_keys('{END}{ENTER}')
    time.sleep(.35)

def fill(name,value):
    control=find(name,role='Edit')
    control.click_input()
    keyboard.send_keys('^a')
    keyboard.send_keys(value,with_spaces=True)
    time.sleep(.35)

def qualify():
    assert ARCHIVE.is_file()
    with zipfile.ZipFile(ARCHIVE) as z:
        assert json.loads(z.read('manifest.json'))['format']=='iwxa.package'
        original=json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    project=next(p for p in original['projects'] if p['name']=='Сборка заказов')
    other=next(p for p in original['projects'] if p['id']!=project['id'])
    a,b=project['items'][:2]
    free=next(r for r in original['resources'] if r['label']=='Свободная бригада')
    assert a['title']=='Монтаж А' and b['title']=='Монтаж Б'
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
    assert base.stored_project(saved,other['id'])==other
    d.stop()
    launch()
    assert d.head()==saved
    # Send the exact saved-head proposal through the installed executable.
    # This is the same navigation command used by Personal Agent, not test IPC.
    def cli(command,packet=None):
        return subprocess.run([str(d.APP),command],
            input=None if packet is None else json.dumps(packet,ensure_ascii=False).encode('utf-8'),
            stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=35,
            creationflags=subprocess.CREATE_NO_WINDOW)
    head=cli('--iwxa-read-planning-head')
    assert head.returncode==0,head.stderr
    pin=json.loads(head.stdout)
    source={key:pin[key] for key in ('generation','revision','snapshotSha256')}
    packet={'kind':'ATLAS_PLANNING_REVIEW/1','source':source,'reviewRef':'a'*64,
        'operation':'resource.compare','optionId':'assignment','input':{
        'resourceId':b['resourceId'],'selection':{
        'focus':{'projectId':project['id'],'workId':b['id']},
        'targetResourceIds':[free['id']],'workDelayDays':0,
        'projectDelayDays':0,'allowSequence':False}}}
    def review_state():
        read=cli('--iwxa-read-planning-head')
        assert read.returncode==0
        observed=json.loads(read.stdout)
        request={key:observed[key] for key in ('generation','revision','snapshotSha256','snapshotText')}
        request.update(operation='review.status',input={'reviewRef':packet['reviewRef'],
            'sourceRevision':source['revision'],'installationSha256':'b'*64})
        result=subprocess.run(['node',str(Path(__file__).resolve().parents[2]/'scripts'/'atlas-planning-native.mjs')],
            input=json.dumps(request,ensure_ascii=False).encode('utf-8'),stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,timeout=35,creationflags=subprocess.CREATE_NO_WINDOW)
        assert result.returncode==0,result.stderr
        return json.loads(result.stdout)['value']
    assert review_state()['state']=='NOT_OBSERVED'
    stale={**packet,'source':{**source,'snapshotSha256':'0'*64}}
    denied=cli('--iwxa-review-planning',stale)
    assert denied.returncode!=0 and json.loads(denied.stdout)['status']!='REQUEST_QUEUED'
    assert d.head()==saved
    queued=cli('--iwxa-review-planning',packet)
    assert queued.returncode==0,queued.stdout
    assert json.loads(queued.stdout)['status']=='REQUEST_QUEUED'
    d.wait_text('Предложение по плану получено.',35)
    assert d.head()==saved
    click('Рассмотреть предложение по плану')
    d.wait_text('Устранение конфликта: Монтажный участок',35)
    assert d.head()==saved
    click('Сравнить решения конфликта')
    d.wait_text('Рассчитано решений конфликта: 1; доступны для заявки: 1.',35)
    d.wait_text('Назначение: Монтажный участок → Свободная бригада; конфликт: 2 / 0 → 0 / 0 дн.',35)
    assert d.head()==saved
    v.capture('atlas-agent-planning-review-820')
    click('Закрыть устранение конфликта')
    print('ATLAS13_NATIVE_PLANNING_REVIEW_INTAKE_PASS',flush=True)
    # The dashboard and resource table must open the same decision surface.
    native.click_named('Ресурсы','Button')
    click('Устранить конфликт ресурса Монтажный участок')
    d.wait_text('Устранение конфликта: Монтажный участок',35)
    click('Закрыть устранение конфликта')
    # Use the actual day cell and exact Work on the same native surface.
    click('Показать карту загрузки')
    click('Монтажный участок, 2026-11-23: нагрузка 120%, мощность 100%. Перегрузка.')
    d.wait_text('Перегрузка: 120% из 100%; работ: 2.',35)
    click('Устранить конфликт с карты: Сборка заказов: Монтаж Б')
    d.wait_text('Устранение конфликта: Монтажный участок',35)
    assert d.head()==saved
    click('Закрыть устранение конфликта')
    # Now open the exact second Work from its project resource list.
    native.click_named('Портфель','Button')
    native.click_named('Показать или скрыть левую панель','Button')
    d.set_text('Найти проект по работе, этапу или источнику',project['name'])
    d.wait_text('Найдено проектов: 1',35)
    native.click_named('Открыть найденный проект '+project['name'],'Button')
    d.wait_text('Готовность работ по плану',35)
    native.click_named('Показать или скрыть левую панель','Button')
    native.click_named('Ресурсы','Button')
    d.wait_text('Ресурсы проекта',35)
    click('Устранить конфликт работы Монтаж Б')
    d.wait_text('Устранение конфликта: Монтажный участок',35)
    assert d.head()==saved
    click('Показать периоды конфликта работы')
    d.wait_text('Перегрузка: 2026-11-23 по 2026-11-24. Нагрузка 120%, мощность 100%.',35)
    click('Выбрать второй работой Сборка заказов: Монтаж А')
    assert d.head()==saved
    select_last('Ресурс для устранения конфликта')
    click('Сравнить ещё ресурс')
    select_last('Дополнительный ресурс для сравнения 2')
    click('Сравнить переназначение второй работы')
    select_last('Ресурс для второй конфликтующей работы')
    order=find('Сравнить технологический порядок работ',role='CheckBox')
    order.click_input()
    click('Сравнить решения конфликта')
    d.wait_text('Рассчитано решений конфликта: 7; доступны для заявки: 7.',35)
    d.wait_text('Переназначение: Свободная бригада',35)
    d.wait_text('Переназначение: Занятая бригада',35)
    d.wait_text('Переназначение: Сборка заказов: Монтаж А → Свободная бригада',35)
    d.wait_text('Резерв работ: Сократить ограничения в пределах резервов',35)
    d.wait_text('Порядок: Монтаж А → Монтаж Б',35)
    assert d.head()==saved
    click('Рассмотреть решение: Переназначение: Сборка заказов: Монтаж А → Свободная бригада')
    d.wait_text('Назначение: Монтажный участок → Монтажный участок; конфликт: 2 / 0 → 0 / 0 дн.',35)
    d.wait_text('Назначение: Монтажный участок → Свободная бригада; конфликт: 2 / 0 → 0 / 0 дн.',35)
    assert d.head()==saved
    click('Рассмотреть решение: Переназначение: Занятая бригада')
    d.wait_text('Есть новые ограничения, перенос конфликта или ухудшение известных сроков.',35)
    d.wait_text('Подтверждаю известный компромисс',35)
    assert d.head()==saved
    click('Рассмотреть решение: Резерв работ: Сократить ограничения в пределах резервов')
    d.wait_text('Перегрузка выбранного ресурса: 2 → 0 дн.; вне доступности: 0 → 0 дн.',35)
    d.wait_text('График показывает календарные интервалы изменённых работ',35)
    assert d.head()==saved
    click('Рассмотреть решение: Переназначение: Свободная бригада')
    d.wait_text('Назначение: Монтажный участок → Свободная бригада; конфликт: 2 / 0 → 0 / 0 дн.',35)
    # Reopen the Agent-linked alternative after checking the existing routes.
    click('Закрыть устранение конфликта')
    queued=cli('--iwxa-review-planning',packet)
    assert queued.returncode==0 and json.loads(queued.stdout)['status']=='REQUEST_QUEUED'
    d.wait_text('Предложение по плану получено.',35)
    click('Рассмотреть предложение по плану')
    d.wait_text('Устранение конфликта: Монтажный участок',35)
    click('Сравнить решения конфликта')
    d.wait_text('Назначение: Монтажный участок → Свободная бригада; конфликт: 2 / 0 → 0 / 0 дн.',35)
    assert review_state()['state']=='NOT_OBSERVED'
    fill('Обоснование решения конфликта',REASON)
    assert d.head()==saved
    v.capture('atlas-conflict-resolution-selection-820')
    click('Подготовить заявки по решению')
    d.wait_text('Заявки по ресурсному конфликту подготовлены в черновике.',35)
    assert d.head()==saved
    native.click_named('Сохранить','Button')
    drafted=v.await_saved(saved)
    p=base.stored_project(drafted,project['id'])
    assert p['items']==project['items'] and p['dependencies']==project['dependencies']
    assert p['planBaselines']==project['planBaselines'] and p['decisions']==project['decisions']
    assert base.stored_project(drafted,other['id'])==other
    proposal=p['changes'][-1]
    assert proposal['status']=='proposed' and not proposal.get('planAppliedAt')
    feedback=review_state()
    assert feedback['complete'] and feedback['state']=='PROPOSED' and not feedback['allApplied']
    assert feedback['proposals'][0]['changeId']==proposal['id']
    assert proposal['reference']=='iwxa:atlas:review:'+packet['reviewRef']+':'+source['revision']+':1:1'
    assert REASON in proposal['description'] and len(proposal['planAmendments'])==1
    action=proposal['planAmendments'][0]
    # Focal Work B came from its direct project link, not a name-based default.
    assert action['kind']=='work' and action['itemId']==b['id']
    assert action['before']['resourceId']==b['resourceId'] and action['after']['resourceId']==free['id']
    for k in ('estimateDays','assignee','dueDate','allocationPct'):
        assert action['before'][k]==action['after'][k]
    print('ATLAS12_NATIVE_CONFLICT_RESOLUTION_DRAFT_SAVE_PASS',flush=True)
    click('Открыть заявку Вариант А 1')
    d.wait_text('Предложения и утверждённые изменения',35)
    click('Решение')
    d.window_title_contains('Форма: Решение:',25)
    v.set_editor_text('Почему принято это решение?','The owner confirms the selected assignment.')
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    assert d.head()==drafted
    assert review_state()['state']=='PROPOSED','unsaved approval exposed'
    native.click_named('Сохранить','Button')
    approved=v.await_saved(drafted)
    assert review_state()['state']=='APPROVED'
    drafted=approved
    click('Применить утверждённый план')
    keyboard.send_keys('{ENTER}')
    d.wait_text('План изменён в черновике.',35)
    assert d.head()==drafted
    native.click_named('Сохранить','Button')
    committed=v.await_saved(drafted)
    applied=base.stored_project(committed,project['id'])
    expected=json.loads(json.dumps(project['items']))
    expected[1]['resourceId']=free['id']
    assert applied['items']==expected
    assert applied['startDate']==project['startDate'] and applied['dueDate']==project['dueDate']
    assert applied['planBaselines']==project['planBaselines'] and applied['dependencies']==project['dependencies']
    assert applied['changes'][-1]['status']=='approved' and applied['changes'][-1]['planAppliedAt']
    assert base.stored_project(committed,other['id'])==other
    assert committed['root']['resources']==saved['root']['resources']
    d.stop()
    launch()
    assert d.head()==committed and base.stored_project(committed,project['id'])==applied
    native.click_named('Ресурсы','Button')
    d.wait_text('Плановые ресурсы',35)
    d.wait_text('Монтажный участок',35)
    d.wait_text('Свободная бригада',35)
    assert not any('Устранить конфликт ресурса Монтажный участок'==x.window_text()
        for x in d.window().descendants(control_type='Button'))
    v.capture('atlas-conflict-resolution-cold-restore-820')
    feedback=review_state()
    assert feedback['state']=='APPLIED' and feedback['allApplied'] and feedback['complete']
    assert feedback['proposals'][0]['changeId']==proposal['id'] and feedback['proposals'][0]['applicationDecisionId']
    print('ATLAS13_NATIVE_REVIEW_FEEDBACK_COLD_RESTORE_PASS',flush=True)
    print('ATLAS12_NATIVE_CONFLICT_RESOLUTION_APPROVE_APPLY_COLD_RESTORE_PASS',flush=True)

def qualify_four():
    assert FOUR_ARCHIVE.is_file()
    with zipfile.ZipFile(FOUR_ARCHIVE) as z:
        original=json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    project=original['projects'][0]
    mounts={w['id']:w for w in project['items'] if w['title'].startswith('Монтаж ')}
    assert len(mounts)==4
    previous=d.head()
    v.ARCHIVE=FOUR_ARCHIVE
    launch()
    native.click_named('Портфель','Button')
    native.click_named('Файл','Button')
    d.wait_text('Открыть архив .iwxa',25)
    native.click_named('Открыть архив .iwxa','Button')
    v.choose_archive()
    d.wait_text('Заменить портфель в черновике',35)
    assert d.head()==previous
    native.click_named('Заменить портфель в черновике','Button')
    native.click_named('Сохранить','Button')
    saved=v.await_saved(previous)
    assert base.stored_project(saved,project['id'])==project
    native.click_named('Ресурсы','Button')
    click('Устранить конфликт ресурса Монтажный участок')
    d.wait_text('Устранение конфликта: Монтажный участок',35)
    select_last('Вторая конфликтующая работа')
    d.wait_text('Участников сравнения: 2 из 4.',35)
    click('Добавить работу для поиска переносов')
    select_last('Работа 3 для поиска переносов')
    d.wait_text('Участников сравнения: 3 из 4.',35)
    click('Добавить работу для поиска переносов')
    select_last('Работа 4 для поиска переносов')
    d.wait_text('Участников сравнения: 4 из 4.',35)
    assert d.head()==saved
    click('Сравнить решения конфликта')
    click('Рассмотреть решение: Резерв работ: Сократить ограничения в пределах резервов')
    d.wait_text('Перегрузка выбранного ресурса: 2 → 0 дн.; вне доступности: 0 → 0 дн.',35)
    assert d.head()==saved
    fill('Обоснование решения конфликта','The owner confirms the four compatible mounting shifts.')
    v.capture('atlas-conflict-four-selection-820')
    click('Подготовить заявки по решению')
    d.wait_text('Заявки по ресурсному конфликту подготовлены в черновике.',35)
    native.click_named('Сохранить','Button')
    drafted=v.await_saved(saved)
    p=base.stored_project(drafted,project['id'])
    assert p['items']==project['items'] and p['planBaselines']==project['planBaselines']
    proposal=p['changes'][-1]
    actions=proposal['planAmendments']
    assert proposal['status']=='proposed' and len(actions)==3
    assert len({a['itemId'] for a in actions})==3
    for a in actions:
        assert a['kind']=='work' and a['itemId'] in mounts
        assert a['levelingGuard']['preserveDeadlines'] is True
        assert a['before']['resourceId']==a['after']['resourceId']
    click('Открыть заявку Вариант А 1')
    d.wait_text('Предложения и утверждённые изменения',35)
    click('Решение')
    d.window_title_contains('Форма: Решение:',25)
    v.set_editor_text('Почему принято это решение?','The owner approves the bounded reserve shifts.')
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    assert d.head()==drafted
    click('Применить утверждённый план')
    keyboard.send_keys('{ENTER}')
    d.wait_text('План изменён в черновике.',35)
    assert d.head()==drafted
    native.click_named('Сохранить','Button')
    committed=v.await_saved(drafted)
    result=base.stored_project(committed,project['id'])
    assert result['startDate']==project['startDate'] and result['dueDate']==project['dueDate']
    assert result['planBaselines']==project['planBaselines'] and result['dependencies']==project['dependencies']
    expected=json.loads(json.dumps(project['items']))
    for a in actions:
        w=next(w for w in expected if w['id']==a['itemId'])
        w['notBeforeDate']=a['after']['notBeforeDate']
    assert result['items']==expected
    assert result['changes'][-1]['status']=='approved' and result['changes'][-1]['planAppliedAt']
    d.stop()
    launch()
    assert d.head()==committed and base.stored_project(committed,project['id'])==result
    native.click_named('Ресурсы','Button')
    d.wait_text('Монтажный участок',35)
    assert not any('Устранить конфликт ресурса Монтажный участок'==x.window_text()
        for x in d.window().descendants(control_type='Button'))
    v.capture('atlas-conflict-four-cold-restore-820')
    print('ATLAS12_NATIVE_CONFLICT_FOUR_APPROVE_APPLY_COLD_RESTORE_PASS',flush=True)

if __name__=='__main__':
    try:
        qualify()
        d.stop()
        qualify_four()
    except Exception as error:
        print('ATLAS12_NATIVE_CONFLICT_RESOLUTION_HOLD '+repr(error),flush=True)
        try:v.capture('atlas-conflict-resolution-failure-820')
        except Exception:pass
        raise
    finally:d.stop()
