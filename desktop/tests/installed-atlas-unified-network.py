"""Native Windows UIA route for a large exact portfolio dependency map."""
import importlib.util
from datetime import date, timedelta
import hashlib
import subprocess
import json
import os
import sys
import time
import zipfile
from pathlib import Path
import win32gui
from pywinauto import keyboard, mouse

sys.stdout.reconfigure(encoding='utf-8',errors='replace')
source=Path(__file__).with_name('installed-atlas12-plan-alternatives.py')
spec=importlib.util.spec_from_file_location('atlas_network_driver',source)
base=importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
native,v,d,click,find=base.native,base.v,base.d,base.click,base.find
ARCHIVE=Path(os.environ['ATLAS_UNIFIED_NETWORK_IWXA'])

def enter_search(name,value,*,focused_by_route=False):
    # An Edit can be geometrically inside the window yet under a sticky
    # navigation layer. Require a real hit and read back the native value
    # before checking the product's actual filtered result.
    if not focused_by_route:
        field=find(name,role='Edit',require_hit=True)
        point=native.physical_button_point(field)
        if point is None or win32gui.GetForegroundWindow()!=d.handle:
            raise AssertionError('Native search is not uncovered in the foreground Atlas window: '+name)
        mouse.click(coords=point)
    # The jump itself must focus and reveal the search field. In this route
    # never call find(), since its scrolling fallback can set focus itself.
    until=time.monotonic()+3
    while time.monotonic()<until:
        fields=[e for e in d.window().descendants(control_type='Edit')
                if str(e.window_text() or '')==name and e.is_visible() and e.is_enabled()]
        if (len(fields)==1 and fields[0].element_info.element.CurrentHasKeyboardFocus
                and native.physical_button_point(fields[0]) is not None):
            break
        time.sleep(.1)
    else:
        raise AssertionError('Native search did not acquire keyboard focus after '+
                             ('the visible search shortcut: ' if focused_by_route else 'its physical click: ')+name)
    if win32gui.GetForegroundWindow()!=d.handle:
        raise AssertionError('Atlas was no longer foreground before native search input: '+name)
    keyboard.send_keys('^a')
    if value:keyboard.send_keys(value,with_spaces=True)
    else:keyboard.send_keys('{BACKSPACE}')
    until=time.monotonic()+5
    while time.monotonic()<until:
        controls=d.window().descendants(control_type='Edit')
        named=[e for e in controls if str(e.window_text() or '')==name and e.is_enabled()]
        if len(named)==1:
            current=named[0].get_value()
            if current==value:return
        time.sleep(.2)
    print('ATLAS_UNIFIED_SEARCH_VALUE_FAIL',repr(name),repr(value),[(e.window_text(),e.get_value()) for e in named],flush=True)
    raise AssertionError('Native search did not receive the intended input: '+name)


def assert_work_editor(title):
    # A Work-table title opens the ordinary editor, not the read-only
    # inspector. Require the real HWND caption and the exact bound field,
    # rather than a generic button that another panel may contain.
    d.window_title_contains('Форма: Работа: '+title,25)
    d.wait_text('Работа: '+title,35)
    field=v.editor_field('Название работы',types=('Edit',))
    assert field.get_value()==title, 'Wrong Work selected in the editor'
    print('ATLAS_EXACT_WORK_EDITOR_PASS '+title,flush=True)


def launch():
    d.launch()
    win32gui.MoveWindow(d.handle,0,0,820,650,True)
    d.activate()
    d.wait_text('Настроить дашборд',45)

def observe_planning_head(manifest):
    # Exercise the actual installed GUI-subsystem EXE with redirected stdout
    # while the ordinary Atlas window is still running. No test-only Store.
    before=(d.STORE/'head.json').read_bytes()
    executable=Path(os.environ['ATLAS_INSTALLED_EXE'])
    proc=subprocess.run([str(executable),'--iwxa-read-planning-head'],
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
        creationflags=subprocess.CREATE_NO_WINDOW,timeout=30,check=False)
    assert proc.returncode==0,'Native planning head failed'
    packet=json.loads(proc.stdout.decode('utf-8'))
    assert set(packet)=={'schema','owner','generation','revision','snapshotSha256','snapshotText'}
    assert packet['schema']=='IWXA_ATLAS_NATIVE_HEAD/1' and packet['owner']=='iwxa.atlas'
    assert packet['generation']==manifest['generation'] and packet['revision']==str(manifest['revision'])
    text=packet['snapshotText']
    assert hashlib.sha256(text.encode('utf-8')).hexdigest()==packet['snapshotSha256']
    expected={**manifest['root'],'projects':[base.stored_project(manifest,r['id']) for r in manifest['projects']]}
    assert json.loads(text)==expected
    request={k:packet[k] for k in ('generation','revision','snapshotSha256','snapshotText')}
    request.update(operation='project.inspect',input={'projectId':'load-project-118','offset':329,'limit':1})
    cli=Path(__file__).resolve().parents[2]/'scripts'/'atlas-planning-native.mjs'
    calc=subprocess.run(['node',str(cli)],input=json.dumps(request).encode('utf-8'),
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30,check=False)
    assert calc.returncode==0,calc.stderr.decode('utf-8',errors='replace')
    result=json.loads(calc.stdout.decode('utf-8'))
    assert result['source']['generation']==manifest['generation'] and result['readOnly'] is True
    assert result['mode']=='NATIVE_SNAPSHOT_CALCULATION' and result['liveNativeHead'] is False
    assert result['value']['work']['total']==330 and result['value']['work']['rows'][0]['title']=='Dense Work 0329'
    assert (d.STORE/'head.json').read_bytes()==before
    return packet['generation']


