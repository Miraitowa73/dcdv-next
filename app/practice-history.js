'use strict';
const PracticeHistory=(()=>{
  const areaNames={table:'表格',code:'代码',wave:'波形'};
  const names={begin:'开始',edit:'作答',submit:'提交',result:'检查结果',row:'单行解析',answers:'完整答案',hint:'提示',reference:'参考代码',compare:'波形对比',simulate:'仿真',review:'代码审查',gap:'记录缺失'};
  function summary(events,area,partial=false) {
    const part=events.filter(e=>e.area===area);
    const submits=part.filter(e=>e.kind==='submit');
    const hints=part.filter(e=>e.kind==='hint');
    const edits=submits.filter((e,i)=>i>0&&JSON.stringify(e.cells??e.code)!==JSON.stringify(submits[i-1].cells??submits[i-1].code)).length;
    const pass=part.findIndex(e=>e.kind==='result'&&e.status==='pass');
    const view=part.findIndex(e=>['reference','answers','row'].includes(e.kind));
    const failed=part.filter(e=>e.kind==='result'&&e.status==='fail');
    const prior=part.slice(0,view),attempt=prior.some(e=>e.kind==='edit'||(e.kind==='submit'&&e.code?.trim?.()));
    const resolved=new Set(part.filter(e=>e.kind==='result').map(e=>e.submission));
    const pending=submits.some(e=>!resolved.has(e.submission));
    const missing=part.some((e,i)=>e.omitted||e.kind==='gap'||(e.kind==='result'&&
      !part.slice(0,i).some(x=>x.kind==='submit'&&x.submission===e.submission)));
    let label=part.some(e=>e.kind!=='begin')?'练习中':'未作答';
    if(partial||missing||(pass>=0&&pending)) label='记录不完整';
    else if(pass>=0&&(view<0||pass<view)) {
      label=part.slice(0,pass).some(e=>e.status==='fail')?'自主纠错通过':'独立通过';
      if(view>=0) label+=' · 通过后查看';
    } else if(view>=0) {
      if(pass>=0&&prior.some(e=>e.kind==='submit'&&e.submission===part[pass].submission)) label='提交后、结果返回前查看 · 已通过';
      else label=(attempt?'尝试后查看':'直接查看')+(pass>=0?' · 参考后通过':' · 尚未通过');
    } else if(pending) label='等待检查结果';
    return {label,submits:submits.length,edits,failed:failed.length,hints:hints.reduce((n,h)=>n+(Array.isArray(h.hints)?h.hints.length:0),0),passedAt:pass<0?'':part[pass].at,viewedAt:view<0?'':part[view].at};
  }

  const date=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
  function create({api,modal,esc}) {
    let route, student, id, records, definition, next, listCursor, pages;
    async function list(classId,userId,cursor='') {
      route='classes/'+classId+'/students/'+userId+'/practice';
      if(!cursor) pages=[];
      listCursor=cursor;
      const data=await api(route+(cursor?'?cursor='+encodeURIComponent(cursor):''));
      student=data.name;
      next=data.cursor;
      const items=data.sessions.map(item=>`<tr><td>${esc(item.type)}</td><td>${esc(item.title)}</td><td>${esc(date(item.started))}</td><td><button class="link" data-action="practice-open" data-id="${esc(item.id)}">回看过程</button></td></tr>`);
      modal(student+' · 本班练习记录',
        '<p class="help">按题目版本归档，同题重练保留原有历史。记录仅用于教学跟踪。</p>'+
        '<div class="table-wrap"><table><thead><tr><th>题源</th><th>题目</th><th>首次同步</th><th>操作</th></tr></thead><tbody>'+
        (items.join('')||'<tr><td colspan="4">暂无本班练习。</td></tr>')+'</tbody></table></div>',
        (pages.length?'<button data-action="practice-prev">上一页</button>':'')+(next?'<button data-action="practice-next">下一页</button>':''));
    }
    function renderEvent(e,index,events) {
      const result=e.kind==='submit'?events.find(x=>x.kind==='result'&&x.submission===e.submission):null;
      let more='';
      if(e.code) more+='<details><summary>'+(e.kind==='reference'?'所看参考代码':'提交的代码')+'</summary><pre data-verilog>'+esc(e.code)+'</pre></details>';
      if(e.kind==='result') more+='<small>'+esc(({fail:'未通过',pass:'通过本题测试',compiled:'仅编译通过',pending:'暂未判定',error:'检查未完成，不计错误'})[e.status])+'</small>';
      if(Array.isArray(e.cells)&&Array.isArray(e.headers)) {
        const body=e.cells.map((row,i)=>Array.isArray(row)?'<tr>'+row.map((v,j)=>{
          const state=result?.results?.[i+':'+(j-result.offset)];
          return '<td>'+esc(v)+esc(({wrong:' ×',invalid:' 格式有误',ok:' ✓',blank:' 未填'})[state]||'')+'</td>';
        }).join('')+'</tr>':'').join('');
        more+='<details><summary>本次表格</summary><div class="table-wrap"><table><thead><tr>'+e.headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div></details>';
      }
      if(Array.isArray(e.hints)) more+='<details><summary>'+e.hints.length+' 条提示</summary>'+e.hints.map(h=>'<p>第 '+esc(h?.row)+' 行 · '+esc(h?.field)+' · 第 '+esc(h?.level)+' 级　'+esc(h?.hint)+'</p>').join('')+'</details>';
      if(e.inputs) more+='<details><summary>输入与采样 · '+esc(e.stepNs)+' ns</summary><pre>'+esc(JSON.stringify({输入:e.inputs,输出:e.outputs,差异:e.spans},null,2))+'</pre></details>';
      if(e.submission) more+='<small>提交 '+esc(String(e.submission).slice(0,8))+(e.topModule?' · 顶层 '+esc(e.topModule):'')+'</small>';
      return `<article><time title="云端接收 ${esc(date(e.received))}">${esc(date(e.at))}</time><div><b>${esc(areaNames[e.area])} · ${esc(names[e.kind])}</b><p>${esc(e.message)}</p>${more}</div></article>`;
    }
    async function detail(sessionId,more) {
      if(!more) {id=sessionId;records=[];next=null;}
      const data=await api(route+'/'+id+(next?'?cursor='+encodeURIComponent(next):''));
      if(!more) definition=data.definition;
      records.push(...data.events.map(row=>({...row.event,received:row.received})));
      next=data.cursor;
      const prior=new Map();
      const gaps=records.some(e=>{
        const gap=(prior.get(e.run)||0)+1!==e.seq||e.kind==='gap'||e.omitted;
        prior.set(e.run,e.seq);return gap;
      });
      const partial=!!next||gaps;
      const stats=['table','code'].map(area=>{
        const s=summary(records,area,partial);
        return `<section><b>${areaNames[area]} · ${s.label}</b><p>提交 ${s.submits}　修改 ${s.edits}　错误 ${s.failed}　提示 ${s.hints}</p><small>首次通过　${s.passedAt?date(s.passedAt):'—'}<br>首次查看答案　${s.viewedAt?date(s.viewedAt):'—'}</small></section>`;
      }).join('');
      const count=records.filter(e=>e.kind==='compare').length;
      modal(student+' · '+definition.type,
        '<div class="practice-history">'+(partial?'<p class="error-text">'+(next?'已加载部分记录，请继续加载后查看完整判定。':'记录存在缺口，暂不认定为独立通过。')+'</p>':'')+
        '<div class="practice-stats">'+stats+'</div><p>查看参考波形 '+count+' 次 · 单行解析 '+records.filter(e=>e.kind==='row').length+' 次 · 整表答案 '+records.filter(e=>e.kind==='answers').length+' 次 · AI 审查 '+records.filter(e=>e.kind==='review').length+' 次</p>'+
        '<p class="help">独立通过仅表示首次通过前未查看本项站内参考答案。修改按相邻提交内容变化统计，编译成功不算功能通过。</p>'+
        '<details><summary>查看题目定义</summary><pre>'+esc(JSON.stringify(definition,null,2))+'</pre></details>'+
        records.map(renderEvent).join('')+'</div>',
        '<button data-action="practice-back">返回题目</button>'+(next?'<button data-action="practice-more" class="primary">加载更多记录</button>':''));
    }
    return async(action,button,classId)=>{
      try {
        if(action==='practice') await list(classId,button.dataset.id);
        else if(action==='practice-open') await detail(button.dataset.id,false);
        else if(action==='practice-more') await detail(id,true);
        else {
          const studentId=route.split('/')[3];
          if(action==='practice-next') { pages.push(listCursor);await list(classId,studentId,next); }
          else await list(classId,studentId,action==='practice-prev'?pages.pop():listCursor);
        }
      } catch(e) {
        if([401,403,404].includes(e.status)) { document.getElementById('dialog').close(); document.getElementById('dialog-content').replaceChildren(); }
        throw e;
      }
    };
  }
  return {create,summary};
})();
if(typeof module!=='undefined') module.exports=PracticeHistory;
