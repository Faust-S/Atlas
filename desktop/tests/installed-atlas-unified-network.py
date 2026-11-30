"""Native Windows UIA route for a large exact portfolio dependency map."""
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
spec=importlib.util.spec_from_file_location('atlas_network_driver',source)
base=importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
native,v,d,click,find=base.native,base.v,base.d,base.click,base.find
ARCHIVE=Path(os.environ['ATLAS_UNIFIED_NETWORK_IWXA'])

def enter_search(name,value):
    # An Edit can be geometrically inside the window yet under a sticky
    # navigation layer. Require a real hit and read back the native value
    # before checking the product's actual filtered result.
    field=find(name,role='Edit',require_hit=True)
    field.set_focus()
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


def launch():
    d.launch()
    win32gui.MoveWindow(d.handle,0,0,820,650,True)
    d.activate()
    d.wait_text('Настроить дашборд',45)

def qualify():
    with zipfile.ZipFile(ARCHIVE) as z:
        original=json.loads(z.read('content/objects.ndjson'))['data']['snapshot']
    assert len(original['projects'])==120 and len(original['portfolioLinks'])==119
    before=d.head()
    v.ARCHIVE=ARCHIVE
    launch()
    native.click_named('Портфель','Button')
    native.click_named('Файл','Button')
    native.click_named('Открыть архив .iwxa','Button')
    v.choose_archive()
    d.wait_text('Заменить портфель в черновике',35)
    assert d.head()==before
    native.click_named('Заменить портфель в черновике','Button')
    native.click_named('Сохранить','Button')
    saved=v.await_saved(before)
    assert len(saved['projects'])==120
    d.stop()
    launch()
    assert d.head()==saved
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
    enter_search('Поиск работ план-факт','Work 119-1')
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
    click('Рассчитать варианты исполнения')
    d.wait_text('Сравнение вариантов исполнения готово',45)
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

if __name__=='__main__':
    try:qualify()
    except Exception:
        v.capture('atlas-unified-network-failure-820')
        raise
    finally:d.stop()