def qualify():
    with zipfile.ZipFile(ARCHIVE) as z:
        original=json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    assert len(original['projects'])==120 and len(original['portfolioLinks'])==119
    before=v.saved_head_or_none()
    v.ARCHIVE=ARCHIVE
    launch()
    # A clean profile exposes both the narrow rail and a dashboard shortcut
    # called "Портфель". Require the original physically uncovered rail.
    left,top,right,bottom=win32gui.GetWindowRect(d.handle)
    rail=[]
    for e in native.visible_named('Портфель','Button'):
        r=e.rectangle()
        if (e.is_enabled() and left<=r.left<r.right<=left+72 and
                top<r.top<r.bottom<bottom and native.physical_button_point(e) is not None):
            rail.append(e)
    assert len(rail)==1,'Expected unique uncovered portfolio rail'
    rail[0].click_input()
    d.wait_text('Портфель проектов',35)
    if before is None:
        d.wait_text('Начать работу с Atlas',25)
    else:
        native.click_named('Файл','Button')
    native.click_named('Открыть архив .iwxa','Button')
    v.choose_archive()
    d.wait_text('Заменить портфель в черновике',35)
    assert v.saved_head_or_none()==before
    native.click_named('Заменить портфель в черновике','Button')
    assert v.saved_head_or_none()==before
    native.click_named('Сохранить','Button')
    saved=v.await_saved(before)
    assert len(saved['projects'])==120
    d.stop()
    launch()
    assert d.head()==saved
    planning_generation=observe_planning_head(saved)
    native.click_named('Портфель','Button')
    click('Связи проектов')
    d.wait_text('На карте: 48 из 120 проектов, связей: 47 из 119.',35)
    d.wait_text('Связей за границей карты: 72.',35)
    enter_search('Найти проект на карте связей','Project 119')
    time.sleep(.4)
    select=find('Центр карты связей',role='ComboBox')
    select.click_input()
    keyboard.send_keys('{END}{ENTER}')
    time.sleep(.4)
    select=find('Глубина карты связей',role='ComboBox')
    select.click_input()
    keyboard.send_keys('{HOME}{ENTER}')
    d.wait_text('На карте: 2 из 120 проектов, связей: 1 из 119.',35)
    d.wait_text('Связей за границей карты: 118.',35)
    v.capture('atlas-unified-network-820')
    assert d.head()==saved
    click('Открыть проект: Project 119')
    d.window_title_contains('Project 119',25)
    d.wait_text('Готовность работ по плану',35)
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-119')==original['projects'][119]
    print('ATLAS_UNIFIED_NATIVE_NETWORK_PASS',flush=True)
    # Continue from the same large archive: one common calendar scale,
    # exact local vs dependency-adjusted dates, no second native write.
    native.click_named('Портфель','Button')
    click('График портфеля')
    d.wait_text('Проектов в графике: 120 из 120.',35)
    enter_search('Найти проект в графике портфеля','Project 119')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    d.wait_text('2026-11-03 → 2026-11-06',35)
    d.wait_text('2026-11-07 → 2026-11-10',35)
    assert d.head()==saved
    v.capture('atlas-unified-portfolio-timeline-820')
    click('Открыть график проекта Project 119')
    d.window_title_contains('Project 119',25)
    assert d.head()==saved
    print('ATLAS_UNIFIED_NATIVE_PORTFOLIO_TIMELINE_PASS',flush=True)
    native.click_named('План / факт (раздел Atlas)','Button')
    d.wait_text('Контрольный план и исполнение',35)
    click('График план / факт (2)')
    d.wait_text('Начало: 2026-11-08; завершение не указано',35)
    d.wait_text('Начало не указано; завершение: 2026-11-12',35)
    assert d.head()==saved
    v.capture('atlas-unified-plan-fact-820')
    click('К поиску работ')
    enter_search('Поиск работ план-факт','Work 119-1',focused_by_route=True)
    d.wait_text('Работ в сравнении: 1 из 10.',35)
    click('Открыть работу план-факт Work 119-1')
    d.wait_text('Изменить работу',35)
    assert native.visible_named('Work 119-1','Text')
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-119')==original['projects'][119]
    print('ATLAS_UNIFIED_NATIVE_PLAN_FACT_PASS',flush=True)
    # 330 concurrent works in one project; page navigation and search must
    # reach the actual late-page Work without adding hundreds of DOM rows.
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 118')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 118')
    d.window_title_contains('Project 118',25)
    d.wait_text('График работ',35)
    d.wait_text('Работы графика: 1–160 из 330.',35)
    click('Следующие работы графика')
    d.wait_text('Работы графика: 161–320 из 330.',35)
    click('Следующие работы графика')
    d.wait_text('Работы графика: 321–330 из 330.',35)
    click('Выбрать работу Dense Work 0329')
    d.wait_text('Изменить работу',35)
    assert native.visible_named('Dense Work 0329','Text')
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-118')==original['projects'][118]
    v.capture('atlas-unified-dense-gantt-820')
    print('ATLAS_UNIFIED_NATIVE_GANTT_PAGE_PASS',flush=True)
    # The dense project is still entirely unstarted. Explicitly choose
    # full planned duration and verify the conditional residual CPM.
    from datetime import date,timedelta
    native.click_named('План / факт (раздел Atlas)','Button')
    click('Открыть прогноз исполнения')
    choice=find('Использовать плановую длительность не начатых работ',role='CheckBox')
    choice.click_input()
    assert choice.get_toggle_state()==1
    resource_check=find('Проверить ресурсы остатка',role='CheckBox',require_hit=True)
    resource_check.click_input()
    assert resource_check.get_toggle_state()==1
    assessed=max(date.today(),date(2026,11,7))
    expected=(assessed+timedelta(days=3)).isoformat()
    click('Рассчитать прогноз исполнения')
    d.wait_text('Расчётный финиш остатка: '+expected,45)
    d.wait_text('Что требует внимания',35)
    d.wait_text('Есть ресурсные ограничения',35)
    assert d.head()==saved
    d.wait_text('Текущий план, факт и остаток',35)
    v.capture('atlas-unified-execution-forecast-820')
    d.wait_text('Выявлены ресурсные ограничения остатка',35)
    click('Показать карту остаточной загрузки')
    cell='Проверочный кран, '+assessed.isoformat()+': нагрузка 200%, мощность 100%. Перегрузка.'
    click(cell)
    d.wait_text('Перегрузка: 200% из 100%; работ: 2.',35)
    d.wait_text('Остаток текущего проекта',35)
    assert d.head()==saved
    v.capture('atlas-unified-execution-capacity-820')
    click('Скрыть карту остаточной загрузки')
    click('Показать работы с ресурсными ограничениями')
    enter_search('Поиск работы для прогноза исполнения','Dense Work 0329')
    d.wait_text('Работ по фильтру прогноза: 1 из 330.',35)
    d.wait_text('Проверочный кран · 100%. Дней перегрузки: 1; вне доступности: 0.',35)
    click('Сравнить варианты восстановления исполнения')
    second=find('Вторая заявка восстановления исполнения',role='ComboBox',require_hit=True)
    second.click_input()
    keyboard.send_keys('{END}{ENTER}')
    joint=find('Рассчитать совместный вариант A + B',role='CheckBox',require_hit=True)
    joint.click_input()
    assert joint.get_toggle_state()==1
    click('Рассчитать варианты исполнения')
    d.wait_text('Сравнение вариантов исполнения готово',45)
    d.wait_text('Сопоставление вариантов исполнения',35)
    d.wait_text('Совместный вариант A + B',35)
    d.wait_text('Расчётный финиш A + B: '+(assessed+timedelta(days=2)).isoformat(),35)
    d.wait_text('Конфликтующих работ: 0; без ресурса: 328',35)
    recovered=(max(date.today(),date(2026,11,7))+timedelta(days=2)).isoformat()
    d.wait_text('Финиш при условии: '+recovered,35)
    d.wait_text('Работ с конфликтами остатка: 2 → 0.',35)
    assert d.head()==saved
    v.capture('atlas-unified-execution-recovery-820')
    print('ATLAS_UNIFIED_NATIVE_EXECUTION_RESOURCES_PASS',flush=True)
    click('Скрыть варианты восстановления исполнения')
    enter_search('Поиск работы для прогноза исполнения','Dense Work 0329')
    d.wait_text('Работ по фильтру прогноза: 1 из 330.',35)
    click('Скрыть график исполнения')
    click('Показать график исполнения')
    d.wait_text('Текущий план, факт и остаток',35)
    click('Открыть работу для прогноза Dense Work 0329')
    d.wait_text('Изменить работу',35)
    assert native.visible_named('Dense Work 0329','Text')
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-118')==original['projects'][118]
    print('ATLAS_UNIFIED_NATIVE_EXECUTION_FORECAST_PASS',flush=True)
    click('Сравнить варианты восстановления исполнения')
    click('Рассчитать варианты исполнения')
    d.wait_text('Финиш при условии: '+recovered,45)
    click('Открыть заявку исполнения Независимая проверка последовательности')
    d.wait_text('Предложения и утверждённые изменения',35)
    d.wait_text('Изменение: Независимая проверка последовательности',35)
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-118')==original['projects'][118]
    print('ATLAS_UNIFIED_NATIVE_EXECUTION_RECOVERY_PASS',flush=True)
    # Conditional execution impact for the actual source of the star graph.
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 0')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 0')
    d.window_title_contains('Project 0',25)
    native.click_named('План / факт (раздел Atlas)','Button')
    click('Открыть прогноз исполнения')
    choice=find('Использовать плановую длительность не начатых работ',role='CheckBox')
    choice.click_input()
    assert choice.get_toggle_state()==1
    impact=find('Оценить влияние на зависимые проекты',role='CheckBox')
    impact.click_input()
    assert impact.get_toggle_state()==1
    click('Рассчитать прогноз исполнения')
    expected=(max(date.today(),date(2026,11,3))+timedelta(days=4)).isoformat()
    d.wait_text('Расчётный финиш остатка: '+expected,45)
    d.wait_text('Зависимых проектов по фильтру: 119 из 119.',35)
    enter_search('Найти зависимый проект','Project 119')
    d.wait_text('Зависимых проектов по фильтру: 1 из 119.',35)
    d.wait_text('Есть сведения об исполнении. Уточните фактические даты, состояние и остаток проекта отдельно.',35)
    assert d.head()==saved
    v.capture('atlas-unified-execution-impact-820')
    click('Открыть зависимый проект Project 119')
    d.window_title_contains('Project 119',25)
    d.wait_text('График работ',35)
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-119')==original['projects'][119]
    print('ATLAS_UNIFIED_NATIVE_EXECUTION_IMPACT_PASS',flush=True)
    # A conditional-only overload must lead to the ordinary resource choice,
    # not falsely claim a conflict already exists in the saved plan.
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 118')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 118')
    d.window_title_contains('Project 118',25)
    native.click_named('План / факт (раздел Atlas)','Button')
    click('Открыть прогноз исполнения')
    choice=find('Использовать плановую длительность не начатых работ',role='CheckBox',require_hit=True)
    choice.click_input()
    assert choice.get_toggle_state()==1
    resource_check=find('Проверить ресурсы остатка',role='CheckBox',require_hit=True)
    resource_check.click_input()
    assert resource_check.get_toggle_state()==1
    click('Рассчитать прогноз исполнения')
    d.wait_text('Выявлены ресурсные ограничения остатка',45)
    click('Показать карту остаточной загрузки')
    click(cell)
    click('Открыть плановый ресурс для работы: Project 118: Dense Work 0329')
    d.wait_text('В текущем плане у ресурса нет известного конфликта.',35)
    d.wait_text('Варианты ресурсного назначения',35)
    assert d.head()==saved
    assert base.stored_project(saved,'load-project-118')==original['projects'][118]
    print('ATLAS_UNIFIED_NATIVE_RESIDUAL_RESOURCE_ROUTE_PASS',flush=True)
    # The combined choice is a new ordinary proposal, not an automatic
    # application of two separately selected proposals. Save and restore
    # it, approve it through the normal decision form, then explicitly apply.
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 118')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 118')
    d.window_title_contains('Project 118',25)
    native.click_named('План / факт (раздел Atlas)','Button')
    click('Открыть прогноз исполнения')
    choice=find('Использовать плановую длительность не начатых работ',role='CheckBox',require_hit=True)
    choice.click_input()
    assert choice.get_toggle_state()==1
    resource_check=find('Проверить ресурсы остатка',role='CheckBox',require_hit=True)
    resource_check.click_input()
    assert resource_check.get_toggle_state()==1
    click('Рассчитать прогноз исполнения')
    d.wait_text('Выявлены ресурсные ограничения остатка',45)
    click('Сравнить варианты восстановления исполнения')
    second=find('Вторая заявка восстановления исполнения',role='ComboBox',require_hit=True)
    second.click_input()
    keyboard.send_keys('{END}{ENTER}')
    joint=find('Рассчитать совместный вариант A + B',role='CheckBox',require_hit=True)
    joint.click_input()
    assert joint.get_toggle_state()==1
    click('Рассчитать варианты исполнения')
    d.wait_text('Сравнение вариантов исполнения готово',45)
    d.wait_text('Расчётный финиш A + B: '+recovered,35)
    click('Подготовить составную заявку')
    title='Совместное восстановление исполнения'
    reason='The owner reviewed sequence and resource allocation together.'
    enter_search('Обоснование составной заявки',reason)
    v.capture('atlas-unified-execution-combined-820')
    click('Создать составную заявку в черновике')
    d.wait_text('Составная заявка подготовлена в черновике.',35)
    d.wait_text('Изменение: '+title,35)
    assert d.head()==saved
    native.click_named('Сохранить','Button')
    drafted=v.await_saved(saved)
    original_project=original['projects'][118]
    p=base.stored_project(drafted,'load-project-118')
    proposal=p['changes'][-1]
    assert proposal['title']==title and proposal['status']=='proposed' and not proposal.get('planAppliedAt')
    assert p['items']==original_project['items'] and p['dependencies']==original_project['dependencies']
    assert p['changes'][:-1]==original_project['changes'] and p['decisions']==original_project['decisions']
    assert all(c['id'] in proposal['description'] for c in original_project['changes'])
    assert len(proposal['planAmendments'])==2
    seq=next(a for a in proposal['planAmendments'] if a['kind']=='dependency')
    assign=next(a for a in proposal['planAmendments'] if a['kind']=='work')
    assert seq==original_project['changes'][0]['planAmendments'][0]
    assert assign==original_project['changes'][1]['planAmendments'][0]
    assert base.stored_project(drafted,'load-project-119')==original['projects'][119]
    print('ATLAS_UNIFIED_NATIVE_COMBINED_DRAFT_SAVE_PASS',flush=True)
    d.stop()
    launch()
    assert d.head()==drafted and base.stored_project(drafted,'load-project-118')==p
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 118')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 118')
    d.window_title_contains('Project 118',25)
    native.click_named('Изменения и решения','Button')
    d.wait_text('Предложения и утверждённые изменения',35)
    # The saved proposal is identified by its accessible group, never by
    # the order of repeated action buttons. Read the complete visible count
    # before opening its scenario and verify that exact forecast is present.
    scope='Изменение: '+title+' — '+original_project['name']
    find('Корректировок: 2 · Пока не применено',contains=True,scope=scope)
    click('Сценарий до / после',scope=scope)
    find('Последствия относительно текущего плана',contains=True,scope=scope)
    assert d.head()==drafted
    print('ATLAS_UNIFIED_NATIVE_COMBINED_COLD_PREVIEW_PASS',flush=True)
    click('Решение',scope=scope)
    d.window_title_contains('Форма: Решение: '+title,25)
    v.set_editor_text('Почему принято это решение?',reason)
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    assert d.head()==drafted
    click('Применить утверждённый план',scope=scope)
    keyboard.send_keys('{ENTER}')
    d.wait_text('План изменён в черновике.',35)
    assert d.head()==drafted
    native.click_named('Сохранить','Button')
    committed=v.await_saved(drafted)
    applied=base.stored_project(committed,'load-project-118')
    expected_items=json.loads(json.dumps(original_project['items']))
    for w in expected_items:
        if w['id']==assign['itemId']:w.update(assign['after'])
    expected_edges=[e for e in original_project['dependencies'] if not (e['from']==seq['from'] and e['to']==seq['to'])]
    assert applied['items']==expected_items and applied['dependencies']==expected_edges
    assert applied['dueDate']==original_project['dueDate']
    assert applied['changes'][:-1]==original_project['changes'] and applied['changes'][-1]['planAppliedAt']
    assert applied['changes'][-1]['status']=='approved'
    assert applied['decisions'][:len(original_project['decisions'])]==original_project['decisions']
    assert any(x.get('changeId')==proposal['id'] and x.get('status')=='approved' and x.get('text')==reason for x in applied['decisions'])
    assert any(x.get('kind')=='plan_application' and x.get('changeId')==proposal['id'] for x in applied['decisions'])
    assert base.stored_project(committed,'load-project-119')==original['projects'][119]
    v.capture('atlas-unified-execution-combined-applied-820')
    d.stop()
    launch()
    assert d.head()==committed and base.stored_project(committed,'load-project-118')==applied
    print('ATLAS_UNIFIED_NATIVE_COMBINED_APPROVE_APPLY_COLD_RESTORE_PASS',flush=True)
    assert observe_planning_head(committed)!=planning_generation
    print('ATLAS13_INSTALLED_PLANNING_HEAD_PASS',flush=True)
    # The daily assessment is an ordinary project draft, not a plan change.
    # The historical record must survive real Save and a cold open.
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 118')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 118')
    d.window_title_contains('Project 118',25)
    native.click_named('План / факт (раздел Atlas)','Button')
    click('Открыть прогноз исполнения')
    choice=find('Использовать плановую длительность не начатых работ',role='CheckBox')
    choice.click_input()
    assert choice.get_toggle_state()==1
    scope=find('Фильтр прогноза исполнения',role='ComboBox',require_hit=True)
    scope.click_input()
    keyboard.send_keys('{HOME}{DOWN}{ENTER}')
    enter_search('Поиск работы для прогноза исполнения','Dense Work 0329')
    field=find('Остаток работы Dense Work 0329',require_hit=True)
    field.click_input()
    keyboard.send_keys('^a4')
    click('Уточнить факт работы Dense Work 0329')
    state=find('Состояние для оценки работы Dense Work 0329',role='ComboBox',require_hit=True)
    state.click_input()
    keyboard.send_keys('{HOME}{DOWN}{ENTER}')
    click('Начало на дату оценки для работы Dense Work 0329')
    find('Работ с изменениями факта: 1.',contains=True)
    # Unconfirmed factual inputs cannot be lost via ordinary navigation.
    native.click_named('Портфель','Button')
    d.wait_text('Сначала зафиксируйте или отмените правки факта в прогнозе исполнения.',25)
    assert d.head()==committed
    click('Свернуть факт работы Dense Work 0329')
    enter_search('Поиск работы для прогноза исполнения','Dense Work 0328')
    click('Уточнить факт работы Dense Work 0328')
    state=find('Состояние для оценки работы Dense Work 0328',role='ComboBox',require_hit=True)
    state.click_input()
    keyboard.send_keys('{END}{ENTER}')
    click('Финиш на дату оценки для работы Dense Work 0328')
    find('Работ с изменениями факта: 2.',contains=True)
    assert d.head()==committed
    click('Рассчитать прогноз исполнения')
    find('Расчётный финиш остатка:',contains=True)
    assert d.head()==committed
    click('Зафиксировать факт и оценку')
    d.wait_text('Факт и оценка исполнения зафиксированы в черновике.',35)
    assert d.head()==committed
    native.click_named('Сохранить','Button')
    assessed_head=v.await_saved(committed)
    historical=base.stored_project(assessed_head,'load-project-118')
    history=historical['executionAssessments']
    assert len(history)==1
    record=history[0]
    assert record['sourceRevision']==committed['revision']+1 and record['summary']['kind']=='remaining'
    assert assessed_head['revision']==committed['revision']+2
    assert record['factReview']['sourceRevision']==committed['revision'] and len(record['factReview']['changes'])==2
    assert record['inputs']['usePlanForUnstarted'] is True and len(record['inputs']['remaining'])==1
    entry=record['inputs']['remaining'][0]
    assert entry['title']=='Dense Work 0329' and entry['days']==4 and entry['basis']['actualFinish'] is None
    expected_fact=json.loads(json.dumps(applied))
    recorded_changes={x['workId']:x for x in record['factReview']['changes']}
    for w in expected_fact['items']:
        if w['id'] not in ('load-work-118-328','load-work-118-329'):continue
        previous={'state':w['state'],'actualStartDate':w.get('actualStartDate'),'actualFinishDate':w.get('actualFinishDate')}
        if w['id']=='load-work-118-329':w.update(state='in_progress',actualStartDate=record['asOf'])
        else:w.update(state='done',actualFinishDate=record['asOf'])
        assert recorded_changes[w['id']]['before']==previous
        assert recorded_changes[w['id']]['after']=={'state':w['state'],'actualStartDate':w.get('actualStartDate'),'actualFinishDate':w.get('actualFinishDate')}
    assert {k:v for k,v in historical.items() if k!='executionAssessments'}==expected_fact
    assert entry['basis']['actualStart']==record['asOf'] and entry['basis']['state']=='in_progress'
    print('ATLAS_EXECUTION_FACT_REVIEW_NATIVE_ATOMIC_SAVE_PASS',flush=True)
    assert base.stored_project(assessed_head,'load-project-119')==original['projects'][119]
    print('ATLAS_EXECUTION_ASSESSMENT_NATIVE_SAVE_PASS',flush=True)
    d.stop()
    launch()
    assert d.head()==assessed_head and base.stored_project(assessed_head,'load-project-118')==historical
    native.click_named('Портфель','Button')
    click('График портфеля')
    enter_search('Найти проект в графике портфеля','Project 118')
    d.wait_text('Проектов в графике: 1 из 120.',35)
    click('Открыть график проекта Project 118')
    d.window_title_contains('Project 118',25)
    assert d.head()==assessed_head
    print('ATLAS_PORTFOLIO_COLD_SEARCH_EXACT_PROJECT_PASS',flush=True)
    native.click_named('План / факт (раздел Atlas)','Button')
    click('Открыть прогноз исполнения')
    find('История оценок исполнения (1)')
    find('Прогноз финиша: '+record['summary']['finish'])
    click('Изменения факта (2)')
    find('Стало: В работе; начало '+record['asOf']+'; финиш не введён')
    find('Стало: Выполнена (заявлено); начало не введено; финиш '+record['asOf'])
    print('ATLAS_EXECUTION_FACT_REVIEW_NATIVE_HISTORY_PASS',flush=True)
    click('Оценки работ (1)')
    find('Dense Work 0329: 4 кал. дн.')
    label=record['asOf']+' · редакция '+str(record['sourceRevision'])+' · '+record['recordedAt']
    click('Перенести оценки от '+label)
    find('Перенесено оценок: 1; оставлено без переноса: 0.',contains=True)
    enter_search('Поиск работы для прогноза исполнения','Dense Work 0329')
    field=find('Остаток работы Dense Work 0329')
    try:
        entered=field.iface_range_value.CurrentValue
    except Exception:
        entered=field.iface_value.CurrentValue
    assert float(entered)==4
    assert d.head()==assessed_head
    v.capture('atlas-execution-assessment-history-820')
    print('ATLAS_EXECUTION_ASSESSMENT_NATIVE_RESTORE_PASS',flush=True)

    # Daily planning is a read-only projection of the very same saved head.
    # Exercise the compact dashboard, seven-day period and both exact routes.
    def open_workday(first=True):
        native.click_named('Главная','Button')
        d.wait_text('Настроить дашборд',35)
        click('К рабочему дню')
        if first:
            click('Сегодня')
            click('7 дней')
            click('Показать работы периода')
            enter_search('Поиск работы рабочего дня','Dense Work 0329')
        else:
            field=find('Поиск работы рабочего дня',role='Edit')
            assert field.get_value()=='Dense Work 0329','Workday search was lost on return'
            print('ATLAS_WORKDAY_NATIVE_CONTEXT_RESTORE_PASS',flush=True)
        today=date.today()
        find('Период: '+today.isoformat()+' по '+(today+timedelta(days=6)).isoformat()+'.',contains=True)
        find('Найдено работ: 1.')
        find('Dense Work 0329')
        assert d.head()==assessed_head

    open_workday()
    v.capture('atlas-workday-selected-work-820')
    click('Работа Dense Work 0329 проекта Project 118')
    d.window_title_contains('Project 118',25)
    # The Work table exposes the title as a named Button, not as a Text.
    # Require the actual control after the application's own focus navigation.
    target_name='Открыть работу Dense Work 0329'
    until=time.monotonic()+25
    while time.monotonic()<until:
        targets=native.visible_named(target_name,'Button')
        if len(targets)==1 and native.physical_button_point(targets[0]) is not None:break
        time.sleep(.25)
    else:raise AssertionError('Exact workday target was not physically exposed: '+target_name)
    v.capture('atlas-workday-work-table-820')
    native.click_named_after_scroll(target_name,'Button')
    assert_work_editor('Dense Work 0329')
    v.capture('atlas-workday-exact-editor-820')
    assert d.head()==assessed_head
    assert base.stored_project(assessed_head,'load-project-118')==historical
    print('ATLAS_WORKDAY_NATIVE_WORK_ROUTE_PASS',flush=True)
    open_workday(first=False)
    click('Уточнить исполнение Dense Work 0329 проекта Project 118')
    d.window_title_contains('Project 118',25)
    # Before any helper scroll, the exact selected Work must be exposed by
    # the application itself, not a title search or a click on an adjacent ID.
    d.wait_text('Работ по фильтру прогноза: 1 из 330.',35)
    targets=native.visible_named('Уточнить факт работы Dense Work 0329','Button')
    assert len(targets)==1 and native.physical_button_point(targets[0]) is not None
    find('Работ по фильтру прогноза: 1 из 330.')
    v.capture('atlas-workday-execution-entry-820')
    click('Все работы проекта')
    find('Работ по фильтру прогноза: 330 из 330.')
    assert d.head()==assessed_head and base.stored_project(assessed_head,'load-project-118')==historical
    print('ATLAS_WORKDAY_NATIVE_REVIEW_ROUTE_PASS',flush=True)

    # Confirm a single batch spanning two existing projects. It uses the
    # original Work identities, the normal draft and the native Save.
    native.click_named('Главная','Button')
    d.wait_text('Настроить дашборд',35)
    click('К рабочему дню')
    click('Недельные обязательства')
    click('Текущая неделя')
    click('Подготовить обязательства')
    first='Dense Work 0329 проекта Project 118'
    second='Work 119-2 проекта Project 119'
    enter_search('Поиск недельных обязательств','Dense Work 0329')
    find('Найдено недельных записей: 1.')
    click('Включить '+first+' в обязательства')
    enter_search('Ожидаемый результат '+first,'Mounted node verified')
    find('Выбрано обязательств: 1. Заполнено: 1.')
    # Ctrl+S cannot silently save or discard a not-yet-confirmed package.
    keyboard.send_keys('^s')
    d.wait_text('Сначала зафиксируйте или отмените подготовку недельных обязательств.',25)
    assert d.head()==assessed_head
    enter_search('Поиск недельных обязательств','Work 119-2')
    find('Найдено недельных записей: 1.')
    click('Включить '+second+' в обязательства')
    enter_search('Ожидаемый результат '+second,'Delivery inspected')
    find('Выбрано обязательств: 2. Заполнено: 2.')
    enter_search('Поиск недельных обязательств','Dense Work 0329')
    assert find('Ожидаемый результат '+first,role='Edit').get_value()=='Mounted node verified'
    assert d.head()==assessed_head
    v.capture('atlas-weekly-commitments-draft-820')
    click('Зафиксировать обязательства (2)')
    find('Зафиксировано обязательств в черновике: 2.',contains=True)
    assert d.head()==assessed_head
    native.click_named('Сохранить','Button')
    weekly_head=v.await_saved(assessed_head)
    assert weekly_head['revision']==assessed_head['revision']+1
    expected={
      'load-project-118':('load-work-118-329','Проверочная бригада А','Mounted node verified'),
      'load-project-119':('load-work-119-2','Проверочная бригада Б','Delivery inspected')}
    old_blocks={x['id']:x['sha256'] for x in assessed_head['projects']}
    new_blocks={x['id']:x['sha256'] for x in weekly_head['projects']}
    assert old_blocks.keys()==new_blocks.keys()
    assert {pid for pid in old_blocks if old_blocks[pid]!=new_blocks[pid]}==set(expected)
    for pid,(wid,assignee,result) in expected.items():
        project=base.stored_project(weekly_head,pid)
        rows=project['weeklyCommitments']
        assert len(rows)==1
        row=rows[0]
        assert row['workId']==wid and row['assignee']==assignee and row['expectedResult']==result
        assert row['sourceRevision']==assessed_head['revision']
        monday=date.fromisoformat(row['weekStart'])
        confirmed=date.fromisoformat(row['confirmedOn'])
        assert monday.weekday()==0 and monday<=confirmed<=monday+timedelta(days=6)
        assert row['agreedFinish']==(monday+timedelta(days=6)).isoformat()
        assert {k:value for k,value in project.items() if k!='weeklyCommitments'}==base.stored_project(assessed_head,pid)
    print('ATLAS_WEEKLY_COMMITMENTS_NATIVE_ATOMIC_SAVE_PASS',flush=True)
    d.stop()
    launch()
    assert d.head()==weekly_head
    click('К рабочему дню')
    click('Недельные обязательства')
    enter_search('Поиск недельных обязательств','Mounted node verified')
    find('Найдено недельных записей: 1.')
    find('Ожидаемый результат: Mounted node verified')
    assert d.head()==weekly_head
    enter_search('Поиск недельных обязательств','Delivery inspected')
    find('Найдено недельных записей: 1.')
    find('Ожидаемый результат: Delivery inspected')
    assert d.head()==weekly_head
    v.capture('atlas-weekly-commitments-cold-restore-820')
    print('ATLAS_WEEKLY_COMMITMENTS_NATIVE_COLD_RESTORE_PASS',flush=True)

    # Review the first existing commitment and create a later linked one
    # without rewriting its recorded deadline or its Work.
    enter_search('Поиск недельных обязательств','Mounted node verified')
    find('Найдено недельных записей: 1.')
    click('Разобрать обязательство '+first)
    cause=find('Категория причины обязательства',role='ComboBox',require_hit=True)
    cause.click_input()
    keyboard.send_keys('{HOME}{DOWN}{DOWN}{DOWN}{ENTER}')
    enter_search('Пояснение причины обязательства','Supply shipment not received')
    enter_search('Дальнейшее действие по обязательству','Confirm delivery and mount node')
    keyboard.send_keys('^s')
    d.wait_text('Сначала зафиксируйте или отмените подготовку недельных обязательств.',25)
    assert d.head()==weekly_head
    transfer=find('Согласовать перенос обязательства',role='CheckBox',require_hit=True)
    transfer.click_input()
    find('План нового обязательства')
    find('Ответственный: Проверочная бригада А')
    v.capture('atlas-weekly-review-transfer-preview-820')
    click('Зафиксировать разбор и перенос')
    find('Разбор и перенос зафиксированы в черновике.',contains=True)
    assert d.head()==weekly_head
    native.click_named('Сохранить','Button')
    reviewed_head=v.await_saved(weekly_head)
    assert reviewed_head['revision']==weekly_head['revision']+1
    previous=base.stored_project(weekly_head,'load-project-118')
    project=base.stored_project(reviewed_head,'load-project-118')
    assert project['weeklyCommitments'][0]==previous['weeklyCommitments'][0]
    assert len(project['weeklyCommitments'])==2 and len(project['weeklyCommitmentReviews'])==1
    original,successor=project['weeklyCommitments']
    review=project['weeklyCommitmentReviews'][0]
    assert review['commitmentId']==original['id'] and review['followupCommitmentId']==successor['id']
    assert review['sourceRevision']==weekly_head['revision']==successor['sourceRevision']
    assert review['cause']=='supply' and review['explanation']=='Supply shipment not received'
    assert review['action']=='Confirm delivery and mount node'
    assert successor['expectedResult']==original['expectedResult'] and successor['workId']==original['workId']
    assert date.fromisoformat(successor['weekStart'])==date.fromisoformat(original['weekStart'])+timedelta(days=7)
    assert date.fromisoformat(successor['agreedFinish'])==date.fromisoformat(original['agreedFinish'])+timedelta(days=7)
    assert {k:value for k,value in project.items() if k not in ('weeklyCommitments','weeklyCommitmentReviews')}=={k:value for k,value in previous.items() if k!='weeklyCommitments'}
    old_blocks={x['id']:x['sha256'] for x in weekly_head['projects']}
    new_blocks={x['id']:x['sha256'] for x in reviewed_head['projects']}
    assert old_blocks.keys()==new_blocks.keys()
    assert {pid for pid in old_blocks if old_blocks[pid]!=new_blocks[pid]}=={'load-project-118'}
    print('ATLAS_WEEKLY_REVIEW_TRANSFER_NATIVE_ATOMIC_SAVE_PASS',flush=True)
    click('К новому обязательству')
    find('Найдено недельных записей: 1.')
    find('Ожидаемый результат: Mounted node verified')
    find('Перенесено с обязательства на '+original['agreedFinish']+'.')
    click('К исходному обязательству')
    find('Найдено недельных записей: 1.')
    find('Последняя записанная причина: Материалы и поставки')
    find('Согласован новый срок: '+successor['agreedFinish']+'. Исходное обязательство сохранено.')
    assert d.head()==reviewed_head
    print('ATLAS_WEEKLY_REVIEW_NATIVE_LINKS_PASS',flush=True)
    d.stop()
    launch()
    assert d.head()==reviewed_head
    click('К рабочему дню')
    click('Недельные обязательства')
    enter_search('Поиск недельных обязательств','Mounted node verified')
    find('Найдено недельных записей: 1.')
    find('Последняя записанная причина: Материалы и поставки')
    click('История разборов (1)')
    find('Пояснение: Supply shipment not received')
    assert d.head()==reviewed_head
    v.capture('atlas-weekly-review-cold-restore-820')
    print('ATLAS_WEEKLY_REVIEW_NATIVE_COLD_RESTORE_PASS',flush=True)

    # Use the actual ordinary Change editor, decision and linked Work.
    # The source is the exact persisted review, never a title-only link.
    correction_title='Confirm delivery and mount node'
    click('Подготовить предложение по разбору '+first)
    d.window_title_contains('Форма: Изменение для устранения: Разбор обязательства: Dense Work 0329',25)
    field=v.editor_field('Что предлагается изменить?',types=('Edit',))
    assert field.get_value()==correction_title
    v.capture('atlas-weekly-response-proposal-form-820')
    assert d.head()==reviewed_head
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    d.wait_text('Предложение по разбору создано в черновике.',35)
    correction_scope='Изменение: '+correction_title+' — Project 118'
    find('Предложено',scope=correction_scope)
    assert d.head()==reviewed_head
    native.click_named('Сохранить','Button')
    proposed_head=v.await_saved(reviewed_head)
    before_correction=base.stored_project(reviewed_head,'load-project-118')
    proposed=base.stored_project(proposed_head,'load-project-118')
    assert proposed_head['revision']==reviewed_head['revision']+1
    assert proposed['changes'][:-1]==before_correction['changes']
    correction=proposed['changes'][-1]
    assert correction['weeklyReviewId']==review['id'] and 'causeKey' not in correction
    assert correction['status']=='proposed' and correction['title']==correction_title
    assert 'Supply shipment not received' in correction['description']
    assert {k:value for k,value in proposed.items() if k!='changes'}=={k:value for k,value in before_correction.items() if k!='changes'}
    assert base.stored_project(proposed_head,'load-project-119')==base.stored_project(reviewed_head,'load-project-119')
    print('ATLAS_WEEKLY_RESPONSE_NATIVE_PROPOSAL_SAVE_PASS',flush=True)
    click('Решение',scope=correction_scope)
    d.window_title_contains('Форма: Решение: '+correction_title,25)
    v.set_editor_text('Почему принято это решение?','Delivery remedy approved by manager')
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    assert d.head()==proposed_head
    click('＋ Создать связанную работу',scope=correction_scope)
    d.window_title_contains('Форма: Работа по утверждённому изменению',25)
    v.set_editor_text('Конкретная работа','Receive missing supply')
    v.set_editor_text('Ответственный','Supply team')
    v.find_control('Применить к черновику',types={'Button'},scroll=True).click_input()
    v.await_no_form()
    assert d.head()==proposed_head
    native.click_named('Сохранить','Button')
    action_head=v.await_saved(proposed_head)
    acted=base.stored_project(action_head,'load-project-118')
    assert acted['weeklyCommitments']==before_correction['weeklyCommitments']
    assert acted['weeklyCommitmentReviews']==before_correction['weeklyCommitmentReviews']
    assert acted['items'][:-1]==before_correction['items']
    action_work=acted['items'][-1]
    assert action_work['title']=='Receive missing supply' and action_work['assignee']=='Supply team'
    assert action_work['changeId']==correction['id'] and action_work['state']=='todo'
    assert acted['changes'][:-1]==before_correction['changes']
    assert acted['changes'][-1]['weeklyReviewId']==correction['weeklyReviewId'] and acted['changes'][-1]['status']=='approved'
    assert acted['decisions'][:len(before_correction['decisions'])]==before_correction['decisions']
    assert any(x.get('changeId')==correction['id'] and x.get('status')=='approved' and x.get('text')=='Delivery remedy approved by manager' for x in acted['decisions'])
    old_blocks={x['id']:x['sha256'] for x in reviewed_head['projects']}
    new_blocks={x['id']:x['sha256'] for x in action_head['projects']}
    assert old_blocks.keys()==new_blocks.keys()
    assert {pid for pid in old_blocks if old_blocks[pid]!=new_blocks[pid]}=={'load-project-118'}
    print('ATLAS_WEEKLY_RESPONSE_NATIVE_APPROVAL_WORK_PASS',flush=True)
    d.stop()
    launch()
    assert d.head()==action_head
    click('К рабочему дню')
    click('Недельные обязательства')
    enter_search('Поиск недельных обязательств','Mounted node verified')
    find('Найдено недельных записей: 1.')
    find('Связанное изменение: '+correction_title+' · Утверждено')
    click('Связанные работы (1)')
    find('Receive missing supply')
    v.capture('atlas-weekly-response-cold-restore-820')
    click('Открыть связанное изменение')
    d.window_title_contains('Project 118 — Изменения',25)
    d.wait_text('Предложения и утверждённые изменения',35)
    # The linked-Work count is rendered as multiple UIA text nodes in
    # WebView2. Require the actual named Change group and its actionable,
    # status-dependent control instead of a concatenated Text caption.
    find('Утверждено',scope=correction_scope)
    click('＋ Ещё связанная работа',scope=correction_scope)
    d.window_title_contains('Форма: Работа по утверждённому изменению',25)
    assert v.editor_field('Конкретная работа',types=('Edit',)).get_value()==correction_title
    v.capture('atlas-weekly-response-exact-change-820')
    assert d.head()==action_head
    native.click_named_after_scroll('Отмена','Button')
    v.await_no_form()
    assert d.head()==action_head
    assert base.stored_project(action_head,'load-project-118')==acted
    print('ATLAS_WEEKLY_RESPONSE_NATIVE_COLD_CHANGE_PASS',flush=True)
    native.click_named('Главная','Button')
    d.wait_text('Настроить дашборд',35)
    click('К рабочему дню')
    find('Найдено недельных записей: 1.')
    click('Связанные работы (1)')
    click('Открыть корректирующую работу Receive missing supply проекта Project 118')
    d.window_title_contains('Project 118',25)
    target_name='Открыть работу Receive missing supply'
    until=time.monotonic()+25
    while time.monotonic()<until:
        targets=native.visible_named(target_name,'Button')
        if len(targets)==1 and native.physical_button_point(targets[0]) is not None:break
        time.sleep(.25)
    else:raise AssertionError('Exact corrective Work was not physically exposed')
    native.click_named_after_scroll(target_name,'Button')
    assert_work_editor('Receive missing supply')
    v.capture('atlas-weekly-response-exact-editor-820')
    assert d.head()==action_head
    print('ATLAS_WEEKLY_RESPONSE_NATIVE_COLD_ROUTES_PASS',flush=True)



if __name__=='__main__':
    try:qualify()
    except Exception:
        v.capture('atlas-unified-network-failure-820')
        raise
    finally:d.stop()
