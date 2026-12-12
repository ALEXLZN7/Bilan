'use strict';

(function (global) {
  const Alerts = global.Alerts;
  const price = value => Number(value).toLocaleString('en-US', { maximumSignificantDigits: 16 });
  const direction = rule => rule.condition === 'above' ? '涨破' : '跌破';
  const timeFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

  const notificationLabels = {
    web: '网页版可试用规则和历史。Android 安装版支持后台检查与通知。',
    enabled: '系统通知已开启',
    prompt: '允许系统通知后可收到价格提醒横幅',
    'permission-denied': '系统通知权限未开启，请在手机的应用通知设置中允许',
    'notifications-disabled': '应用通知已关闭，请在手机的应用通知设置中开启',
    'channel-disabled': '价格提醒频道已关闭，请在手机设置中开启',
    'channel-silent': '价格提醒频道为静默，横幅由手机通知设置决定'
  };

  function el(tag, className, label) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  }

  function button(label, className = 'alert-action') {
    const node = el('button', className, label);
    node.type = 'button';
    return node;
  }

  function field(label, input) {
    const row = el('label', 'alert-field', label);
    row.append(input);
    return row;
  }

  function statusLine() {
    const node = el('p', 'alert-status');
    node.setAttribute('role', 'status');
    return node;
  }

  function createTrigger(onOpen) {
    const trigger = button('', 'kl-alert-button');
    trigger.setAttribute('aria-label', '设价格提醒');
    trigger.title = '设价格提醒';
    trigger.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></svg>';
    trigger.addEventListener('click', onOpen);
    return trigger;
  }

  function openEditor(host, symbol) {
    const dialog = el('dialog', 'alert-editor');
    dialog.setAttribute('aria-label', '设置价格提醒');
    const head = el('div', 'kl-sheet-head');
    const close = button('✕', 'kl-sheet-close');
    close.setAttribute('aria-label', '关闭提醒设置');
    close.addEventListener('click', () => dialog.close());
    head.append(el('div', 'kl-sheet-title', `价格提醒 · ${symbol}`), close);

    const form = el('form', 'alert-form');
    const condition = el('select', 'alert-input');
    for (const [value, name] of [['above', '涨破'], ['below', '跌破']]) {
      const option = el('option', '', name);
      option.value = value;
      condition.append(option);
    }
    const target = el('input', 'alert-input');
    Object.assign(target, { type: 'number', step: 'any', required: true, inputMode: 'decimal', placeholder: 'USDT' });
    const cool = el('input', 'alert-input');
    Object.assign(cool, { type: 'number', min: '0', max: '168', step: 'any', value: '4', required: true, inputMode: 'decimal' });
    const save = button('保存提醒', 'alert-action alert-primary');
    save.type = 'submit';
    const status = statusLine();
    form.append(field('提醒方向', condition), field('目标价（USDT）', target), field('冷却时间（小时）', cool),
      el('p', 'alert-hint', '价格进入目标价附近 0.5% 时会先提示。提醒和系统通知可在设置页管理。'), save, status);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      save.disabled = true;
      try {
        await Alerts.add({ symbol, condition: condition.value, target: target.valueAsNumber, cooldownHours: cool.valueAsNumber });
        if (dialog.open) dialog.close();
        Alerts.notificationState().then(notice => {
          if (notice.status === 'prompt') return Alerts.requestNotifications();
        }).catch(() => {});
      } catch (error) {
        if (dialog.open) status.textContent = error.message || '保存失败，请重试';
      } finally { save.disabled = false; }
    });
    dialog.append(head, form);
    dialog.addEventListener('close', () => { dialog.remove(); global.GLASS.refresh(); }, { once: true });
    host.append(dialog);
    dialog.showModal();
    global.GLASS.refresh();
    return () => { if (dialog.open) dialog.close(); };
  }

  function mountSettings(parent) {
    const section = el('section', 'st-sec alert-settings');
    const title = el('div', 'st-sec-title', '价格提醒');
    const panel = el('div', 'alert-panel');
    const note = el('p', 'alert-hint');
    const status = statusLine();
    const permission = button('允许系统通知');
    const check = button('立即检查一次');
    permission.hidden = check.hidden = true;
    const actions = el('div', 'alert-actions');
    actions.append(permission, check);
    const paused = el('input', 'alert-toggle');
    const dnd = el('input', 'alert-toggle');
    paused.type = dnd.type = 'checkbox';
    const dndStart = el('input', 'alert-input');
    const dndEnd = el('input', 'alert-input');
    dndStart.type = dndEnd.type = 'time';
    const times = el('div', 'alert-times');
    times.append(field('开始', dndStart), field('结束', dndEnd));
    panel.append(note, actions, field('暂停全部提醒', paused), field('免打扰', dnd), times, status);
    const list = el('div', 'alert-list');
    const history = el('details', 'alert-history');
    const historyTitle = el('summary', '', '触发历史');
    const historyList = el('div', 'alert-list');
    history.append(historyTitle, historyList);
    section.append(title, panel, list, history);
    parent.append(section);

    let alive = true;
    let refreshCount = 0;

    async function run(action, control, onSuccess) {
      if (control) control.disabled = true;
      try {
        const result = await action();
        if (alive && onSuccess) status.textContent = onSuccess(result);
        if (alive) await refresh();
      } catch (error) {
        if (alive) status.textContent = error.message || '操作失败，请重试';
      } finally { if (control) control.disabled = false; }
    }

    function renderRule(rule) {
      const row = el('div', 'st-row alert-rule');
      const desc = el('div', 'st-row-info');
      desc.append(el('div', 'st-row-label', `${rule.symbol} ${direction(rule)} ${price(rule.target)}`),
        el('div', 'st-row-sub', `接近 ${rule.proximity * 100}% · 冷却 ${rule.cooldownHours} 小时`));
      const enabled = el('input', 'alert-toggle');
      enabled.type = 'checkbox';
      enabled.checked = rule.enabled;
      enabled.setAttribute('aria-label', `启用 ${rule.symbol} ${direction(rule)}提醒`);
      enabled.addEventListener('change', () => run(() => Alerts.toggle(rule.id, enabled.checked), enabled));
      const remove = button('删除', 'alert-action alert-delete');
      remove.setAttribute('aria-label', `删除 ${rule.symbol} ${direction(rule)}提醒`);
      remove.addEventListener('click', () => run(() => Alerts.remove(rule.id), remove, () => '已删除提醒'));
      row.append(desc, enabled, remove);
      return row;
    }

    function renderHistory(event) {
      const row = el('div', 'alert-event');
      const name = event.kind === 'fire' ? '触及目标价' : '接近目标价';
      const at = event.barCloseAt ?? event.at;
      const delivery = { sent: '已通知', paused: '已暂停', quiet: '免打扰', pending: '待发送', 'permission-denied': '无通知权限', 'notifications-disabled': '应用通知关闭', 'channel-disabled': '频道关闭', 'channel-silent': '静默通知' };
      row.append(el('div', 'st-row-label', `${event.symbol} ${name} ${price(event.target)}`),
        el('div', 'st-row-sub', `${timeFormat.format(at)} · ${event.barCloseAt == null ? '参考价' : '该分钟收盘价'} ${price(event.observedPrice)} · ${delivery[event.delivery] ?? '仅记历史'}`));
      return row;
    }

    async function refresh() {
      const version = ++refreshCount;
      try {
        const [state, notice] = await Promise.all([Alerts.getState(), Alerts.notificationState()]);
        if (!alive || version !== refreshCount) return;
        paused.checked = state.meta.paused;
        dnd.checked = state.meta.dndEnabled;
        if (document.activeElement !== dndStart) dndStart.value = state.meta.dndStart;
        if (document.activeElement !== dndEnd) dndEnd.value = state.meta.dndEnd;
        dndStart.disabled = dndEnd.disabled = !dnd.checked;
        note.textContent = notificationLabels[notice.status] ?? notificationLabels.web;
        permission.hidden = notice.status !== 'prompt';
        check.hidden = !state.manualCheck;
        list.replaceChildren(...(state.alerts.length ? state.alerts.map(renderRule) : [el('p', 'alert-hint', '暂无提醒。可在币种 K 线页添加。')]));
        historyTitle.textContent = `触发历史（${state.history.length}）`;
        historyList.replaceChildren(...(state.history.length ? state.history.map(renderHistory) : [el('p', 'alert-hint', '暂无记录')]));
      } catch (error) {
        if (alive && version === refreshCount) status.textContent = error.message || '读取提醒失败';
      }
    }

    paused.addEventListener('change', () => run(() => Alerts.updateMeta({ paused: paused.checked }), paused));
    dnd.addEventListener('change', () => run(() => Alerts.updateMeta({ dndEnabled: dnd.checked }), dnd));
    dndStart.addEventListener('change', () => run(() => Alerts.updateMeta({ dndStart: dndStart.value }), dndStart));
    dndEnd.addEventListener('change', () => run(() => Alerts.updateMeta({ dndEnd: dndEnd.value }), dndEnd));
    permission.addEventListener('click', () => run(Alerts.requestNotifications, permission));
    check.addEventListener('click', () => run(Alerts.checkAll, check, result =>
      `检查结束 · ${result.hits} 条触发${result.incomplete ? '，部分行情待下一轮补查' : ''}`));
    global.addEventListener('pricealertschange', refresh);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return function () {
      alive = false;
      global.removeEventListener('pricealertschange', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }

  global.AlertsUI = { createTrigger, openEditor, mountSettings };
})(globalThis);
