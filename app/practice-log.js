'use strict';
// Keep drafts private. Only explicit snapshots and learning actions enter the outbox.
window.PracticeLog = (() => {
  const uuid = () => crypto.randomUUID();
  const label = () => document.getElementById('practice-sync');
  let owner = '', group = '', active, started, timer, last = 0;
  const oversized = value => new TextEncoder().encode(JSON.stringify(value)).length > 256*1024;
  const queued = new Map(), running = new Set(), sessions = new Map();
  const prefix = id => 'dcdv.practice.v1:out:' + id + ':';
  function status(message, warning = false) {
    const node = label();
    if (node) { node.textContent = message; node.classList.toggle('warning', warning); }
  }
  function refresh() {
    if (!owner) return;
    const jobs = [...queued.values()].filter(j => j.owner === owner);
    if (jobs.some(j=>j.volatile)) status('待同步 ' + jobs.length + ' 条 · 缓存失败，请勿关闭页面', true);
    else if (jobs.length) status('待同步 ' + jobs.length + ' 条' + (jobs.some(j => j.failed) ? ' · 点击重试' : ''), true);
    else if (active?.gap) status('部分练习记录超出大小限制，老师可见缺失标记',true);
    else status(group ? '本班老师可查看提交与求助记录' : '个人练习 · 仅本机保存');
  }
  function connect(user, classId) {
    owner = user; group = classId; active = null;
    if (!owner) return;
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix(owner)) || queued.has(key)) continue;
        const job = JSON.parse(localStorage.getItem(key));
        if (job?.owner === owner && job.event) queued.set(key, job);
      }
    } catch { status('无法读取本机缓存', true); }
    refresh(); flush();
  }
  function start(title, definition) {
    active = { owner, classId: group, title: title.slice(0, 150)||definition.type||'练习', definition, run: uuid(), seq: 0 };
    started = new Set();
    return active;
  }
  function record(area, kind, message, extra = {}, ctx = active) {
    if (!ctx?.owner || !ctx.classId) return true;
    if (kind === 'edit') {
      if (ctx !== active || started.has(area)) return true;
      started.add(area);
    }
    if (!ctx.seq && oversized(ctx.definition)) {
      ctx.definition={type:ctx.definition.type,omitted:true,run:ctx.run};
      ctx.gap=true;
      record(area,'gap','题目定义过大，本次练习记录不完整。',{},ctx);
    }
    if (!ctx.seq && kind !== 'begin') record(area,'begin','开始练习',{},ctx);
    last = Math.max(Date.now(), last+1);
    let event = { id: last+'-'+uuid(), at: new Date().toISOString(), run:ctx.run,
      seq:++ctx.seq, area, kind, message:String(message).slice(0,12000), ...extra };
    // Never block a class's entire queue on a snapshot the API cannot accept.
    // Keep the action itself (especially a reference view) and flag the gap.
    if (oversized(event)) {
      const {id,at,run,seq,submission,status,style}=event;
      event={id,at,run,seq,area,kind,submission,status,style,omitted:true,message:event.message+'（快照过大，仅保留操作记录）'};
      event.message=event.message.slice(0,12000);
      ctx.gap=true;
    }
    const key = prefix(ctx.owner)+event.id;
    const job = structuredClone({ owner:ctx.owner, classId:ctx.classId, definition:ctx.definition, title:ctx.title, event });
    queued.set(key,job);
    let saved = true;
    try { localStorage.setItem(key,JSON.stringify(job)); }
    catch { saved=false; job.volatile=true; status('本地空间不足，待同步前请勿关闭页面',true); }
    if (owner===ctx.owner) { if (saved) refresh(); flush(); }
    return saved;
  }
  // Serialize within an account. Late results keep the originating context;
  // expired memberships do not block unrelated classes.
  async function flush() {
    const id = owner;
    if (!id || running.has(id)) return;
    running.add(id);
    const failed = new Set();
    try {
      for (const [key, job] of queued) {
        if (owner!==id) break;
        if (job.owner!==id || failed.has(job.classId)) continue;
        const { classId, title, definition, event } = job;
        const post = (path,data) => window.DcdvAuth.request(path,{method:'POST',data});
        try {
          if (!sessions.has(event.run)) {
            const session = await post('practice/sessions',{classId,title,definition});
            if (owner!==id) break;
            sessions.set(event.run,session.id);
          }
          await post('practice/sessions/'+sessions.get(event.run)+'/events',{classId,event});
          queued.delete(key);
          try { localStorage.removeItem(key); } catch { /* durable retry is idempotent */ }
        } catch (error) {
          job.failed = true;
          failed.add(classId);
          if (owner===id && label()) label().title = error.message || '请检查网络';
        }
      }
    } finally {
      running.delete(id);
      if (owner===id) {
        refresh(); clearTimeout(timer);
        if (failed.size) timer=setTimeout(flush,30000);
      }
    }
  }
  window.addEventListener('online',flush);
  return {connect, start, record, flush, status, context:()=>active};
})();
