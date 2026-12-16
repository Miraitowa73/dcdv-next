'use strict';
(() => {
  const auth = window.DcdvCloudAuth.createClient({ baseUrl: window.DCDV_ACCOUNT_API_BASE, utils: window.DcdvLocalAuth, storage: window.sessionStorage, fetch: window.fetch.bind(window) });
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const metricsHelp = '耗时累计至首次通过，仅计算本关页面在前台的时间；后台和其他页面暂停。错误次数按提交未通过计，网络或服务故障不计，复习不改写记录。“≥”表示从功能更新后开始记录；旧数据无法补算。';
  function duration(ms) {
    if (!Number.isSafeInteger(ms) || ms < 0) return '未记录';
    const seconds = Math.floor(ms / 1000);
    if (!seconds) return '不足 1 秒';
    const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60), rest = seconds % 60;
    return `${hours ? `${hours}小时 ` : ''}${minutes ? `${minutes}分 ` : ''}${rest || (!hours && !minutes) ? `${rest}秒` : ''}`.trim();
  }
  function totalTime(item) {
    if (!item.completed) return '尚未通关';
    if (item.completionTimeMs == null) return '未记录';
    return `${item.completionTimePartial ? '≥ ' : ''}${duration(item.completionTimeMs)}${item.completionTimeRecorded < item.completed ? `<small class="metric-note">仅 ${Number(item.completionTimeRecorded) || 0} / ${Number(item.completed)} 关有记录</small>` : ''}`;
  }
  function errorsText(count, partial) { return Number.isSafeInteger(count) && count >= 0 ? `${partial ? '≥ ' : ''}${count} 次` : '未记录'; }
  function levelTime(level) {
    const ms = level.completed ? level.completionTimeMs : level.elapsedMs;
    if (ms == null) return '未记录';
    return `${level.metricsPartial ? '≥ ' : ''}${duration(ms)}${level.completed ? '' : '<small class="metric-note">进行中 · 累计</small>'}`;
  }
  const api = (path, data, method) => auth.request(path, { method: method || (data === undefined ? 'GET' : 'POST'), data });
  let user, teacherAccounts = [], classes = [], selected = null, roster = [], currentPage = 1, preview = null, loadVersion = 0, busy = false, pendingConfirmation = null;
  const dialog = $('#dialog');
  function notice(message, error = false) {
    const node = $('#notice'); node.hidden = !message; node.classList.toggle('error', error); node.textContent = message;
    $('#dialog-notice')?.remove();
    if (message && dialog.open) { const alert = document.createElement('p'); alert.id = 'dialog-notice'; alert.setAttribute('role', 'alert'); alert.className = error ? 'error-text' : 'help'; alert.textContent = message; $('#dialog-content').prepend(alert); }
  }
  function error(cause) {
    notice(cause.message || '操作失败，请重试。', true);
    if (cause.status === 401) { dialog.close(); renderSignedOut(); }
    if (cause.status === 403) { roster = []; preview = null; selected = null; $('#content').innerHTML = '<div class="empty">权限已改变，请刷新页面重新读取账号。</div>'; dialog.close(); }
  }
  async function run(operation) {
    if (busy) return;
    busy = true; document.body.setAttribute('aria-busy', 'true');
    try { await operation(); } catch (cause) { error(cause); }
    finally { busy = false; document.body.removeAttribute('aria-busy'); }
  }
  function modal(title, content, footer = '') {
    dialog.classList.toggle('has-footer', !!footer);
    $('#dialog-content').innerHTML = `<div class="dialog-head"><h2>${esc(title)}</h2><button data-action="close" aria-label="关闭窗口">关闭</button></div><div class="dialog-body">${content}</div>${footer ? `<div class="dialog-footer">${footer}</div>` : ''}`;
    if (!dialog.open) dialog.showModal();
  }
  const practiceHistory = PracticeHistory.create({api,modal,esc});
  function confirmAction(message) {
    return new Promise(resolve => {
      pendingConfirmation = resolve;
      modal('确认操作', `<p class="subtext">${esc(message)}</p><div class="actions"><button data-action="cancel-confirmation">取消</button><button class="danger" data-action="accept-confirmation">确认</button></div>`);
      dialog.querySelector('[data-action="cancel-confirmation"]').focus();
    });
  }
  function finishConfirmation(accepted) {
    const resolve = pendingConfirmation;
    if (!resolve) return;
    pendingConfirmation = null;
    dialog.close(); $('#dialog-content').replaceChildren();
    resolve(accepted);
  }
  function renderSignedOut() {
    user = null; roster = []; classes = []; selected = null; preview = null;
    $('#identity').textContent = ''; $('#class-nav').replaceChildren(); $('#create-class').hidden = true;
    $('#profile-action').hidden = $('#password-action').hidden = $('#logout-action').hidden = true;
    $('#nav-title').textContent = '请先登录';
    $('#content').innerHTML = '<div class="empty"><h2>登录后进入教学空间</h2><p>老师账号由管理员开通，学生可以用学号注册。</p><a href="./">前往登录 →</a></div>';
  }
  function passwordForm(required) {
    return `<form id="password-form" class="form-panel"><p class="eyebrow">账号安全</p><h1>${required ? '首次登录，请修改密码' : '修改登录密码'}</h1><p>${required ? '当前使用的是临时密码。设置自己的密码后，即可进入学习或班级管理。' : '修改后其他电脑的登录凭证将失效，需要重新登录。'}</p>${required ? '' : '<label>当前密码<input type="password" name="currentPassword" autocomplete="current-password" minlength="6" maxlength="72" required></label>'}<label>新密码<input type="password" name="newPassword" autocomplete="new-password" minlength="8" maxlength="72" placeholder="8–72 个字符" required></label><label>确认新密码<input type="password" name="confirmation" autocomplete="new-password" minlength="8" maxlength="72" required></label><button type="submit" class="primary full">保存新密码并继续</button></form>`;
  }
  async function paged(path, field) {
    let cursor = null; const output = [];
    do {
      const response = await api(path + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''));
      output.push(...response[field]); cursor = response.cursor;
    } while (cursor);
    return output;
  }
  function renderIdentity() {
    $('#identity').textContent = `${user.displayName || user.username} · ${{ admin: '管理员', teacher: '老师', student: '学生' }[user.role] || '学生'}`;
  }
  async function refreshStudentName() {
    if (!document.hidden && user?.role === 'student' && await auth.refreshStudentName() && user) renderIdentity();
  }
  document.addEventListener('visibilitychange', refreshStudentName);
  window.addEventListener('focus', refreshStudentName);
  async function loadHome() {
    renderIdentity();
    $('#logout-action').hidden = false; $('#password-action').hidden = !!user.mustChangePassword;
    $('#profile-action').hidden = !!user.mustChangePassword || !['teacher', 'admin'].includes(user.role);
    if (user.mustChangePassword) { $('#nav-title').textContent = '设置个人密码'; $('#content').innerHTML = passwordForm(true); return; }
    if (user.role === 'admin') { $('#nav-title').textContent = '老师账号管理'; await renderTeachers(); }
    else if (user.role === 'teacher') { $('#nav-title').textContent = '我的班级'; $('#create-class').hidden = false; await loadClasses(); }
    else { $('#nav-title').textContent = '我的班级'; await renderStudentClasses(); }
  }
  async function renderTeachers() {
    const teachers = teacherAccounts = await paged('admin/teachers', 'teachers');
    $('#content').innerHTML = `<div class="heading-row"><div><p class="eyebrow">账号管理</p><h1>老师账号</h1><p class="subtext">登录账号用于登录；显示姓名支持中文，学生会看到此姓名。修改姓名不改变登录账号、密码或学习进度。</p></div><button class="primary" data-action="add-teacher">＋ 开通老师账号</button></div><div class="table-wrap"><table><thead><tr><th>登录账号</th><th>显示姓名</th><th>身份</th><th>操作</th></tr></thead><tbody>${teachers.map(item => `<tr><td class="mono">${esc(item.username)}</td><td>${esc(item.displayName || '—')}</td><td>${item.role === 'teacher' ? '老师' : '已撤销教师权限'}</td><td>${item.role === 'teacher' ? `<button data-action="rename-teacher" data-username="${esc(item.username)}">修改姓名</button> <button data-action="reset-teacher" data-username="${esc(item.username)}">重置临时密码</button> <button class="danger" data-action="revoke-teacher" data-username="${esc(item.username)}">撤销权限</button>` : '可通过“开通老师账号”重新授权'}</td></tr>`).join('') || '<tr><td colspan="4">暂无老师账号，请点击右上角开通。</td></tr>'}</tbody></table></div>`;
  }
  async function loadClasses() {
    classes = await paged('classes', 'classes');
    $('#class-nav').innerHTML = classes.map(group => `<button data-action="select-class" data-id="${esc(group.id)}" class="${selected?.id === group.id ? 'active' : ''}">${esc(group.name)}${group.archived ? '<small>已归档</small>' : ''}</button>`).join('');
    if (selected) selected = classes.find(group => group.id === selected.id) || null;
    if (!selected) selected = classes.find(group => !group.archived) || classes[0] || null;
    if (selected) await selectClass(selected.id);
    else $('#content').innerHTML = '<div class="empty"><h2>从一个班级开始</h2><p>创建班级后，导入学号与姓名，就可以查看学生的学习进度。</p><button class="primary" data-action="create-class">＋ 创建班级</button></div>';
  }
  async function selectClass(id) {
    selected = classes.find(group => group.id === id); if (!selected) return;
    const version = ++loadVersion;
    $('#class-nav').querySelectorAll('button').forEach(button => button.classList.toggle('active', button.dataset.id === id));
    $('#content').innerHTML = '<div class="empty">正在读取班级名单与进度…</div>';
    const loaded = await paged(`classes/${id}/students`, 'students');
    if (version !== loadVersion) return;
    roster = loaded; currentPage = 1; renderClass();
  }
  function renderClass() {
    const started = roster.filter(item => item.completed > 0).length;
    const average = roster.length ? Math.round(roster.reduce((sum, item) => sum + item.rate, 0) / roster.length) : 0;
    $('#content').innerHTML = `<div class="heading-row"><div><p class="eyebrow">数字电路 · 学习进度</p><h1>${esc(selected.name)} ${selected.archived ? '<span class="pill warn">已归档</span>' : ''}</h1><p class="subtext">共用 39 关学习进度，用于教学跟踪。最近同步时间不代表在线状态。</p></div><div class="actions"><button data-action="rename-class">改名</button><button data-action="archive-class">${selected.archived ? '恢复班级' : '归档'}</button><button data-action="refresh">刷新进度</button>${selected.archived ? '' : '<button class="primary" data-action="import">导入学生</button>'}</div></div><div class="stats"><div class="stat"><strong>${roster.length}</strong><span>班级学生</span></div><div class="stat"><strong>${started}</strong><span>已通过至少一关</span></div><div class="stat"><strong>${average}%</strong><span>平均完成率</span></div></div><p class="help">${metricsHelp}</p><div class="toolbar"><input id="search" type="search" placeholder="搜索学号或姓名" aria-label="搜索学号或姓名"><select id="sort" aria-label="排序"><option value="number">按学号排序</option><option value="desc">完成率从高到低</option><option value="asc">完成率从低到高</option></select><span class="count" id="count"></span></div><div class="table-wrap"><table><thead><tr><th>学号</th><th>姓名</th><th>完成关数</th><th>完成率</th><th>通关总耗时</th><th>错误次数</th><th>最近同步时间</th><th>操作</th></tr></thead><tbody id="students"></tbody></table></div><div id="pager" class="pager"></div>`;
    renderStudents();
  }
  function studentNameCell(item) {
    const name = '<span>' + esc(item.name) + '</span>';
    if (selected.archived || user.role !== 'teacher') return name;
    return `<div class="student-name">${name}<button type="button" class="link" data-action="rename-student"
      data-id="${esc(item.userId)}" aria-label="修改学生姓名，${esc(item.name)}，学号 ${esc(item.studentNumber)}">改名</button></div>`;
  }
  function editStudentName(id) {
    const member = roster.find(item => item.userId === id);
    if (user.role !== 'teacher' || !selected || selected.archived || !member) throw new Error('名单已变化，请刷新进度后重试。');
    modal('修改学生姓名', `<form id="student-name-form" data-class="${esc(selected.id)}" data-id="${esc(member.userId)}">
      <p class="subtext">${esc(selected.name)} · 学号 <span class="mono">${esc(member.studentNumber)}</span></p>
      <label>学生姓名<input name="studentName" value="${esc(member.name)}" required maxlength="40" autocomplete="off" autofocus></label>
      <p class="help">保存后会同步更新学生账号和本班显示的姓名。学号、密码、学习进度和其他班级的名单保持不变。</p>
      <div class="actions"><button type="button" data-action="close">取消</button><button class="primary" type="submit">保存姓名</button></div>
    </form>`);
    $('#student-name-form input').select();
  }
  async function saveStudentName(form, value) {
    const member = roster.find(item => item.userId === form.dataset.id);
    if (user.role !== 'teacher' || form.dataset.class !== selected?.id || !member) throw new Error('名单已变化，请刷新进度后重试。');
    const submit = form.querySelector('[type="submit"]');
    const input = form.elements.studentName;
    submit.textContent = '正在保存…';
    input.readOnly = true;
    dialog.querySelectorAll('button').forEach(button => { button.disabled = true; });
    try {
      const name = await DcdvRoster.renameStudent(api, selected, member, value);
      dialog.close();
      member.name = name;
      const search = $('#search');
      if (!matchesStudent(member, search.value)) search.value = member.studentNumber;
      renderStudents();
      notice(`学号 ${member.studentNumber} 的账号和本班姓名已同步为${name}。`);
      document.querySelector(`[data-action="rename-student"][data-id="${CSS.escape(member.userId)}"]`)?.focus();
    } finally {
      submit.textContent = '保存姓名';
      input.readOnly = false;
      dialog.querySelectorAll('button').forEach(button => { button.disabled = false; });
    }
  }
  function matchesStudent(item, query) {
    return `${item.studentNumber} ${item.name}`.toLowerCase().includes(query.trim().toLowerCase());
  }
  function renderStudents() {
    const query = $('#search')?.value || ''; const sort = $('#sort')?.value || 'number';
    const filtered = roster.filter(item => matchesStudent(item, query)).sort((a, b) => (sort === 'desc' ? b.rate - a.rate : sort === 'asc' ? a.rate - b.rate : 0) || a.studentNumber.localeCompare(b.studentNumber));
    const pages = Math.max(1, Math.ceil(filtered.length / 50)); currentPage = Math.min(currentPage, pages);
    $('#count').textContent = `共 ${filtered.length} 人 · 每页 50 人`;
    $('#students').innerHTML = filtered.slice((currentPage - 1) * 50, currentPage * 50).map(item => `<tr><td class="mono">${esc(item.studentNumber)}</td><td>${studentNameCell(item)}</td><td>${item.completed} / ${item.total}</td><td><div class="progress"><div class="track"><span style="width:${Number(item.rate) || 0}%"></span></div>${item.rate}%</div></td><td>${totalTime(item)}</td><td>${errorsText(item.errorCount, item.errorsPartial)}</td><td class="muted">${item.updatedAt ? esc(new Date(item.updatedAt).toLocaleString('zh-CN', { hour12: false })) : '尚未同步'}</td><td><div class="actions"><button class="link" data-action="detail" data-id="${esc(item.userId)}">闯关明细</button><button data-action="practice" data-id="${esc(item.userId)}">练习记录</button><button data-action="remove" data-id="${esc(item.userId)}">移出班级</button></div></td></tr>`).join('') || '<tr><td colspan="8" class="empty">没有符合条件的学生。可导入名单，或调整搜索条件。</td></tr>';
    $('#pager').innerHTML = `<button data-action="previous" ${currentPage === 1 ? 'disabled' : ''}>上一页</button><span>${currentPage} / ${pages}</span><button data-action="next" ${currentPage === pages ? 'disabled' : ''}>下一页</button>`;
  }
  async function renderStudentClasses() {
    const groups = await paged('my-classes', 'classes');
    $('#content').innerHTML = `<p class="eyebrow">学习账号</p><h1>我的班级</h1><p class="subtext">班级由老师导入学号加入。所属班级的老师可以查看你的关卡完成情况、最新判定、提示使用次数、首次通关耗时与错误次数。<br>各班共用闯关统计。数字电路设计练习按所选班级保存，负责老师可查看你提交的表格和代码、检查反馈、修改、查看提示与参考答案及波形对比的记录和时间。未提交的草稿只保存在本机。</p>${groups.map(group => `<section class="student-class"><h3>${esc(group.name)} ${group.archived ? '<span class="pill warn">已归档</span>' : ''}</h3><span class="muted">负责老师：${esc(group.teacher)}</span></section>`).join('') || '<div class="empty">暂未加入班级。请将你的学号告知老师，由老师导入名单。</div>'}<p class="help">账号：${esc(user.username)}${user.studentNumber ? '' : ' · 当前为旧用户名账号；导入名单按学号账号匹配，不会自动合并账号。'}</p><a href="./?learn=1">继续学习 →</a>`;
  }
  function showImport() {
    preview = null;
    modal('导入学生名单', `<p class="subtext">使用“学号、姓名”两列。新账号的临时密码为学号后六位，首次登录必须修改；已有账号保留密码和进度。</p><div class="actions"><button data-action="template-xlsx">下载 Excel 模板</button><button data-action="template-csv">下载 CSV 模板</button></div><div class="upload-panel"><label for="roster-file">选择名单文件</label><input id="roster-file" type="file" accept=".xlsx,.csv"><p class="help">每次最多 500 人，文件不超过 2 MB。请将学号设为文本并核对前导 0。Excel 读取首个工作表；CSV 请使用 UTF-8 编码。</p><button class="primary" data-action="preview">检查并预览名单</button></div><div id="import-result"></div>`, '<p id="import-status" class="help" role="status" aria-live="polite">选择文件并预览，确认后才会加入班级。</p><button class="primary" data-action="commit-import" disabled>确认导入</button>');
  }
  function resetImportPreview(message = '文件已更换，请重新检查并预览名单。') {
    preview = null; $('#import-result').replaceChildren();
    $('#import-status').textContent = message;
    const button = dialog.querySelector('.dialog-footer button');
    button.dataset.action = 'commit-import'; button.textContent = '确认导入'; button.disabled = true;
  }
  function renderPreview() {
    const counts = { new: 0, existing: 0, member: 0, error: 0 }; preview.rows.forEach(row => counts[row.status]++);
    $('#import-result').innerHTML = `<p class="result-line">新增账号 ${counts.new} 人 · 已有账号 ${counts.existing} 人 · 已在班级 ${counts.member} 人 · 错误 ${counts.error} 行</p><p class="help">错误行会跳过。姓名不同的行需逐一确认；导入将仅更新本班名单姓名。</p><div class="table-wrap"><table><thead><tr><th>行</th><th>学号</th><th>姓名</th><th>检查结果</th><th>姓名确认</th></tr></thead><tbody>${preview.rows.map(row => `<tr><td>${row.index + 2}</td><td class="mono">${esc(row.studentNumber)}</td><td>${esc(row.name)}</td><td><span id="row-result-${row.index}" class="${row.status === 'error' ? 'error-text' : ''}">${esc(row.error || ({ new: '将新建学生账号', existing: '将加入本班，保留密码和进度', member: '已在班级，保留密码和进度' }[row.status]))}</span></td><td>${row.nameConflict ? `<label class="check"><input type="checkbox" data-confirm="${row.index}">原姓名“${esc(row.priorName)}”，确认使用“${esc(row.name)}”</label>` : '—'}</td></tr>`).join('')}</tbody></table></div>`;
    preview.succeeded = new Set();
    const valid = preview.rows.length - counts.error;
    $('#import-status').textContent = valid ? `预览完成，${valid} 名学生待确认。点击“确认导入”后才会加入班级。` : '没有可导入的学生，请修改错误行后重新选择文件。';
    const button = dialog.querySelector('[data-action="commit-import"]');
    button.textContent = valid ? `确认导入 ${valid} 名学生` : '没有有效行'; button.disabled = !valid;
    $('#import-result').scrollIntoView({ block: 'start' });
  }
  async function commitImport() {
    if (!preview) return;
    const rows = preview.rows.filter(row => row.status !== 'error' && !preview.succeeded.has(row.index));
    const confirmedNames = [...dialog.querySelectorAll('[data-confirm]:checked')].map(input => Number(input.dataset.confirm));
    if (rows.some(row => row.nameConflict && !confirmedNames.includes(row.index))) throw new Error('请先勾选确认姓名不一致的行。');
    if (!rows.length) throw new Error('没有需要导入的有效行。');
    for (let index = 0; index < rows.length; index += 5) {
      $('#import-status').textContent = `正在导入第 ${index + 1}–${Math.min(index + 5, rows.length)} 行，请保持页面打开…`;
      const result = await api(`classes/${selected.id}/import`, { previewId: preview.previewId, indices: rows.slice(index, index + 5).map(row => row.index), confirmedNames });
      for (const item of result.results) {
        const node = $(`#row-result-${item.index}`); node.classList.toggle('error-text', item.status === 'error');
        node.textContent = item.status === 'success' ? (item.created ? '已创建账号并加入班级' : '已加入班级，密码和进度保留') : item.message;
        if (item.status === 'success') preview.succeeded.add(item.index);
      }
    }
    const remaining = preview.rows.filter(row => row.status !== 'error' && !preview.succeeded.has(row.index)).length;
    $('#import-status').textContent = `已成功导入 ${preview.succeeded.size} 人。${remaining ? `另有 ${remaining} 行未完成，可点击按钮重试。` : '班级名单已更新。'}`;
    const button = dialog.querySelector('[data-action="commit-import"]'); button.textContent = remaining ? '重试未完成的行' : '完成，查看班级';
    if (!remaining) button.dataset.action = 'close';
    await selectClass(selected.id);
  }
  function download(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-action]'); if (!button || button.disabled) return;
    if (pendingConfirmation) {
      if (['accept-confirmation', 'cancel-confirmation', 'close'].includes(button.dataset.action)) finishConfirmation(button.dataset.action === 'accept-confirmation');
      return;
    }
    if (busy) return;
    run(async () => {
      notice('');
      const action = button.dataset.action;
      if (action === 'close') { dialog.close(); $('#dialog-content').replaceChildren(); preview = null; }
      else if (action === 'logout') { await auth.clearSession(); dialog.close(); $('#dialog-content').replaceChildren(); renderSignedOut(); }
      else if (action === 'password') modal('账号密码', passwordForm(false));
      else if (action === 'profile' || action === 'rename-teacher') {
        const target = action === 'profile' ? user : teacherAccounts.find(item => item.username === button.dataset.username);
        if (!target) throw new Error('账号信息已改变，请刷新重试。');
        modal('修改显示姓名', `<form id="name-form" data-mode="${action}" data-username="${esc(target.username)}"><label>登录账号<input value="${esc(target.username)}" readonly aria-readonly="true" autocomplete="off"></label><label>显示姓名<input name="displayName" value="${esc(target.displayName || '')}" autocomplete="name" maxlength="40" placeholder="请输入中文姓名，例如：李明" required></label><p class="help">学生和管理员会看到此姓名。这里不填写密码；保存后登录账号、密码、班级和进度保持不变。</p><button type="submit" class="primary">保存姓名</button></form>`);
      }
      else if (action === 'rename-student') editStudentName(button.dataset.id);
      else if (action.startsWith('practice')) await practiceHistory(action,button,selected.id);
    else if (action === 'select-class') await selectClass(button.dataset.id);
      else if (action === 'refresh') await selectClass(selected.id);
      else if (action === 'previous' || action === 'next') { currentPage += action === 'next' ? 1 : -1; renderStudents(); }
      else if (action === 'create-class' || action === 'rename-class') modal(action === 'create-class' ? '创建班级' : '修改班级名称', `<form id="class-form" data-mode="${action}" data-id="${action === 'create-class' ? crypto.randomUUID() : selected.id}"><label>班级名称<input name="name" maxlength="40" required value="${action === 'rename-class' ? esc(selected.name) : ''}" placeholder="例如：2026 级数字电路 1 班"></label><button class="primary" type="submit">保存班级</button></form>`);
      else if (action === 'archive-class') {
        if (!await confirmAction(selected.archived ? '恢复这个班级，继续导入与管理学生？' : '归档后停止导入，学生账号和进度仍保留。确定归档？')) return;
        await api(`classes/${selected.id}`, { archived: !selected.archived }, 'PUT'); await loadClasses();
      } else if (action === 'remove') {
        const member = roster.find(item => item.userId === button.dataset.id);
        if (!await confirmAction(`将 ${member.name}（${member.studentNumber}）移出本班？账号与学习进度保留。`)) return;
        await api(`classes/${selected.id}/students/${member.userId}/remove`, {}); await selectClass(selected.id);
      } else if (action === 'detail') {
        const item = await api(`classes/${selected.id}/students/${button.dataset.id}/progress`);
        modal(`${item.name} · ${item.studentNumber}`, `<p class="subtext">已完成 ${item.completed} / ${item.total} 关 · 通关总耗时：${totalTime(item)} · 错误次数：${errorsText(item.errorCount, item.errorsPartial)}</p><p class="help">${metricsHelp}</p><div class="table-wrap"><table><thead><tr><th>项目</th><th>关卡</th><th>已完成</th><th>最新判定</th><th>提示次数</th><th>首次通关耗时</th><th>错误次数</th></tr></thead><tbody>${item.levels.map(level => `<tr><td>${esc(level.group)}</td><td>${esc(level.title)}</td><td>${level.completed ? '<span class="pill">已完成</span>' : '未完成'}</td><td>${{ passed: '通过', failed: '未通过', unattempted: '未作答' }[level.latestResult] || '未作答'}</td><td>${level.hints}</td><td>${levelTime(level)}</td><td>${errorsText(level.errorCount, level.metricsPartial)}</td></tr>`).join('')}</tbody></table></div>`);
      } else if (action === 'import') showImport();
      else if (action === 'template-csv') download('\ufeff学号,姓名\r\n', '学生名单模板.csv', 'text/csv;charset=utf-8');
      else if (action === 'template-xlsx') {
        if (!window.XLSX) throw new Error('Excel 组件未加载，请刷新或使用 CSV。');
        XLSX.writeFile(DcdvRoster.template(XLSX), '学生名单模板.xlsx');
      } else if (action === 'preview') {
        resetImportPreview('正在检查名单，请稍候…');
        try {
          const rows = await DcdvRoster.readFile($('#roster-file').files[0], window.XLSX);
          preview = await api(`classes/${selected.id}/import/preview`, { rows }); renderPreview();
        } catch (cause) { $('#import-status').textContent = '预览未完成，请按错误提示处理后重试。'; throw cause; }
      } else if (action === 'commit-import') await commitImport();
      else if (action === 'add-teacher') modal('开通老师账号', '<form id="teacher-form"><label>开通方式<select name="mode"><option value="new">创建新老师账号</option><option value="existing">给已有账号授予老师权限</option></select></label><label>登录账号<input name="username" minlength="2" maxlength="24" autocomplete="username" placeholder="用于登录，例如：teacher01" required></label><label>显示姓名（用于新账号）<input name="displayName" maxlength="40" autocomplete="name" placeholder="填写中文姓名，不要填写密码" required></label><p class="help">新账号生成随机临时密码，首次登录须修改。已有账号保留密码、资料与进度。</p><button class="primary" type="submit">开通老师权限</button></form>');
      else if (action === 'reset-teacher') {
        if (!await confirmAction(`为 ${button.dataset.username} 生成新的临时密码？此老师的现有登录将失效，首次登录必须改密。`)) return;
        const response = await api('admin/teachers/reset-password', { username: button.dataset.username });
        modal('新的临时密码', `<p>账号：${esc(response.user.username)}</p><p class="subtext">请交给这位老师，关闭后不再显示。</p><div class="secret">${esc(response.temporaryPassword)}</div>`);
      } else if (action === 'revoke-teacher') {
        if (!await confirmAction(`撤销 ${button.dataset.username} 的老师权限？该账号将立即无法管理班级。`)) return;
        await api('admin/teachers/revoke', { username: button.dataset.username }); await renderTeachers();
      }
    });
  });
  document.addEventListener('submit', event => {
    const form = event.target; if (!['password-form', 'class-form', 'teacher-form', 'name-form', 'student-name-form'].includes(form.id)) return;
    event.preventDefault();
    run(async () => {
      notice(''); const fields = Object.fromEntries(new FormData(form));
      if (form.id === 'password-form') {
        if (fields.newPassword !== fields.confirmation) throw new Error('两次输入的新密码不一致。');
        user = await auth.changePassword(fields.currentPassword, fields.newPassword); form.reset(); dialog.close(); $('#dialog-content').replaceChildren();
        notice('密码已更新，其他设备需要重新登录。');
        if (user.role === 'student') location.assign('./?learn=1'); else await loadHome();
      } else if (form.id === 'student-name-form') {
        await saveStudentName(form, fields.studentName);
      } else if (form.id === 'name-form') {
        const own = form.dataset.mode === 'profile';
        const response = await api(own ? 'profile' : 'admin/teachers/profile', { displayName: fields.displayName, ...(own ? {} : { username: form.dataset.username }) });
        dialog.close();
        if (own) { user = response.user; await loadHome(); } else await renderTeachers();
        notice('显示姓名已更新，登录账号和密码不变。');
      } else if (form.id === 'class-form') {
        const response = form.dataset.mode === 'create-class' ? await api('classes', { id: form.dataset.id, name: fields.name }) : await api(`classes/${form.dataset.id}`, { name: fields.name }, 'PUT');
        selected = response.class; dialog.close(); await loadClasses();
      } else if (form.id === 'teacher-form') {
        const response = await api('admin/teachers', { username: fields.username, displayName: fields.displayName, useExisting: fields.mode === 'existing' });
        await renderTeachers();
        if (response.temporaryPassword) modal('老师账号已开通', `<p>账号：<strong class="mono">${esc(response.user.username)}</strong></p><p class="subtext">请将临时密码交给这位老师，首次登录必须修改。关闭后不再显示。</p><div class="secret">${esc(response.temporaryPassword)}</div>`);
        else { dialog.close(); notice('已有账号已获得老师权限，密码与进度保留。'); }
      }
    });
  });
  document.addEventListener('input', event => { if (event.target.id === 'search') { currentPage = 1; renderStudents(); } });
  document.addEventListener('change', event => {
    if (event.target.id === 'sort') { currentPage = 1; renderStudents(); }
    if (event.target.id === 'roster-file' && !busy) resetImportPreview();
  });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); if (pendingConfirmation) finishConfirmation(false); });
  dialog.addEventListener('close', () => { if (pendingConfirmation) finishConfirmation(false); if (!busy) { $('#dialog-content').replaceChildren(); preview = null; } });
  window.addEventListener('beforeunload', event => { if (busy && preview) { event.preventDefault(); event.returnValue = ''; } });
  run(async () => { user = await auth.restoreSession(); if (!user) renderSignedOut(); else await loadHome(); });
})();
