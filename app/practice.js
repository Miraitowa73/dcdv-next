'use strict';
const PracticeWorkspace = (() => {
  const $=id=>document.getElementById(id);
  const esc=value=>escapeHtml(value);
  const log=PracticeLog;
  const storageKey='dcdv.practice.v1:';
  const work=['tab-define','tab-verilog','tab-wave'];
  let user, scope='', classes=[], key='', draft, lesson, definition, defaultFsm, paused=true;
  let waveVersion=0, comparison=null, liveWave=false, rerun, mainDiagram, sourceTimer, starter='';
  let pendingDraft=false;
  const stored=(key,fallback)=>{
    try { return JSON.parse(localStorage.getItem(key))??fallback; } catch { return fallback; }
  };
  const put=(key,value)=>{
    try { localStorage.setItem(key,JSON.stringify(value)); }
    catch { log.status('本机缓存失败，请检查存储空间',true); }
  };
  function dialog(title,body) {
    $('copy-reference').hidden=true;
    $('copy-reference').onclick=null;
    $('practice-detail-title').textContent=title;
    $('practice-detail-body').innerHTML=body;
    globalThis.VerilogHighlight?.render($('practice-detail-body'));
    if (!$('practice-detail').open) $('practice-detail').showModal();
    $('practice-detail-body').scrollTop=0;
  }
  function sources() {
    if(!scope||paused||activeTopTabId==='tab-challenge') return;
    const {states,transitions,idSeed,transSeed,presetKey}=fsmData;
    put(scope,{logic:$('logic-input').value,diagram:cloneSchematicDraft(),fsm:{states,transitions,idSeed,transSeed,presetKey},
      moore:$('fsm-type').value,registered:$('fsm-register').checked,description:$('text-desc-input').value,mode:activeDefineModeName});
  }
  function save() {
    if(!scope||!key||!draft||paused) return;
    // Table edits, style changes and logout must not overwrite an unopened draft.
    if(!pendingDraft) draft.code=draft.edited?getVerilogEditorCode():'';
    put(key,draft);
  }
  function restore(classId) {
    save(); sources();
    paused=true; key=''; draft=null; lesson=null; definition=null;
    $('practice-detail').close();
    scope=storageKey+'draft:'+user.id+':'+(classId||'personal');
    log.connect(user.id,classId);
    const saved=stored(scope,{});
    $('logic-input').value=saved.logic??'(~A & B) | C';
    $('text-desc-input').value=saved.description||'';
    $('fsm-type').value=saved.moore||'mealy';
    $('fsm-register').checked=!!saved.registered;
    restoreSchematicDraft(saved.diagram);
    Object.assign(fsmData,structuredClone(saved.fsm||defaultFsm),{selectedState:null,selectedTrans:null,pendingStart:null,dragObj:null});
    $('verilog-editor').value='';
    globalThis.VerilogHighlight?.refresh($('verilog-editor'));
    aiGeneratedHdlState={sourceSignature:'',codes:{}};
    acceptedCurrentHdlCode=null; mainDiagram=null;
    invalidateCompiledDesign('请先编写你的代码。'); setCompileConsoleEntries([]);
    renderLogicFormula(); renderSch(); renderFsm(); updateFsmEditPanel();
    const mode=saved.mode||'逻辑表达式';
    activateDefineMode(mode,({'电路原理图':'view-diagram','状态转换图':'view-fsm','文字描述':'view-text'})[mode]||'view-logic');
    work.forEach(id=>{$(id).inert=false;});
    paused=false;
    refresh(); switchTab('tab-define');
  }
  function syncClass() {
    const select=$('practice-class');
    if (classes.length && !select.value) return;
    restore(select.value);
    put(storageKey+'lastClass:'+user.id,select.value);
  }
  function showPicker(show) {
    $('class-picker').hidden=!show;
    $('practice-bar').classList.toggle('choosing-class',show);
  }
  function chooseClass(failed=false) {
    const choices=$('class-choices');
    choices.replaceChildren();
    $('class-picker-title').textContent=failed?'暂时无法读取班级':'选择本次练习的班级';
    $('class-picker-description').textContent=failed?'请检查网络连接，然后重试。已保存的练习不会被改动。':
      '你加入了 '+classes.length+' 个班级。选一个班级即可开始，提交和求助记录只会发给该班老师。';
    $('class-picker-note').hidden=failed;
    if(failed) {
      const retry=document.createElement('button');
      retry.className='practice-action practice-primary';
      retry.textContent='重新读取班级';
      retry.onclick=()=>{retry.disabled=true;retry.textContent='正在读取…';login(user);};
      choices.append(retry);
    } else {
      for(const group of classes) {
        const button=document.createElement('button');
        button.type='button';
        button.className='class-choice';
        button.innerHTML=`<span><strong>${esc(group.name)}</strong><small><i data-lucide="user-round" aria-hidden="true"></i>${esc(group.teacher||'未设置任课老师')}</small></span><span>进入练习 <b aria-hidden="true">→</b></span>`;
        button.onclick=()=>{
          $('practice-class').value=group.id;
          syncClass();
          if(activeDefineModeName==='逻辑表达式') $('logic-input').focus({preventScroll:true});
        };
        choices.append(button);
      }
    }
    showPicker(work.includes(activeTopTabId));
    lucide.createIcons();
  }
  async function login(account) {
    user=account;
    if(!defaultFsm) defaultFsm=structuredClone(fsmData);
    const select=$('practice-class');
    const listing=[];
    log.status('读取班级…');
    try {
      let cursor;
      if(account.role==='student') do {
        const data=await window.DcdvAuth.request('my-classes'+(cursor?'?cursor='+encodeURIComponent(cursor):''));
        listing.push(...data.classes.filter(c=>!c.archived));
        cursor=data.cursor;
      } while(cursor);
    } catch (error) {
      if(user!==account) return;
      log.status('班级读取失败，点击重试',true);
      select.innerHTML='<option>尚未连接</option>';
      chooseClass(true);
      return;
    }
    if(user!==account) return;
    classes=listing;
    select.innerHTML=classes.length?
      classes.map(c=>`<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.teacher)}</option>`).join(''):'<option value="">个人练习</option>';
    select.disabled=classes.length<2;
    // Only reuse a choice still present in the server's active membership list.
    const previous=stored(storageKey+'lastClass:'+account.id,'');
    if(classes.length>1&&!classes.some(group=>group.id===previous)) {
      select.value='';
      chooseClass();
      return;
    }
    if(classes.length>1) select.value=previous;
    syncClass();
  }
  function logout() {
    sources();save();paused=true;scope='';user=null;classes=[];draft=lesson=definition=null;key='';
    mainDiagram=null; aiGeneratedHdlState={sourceSignature:'',codes:{}};
    log.connect('','');log.start('',{});invalidateCompiledDesign('请先编写你的代码。');$('practice-detail').close();
    waveData.signals=[];acceptedCurrentHdlCode=null;
    $('table-panel-content').replaceChildren();$('compile-console').replaceChildren();
    $('verilog-editor').value=''; $('logic-input').value='';$('text-desc-input').value='';
    globalThis.VerilogHighlight?.refresh($('verilog-editor'));
    $('practice-class').replaceChildren();
    $('class-choices').replaceChildren();
    restoreSchematicDraft();Object.assign(fsmData,structuredClone(defaultFsm));
    renderSch(); renderFsm();renderLogicFormula();
    switchTab('tab-define');
  }
  function init() {
    $('pwm-piano-fsm').onclick=loadPiano;
    $('practice-class').onchange=syncClass;
    $('practice-sync').onclick=()=>{ if(!scope && user) login(user); else log.flush(); };
    $('practice-info').onclick=()=>dialog('练习记录与可见范围',
      '<p>当前班级的负责老师可以查看每次提交的表格答案和代码、检查结果、提示、参考答案和波形对比记录及时间。输入中的草稿保存在本机。现有闯关统计仍为各班共用。</p><p>未入班时仅在本机练习。断网时请留意待同步提示，恢复连接后自动重试。</p>');
    $('check-table').onclick=checkTable;
    $('show-table').onclick=()=>answers();
    $('reset-table').onclick=()=>{
      if(!window.confirm('清空本次填写并重新练习？老师仍可查看之前的记录。')) return;
      log.start(log.context().title,definition);
      log.record('table','begin','重新练习表格');
      draft.values={}; draft.levels={}; draft.feedback=null;save();renderTable();
    };
    $('show-code').onclick=()=>{
      if(!lesson||paused) return;
      if(definition.type==='文字描述'&&!getCachedAiHdlCode(getSelectedHdlModeName())) {
        return generateVerilogFromAI();
      }
      reference();
    };
    $('starter-next').onclick=()=>focusBlank();
    $('starter-reset').onclick=()=>replaceCode(false);
    $('starter-undo').onclick=()=>replaceCode(true);
    $('verilog-editor').addEventListener('click',e=>{
      const ed=e.currentTarget;
      if(ed.selectionStart!==ed.selectionEnd) return;
      const start=ed.value.lastIndexOf(PracticeCore.blank,ed.selectionStart);
      if(start>=0&&ed.selectionStart<start+PracticeCore.blank.length)
        ed.setSelectionRange(start,start+PracticeCore.blank.length);
    });
    $('compare-wave').onclick=toggleComparison;
    $('top-module-select').addEventListener('change',invalidate);
    $('table-panel-content').addEventListener('input',e=>{
      const id=e.target.dataset.cell;
      if(!id||!draft) return;
      draft.values[id]=e.target.value;
      log.record('table','edit','首次填写表格');
      e.target.className='practice-cell';
      e.target.removeAttribute('aria-invalid');
      const near=e.target.parentNode.querySelector('small');
      if(near) near.textContent='';
      if(draft.feedback) {
        delete draft.feedback.results[id]; delete draft.feedback.errors[id]; draft.feedback.changed=true;
        $('practice-score').textContent='已修改 · 待检查';
      }
      save();
    });
    $('table-panel-content').addEventListener('click',e=>{
      if(e.target.dataset.answer!==undefined) answers(Number(e.target.dataset.answer));
    });
    for(const el of [$('fsm-type'),$('fsm-register')]) el.onchange=()=>{
      updateFsmEditPanel();renderFsm();
    };
    $('moore-value').oninput=e=>{
      const state=fsmData.states.find(s=>s.id===fsmData.selectedState);
      if(state){state.output=e.target.value.trim();renderFsm();}
    };
    window.addEventListener('pagehide',()=>{sources();save();});
  }
  function loadPiano() {
    const original=defaultFsm && ['states','transitions'].every(k=>JSON.stringify(fsmData[k])===JSON.stringify(defaultFsm[k]));
    if(fsmData.states.length && !original && !PwmPiano.matches(PracticeLesson.source()) &&
       !window.confirm('载入 PWM 电子琴会替换当前状态图。继续吗？')) return;
    const surface=$('fsm-surface');
    $('fsm-type').value='moore';
    $('fsm-register').checked=false;
    Object.assign(fsmData,PwmPiano.diagram(surface.clientWidth,surface.clientHeight));
    $('fsm-preview').replaceChildren();
    renderFsm();
    updateFsmEditPanel();
  }
  function mooreControls() {
    const state=fsmData.states.find(s=>s.id===fsmData.selectedState);
    const preset=!!fsmData.presetKey;
    $('fsm-type').disabled=$('fsm-register').disabled=preset;
    $('moore-control').hidden=preset||$('fsm-type').value!=='moore';
    $('moore-value').disabled=!state;
    $('moore-value').value=state?.output||'';
  }
  function navigate(next,prev) {
    showPicker(!!user&&paused&&work.includes(next));
    if(next!==prev) $('toast-container')?.replaceChildren();
    if (next==='tab-challenge' && prev!==next) {
      if(!paused) mainDiagram=cloneSchematicDraft();
    } else if(prev==='tab-challenge'&&next!==prev) {
      // Both editors use schState. Detach the challenge's draft key before
      // restoring the student's independent exercise canvas.
      if(user && activeChallengeSchematicKey) saveActiveChallengeSchematicDraft();
      activeChallengeSchematicKey=null;
      if(mainDiagram) {
        restoreSchematicDraft(mainDiagram); mainDiagram=null;
        queueMicrotask(()=>{renderSch();refresh();});
      }
    }
    $('practice-bar').hidden=!work.includes(next);
    $('header-title').textContent=({'tab-challenge':'闯关教学','tab-mixed':'数模混合仿真'})[next]||'数字电路设计';
    document.querySelectorAll('[data-work]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.work===next)));
    if(next!=='tab-wave') hideComparison();
  }
  function refresh() {
    if(paused||activeTopTabId==='tab-challenge') return;
    const def=PracticeLesson.source();
    const version=JSON.stringify(def);
    clearTimeout(sourceTimer); sourceTimer=setTimeout(sources,180);
    if(def.type==='状态转换图') mooreControls();
    if(definition && JSON.stringify(definition)===version) return;
    save(); definition=structuredClone(def);
    invalidateCompiledDesign('请编写代码后进行检查。');setCompileConsoleEntries([]);
    $('practice-detail').close();waveData.signals=[];waveData.steps=16;
    const example=GateExamples.identify(def);
    const piano=def.type==='状态转换图' && PwmPiano.matches(def);
    if(def.type==='电路原理图'||def.type==='状态转换图') updateDefineModeGuide();
    const title=piano?PwmPiano.title:def.expression||def.description||example?.title||def.type+' · '+(def.states?def.states.length+' 个状态':def.components?.length+' 个器件');
    log.start(title,definition);
    // A compact key plus full equality check protects against hash collisions.
    const hash=Array.from(version).reduce((v,c)=>Math.imul(v^c.codePointAt(0),16777619),2166136261)>>>0;
    key=scope+':'+hash;
    const prior=stored(key,null);
    draft=prior?.version===version?prior:{version,values:{},levels:{},code:''};
    acceptedCurrentHdlCode=null;
    try {lesson=PracticeLesson.build(def);}
    catch(error){lesson={inputs:[],outputs:[],rows:[],note:error.message};}
    if(piano && lesson.samples) {
      lesson.note='Moore 输出取自现态。rst 高电平异步复位到 00。每个 clk 上升沿，en=1 时前进一步，en=0 时保持。';
      lesson.waveInputs=PwmPiano.stimulus;
      waveData.stepNs=10;
      $('wave-step-ns').value='10';
    }
    const button=findHdlModeButton(draft.style||'数据流');
    if(button) setSegmentedActive('#hdl-mode-group',button,'hdl-btn');
    starter=makeStarter();
    // Always start a new visit with blanks. Switching tabs within the same
    // exercise does not re-enter this branch, so in-progress work stays put.
    pendingDraft=typeof draft.code==='string'&&!!draft.code.trim()&&draft.code!==starter;
    draft.edited=false;
    $('verilog-editor').value=starter;
    globalThis.VerilogHighlight?.refresh($('verilog-editor'));
    starterControls();
    setCompiledSummary('先补全模板中的 TODO，再检查代码。','text-cyan-300');
    const ports=lesson.outputs.map(p=>p.name+(p.width>1?' ['+(p.width-1)+':0]':''));
    $('practice-ports').textContent=ports.length?
      (def.expression?'题目　'+def.expression+'　　':'')+'输入  '+(lesson.inputs.join('、')||'无')+'     /     输出  '+ports.join('、')+(lesson.seq?'　'+lesson.note:''):'题目提示　'+lesson.note;
    $('show-code').textContent=def.type==='文字描述'?'查看 AI 参考代码':'查看参考代码';
    $('show-code').disabled=!lesson.code&&def.type!=='文字描述';
    $('hdl-mode-group').classList.toggle('hidden',!!lesson.style);
    renderTable();
  }
  function makeStarter() {
    return PracticeCore.starter(lesson,definition,lesson.style||getSelectedHdlModeName());
  }
  function starterControls() {
    const count=getVerilogEditorCode().split(PracticeCore.blank).length-1;
    $('starter-next').hidden=!count;
    $('starter-next').textContent='定位待填 · '+count;
    $('starter-reset').disabled=!draft.edited;
    $('starter-undo').hidden=!pendingDraft&&!draft.backup;
    $('starter-undo').textContent=pendingDraft?'继续上次草稿':'找回草稿';
    $('starter-label').textContent=draft.edited?'我的代码':'代码模板';
  }
  function focusBlank(first=false) {
    const editor=$('verilog-editor'),marker=PracticeCore.blank;
    const next=editor.value.indexOf(marker,first?0:editor.selectionEnd);
    const start=next<0?editor.value.indexOf(marker):next;
    editor.focus();
    if(start>=0) {
      editor.setSelectionRange(start,start+marker.length);
      const line=editor.value.slice(0,start).split('\n').length-1;
      editor.scrollTop=Math.max(0,line*parseFloat(getComputedStyle(editor).lineHeight)-editor.clientHeight/2);
    }
  }
  function loadStarterOrDraft(value) {
    acceptedCurrentHdlCode=null;
    draft.edited=value!==starter;
    $('verilog-editor').value=value;
    globalThis.VerilogHighlight?.refresh($('verilog-editor'));
    invalidateCompiledDesign(draft.edited?'已找回草稿，请重新检查。':'点击 TODO 直接填写，完成后检查代码。');
    setCompileConsoleEntries([]);
    starterControls();save();
  }
  function replaceCode(undo) {
    if(paused||!draft) return;
    if(undo&&pendingDraft) {
      pendingDraft=false;
      loadStarterOrDraft(draft.code);
      focusBlank(true);
      return;
    }
    const before=getVerilogEditorCode();
    const apply=()=>{
      const target=undo?draft.backup:starter;
      draft.backup=draft.edited&&before.trim()?before:'';
      loadStarterOrDraft(target);
      $('practice-detail').close();
      focusBlank(true);
    };
    if(!draft.edited||!before.trim()) {apply();return;}
    dialog(undo?'找回上次草稿？':'恢复当前题目的模板？',
      '<p>这会替换编辑器中的内容。当前代码会保留一份备份，可用「找回草稿」切换回来。</p>'+
      '<button id="starter-confirm" type="button">'+(undo?'确认找回':'确认恢复模板')+'</button>');
    $('starter-confirm').onclick=apply;
  }
  function styleChanged() {
    if(paused||!draft) return;
    draft.style=getSelectedHdlModeName();
    starter=makeStarter();
    if(!draft.edited) loadStarterOrDraft(starter);
    else {
      save();
      showToast('草稿已保留。点击「恢复模板」可换用所选风格。','info');
    }
  }
  function needsCode() {
    return !draft?.edited||!getVerilogEditorCode().trim()||getVerilogEditorCode().includes(PracticeCore.blank);
  }
  function readyForCheck() {
    if(!needsCode()) return true;
    const message=getVerilogEditorCode().includes(PracticeCore.blank)?
      '请先替换模板中标有 TODO 的部分。':'请先编写 Verilog 代码或恢复模板。';
    setCompiledSummary(message,'text-amber-300');
    showToast(message,'info');
    focusBlank(true);
    return false;
  }
  function codeChanged() {
    if(!draft||paused) return;
    const code=getVerilogEditorCode();
    draft.edited=code!==starter;
    if(pendingDraft&&draft.edited) {
      draft.backup=draft.code;
      pendingDraft=false;
    }
    if(draft.edited&&code.trim()) log.record('code','edit','开始编写代码');
    starterControls();
    save();
  }
  function renderTable() {
    const node=$('table-panel-content'), f=draft.feedback;
    const packed=lesson.byteFields;
    $('table-panel-title').textContent=(lesson.seq?'状态表':'真值表')+'练习';
    $('practice-tools').hidden=!lesson.rows.length;
    $('practice-score').textContent=f?(f.changed?'已修改 · 待检查':f.summary):'';
    node.innerHTML=`<p class="practice-note">${esc(lesson.note)}</p>`;
    if(!lesson.rows.length) return;
    const th=[...lesson.given,...lesson.fields,'解析'].map((s,i)=>`<th class="${i>=lesson.given.length?'target':''}">${esc(s)}</th>`).join('');
    const rows=lesson.rows.map((row,r)=>{
      const fields=row.answers.map((expected,c)=>{
        if(expected==null) return '<td aria-label="未定义，不计分">—</td>';
        const id=r+':'+c, result=f?.results[id]||'', wide=lesson.seq&&c===0||String(expected).length>1;
        const msg=({wrong:'需修改',invalid:'格式有误',blank:'未填',ok:'正确'})[result]||'';
        const detail=f?.errors[id]||'';
        return `<td class="answer-cell"><input autocomplete="off" aria-label="第 ${r+1} 行 ${esc(lesson.fields[c])}" aria-invalid="${['wrong','invalid'].includes(result)}" data-cell="${id}" class="practice-cell ${result}" maxlength="64" style="width:${packed?'4.9rem':wide?'5.4rem':'2.85rem'}" value="${esc(draft.values[id]||'')}"><small class="${result}">${msg}${detail?' · '+esc(detail):''}</small></td>`;
      }).join('');
      return '<tr>'+row.given.map(v=>'<td>'+esc(v)+'</td>').join('')+fields+`<td><button class="practice-link" data-answer="${r}" aria-label="查看第 ${r+1} 行解析">查看</button></td></tr>`;
    });
    node.insertAdjacentHTML('beforeend','<table class="dcdv-table exercise'+(packed?' byte-exercise':'')+'"><thead><tr>'+th+'</tr></thead><tbody>'+rows.join('')+'</tbody></table>');
  }
  function checkTable() {
    const submission=crypto.randomUUID();
    const f=PracticeCore.grade(lesson,draft.values,draft.levels);
    f.summary='正确 '+f.correct+' / '+f.total+(f.blank?' · 未填 '+f.blank:'')+(f.wrong?' · 错 '+f.wrong:'');
    const cells=lesson.rows.map((row,i)=>[...row.given,...row.answers.map((v,j)=>v==null?'—':draft.values[i+':'+j]||'')]);
    log.record('table','submit','提交'+(lesson.seq?'状态表':'真值表'),{submission,headers:[...lesson.given,...lesson.fields],cells});
    log.record('table','result',f.summary,{submission,status:f.passed?'pass':f.wrong?'fail':'pending',results:f.results,offset:lesson.given.length});
    if(f.hints.length) log.record('table','hint','分步提示',{submission,hints:f.hints});
    draft.feedback=f;save();renderTable();
    const first=$('table-panel-content').querySelector('.practice-cell.wrong,.practice-cell.invalid,.practice-cell.blank');
    if(first) first.focus(); else showToast('全表正确！','success');
  }
  function answers(index) {
    const all=index===undefined;
    const saved=log.record('table',all?'answers':'row',all?'查看整表答案':'查看第 '+(index+1)+' 行解析',{row:all?null:index+1});
    const rows=all?lesson.rows:[lesson.rows[index]];
    const table='<table class="dcdv-table"><thead><tr>'+[...lesson.given,...lesson.fields].map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+
      rows.map(row=>'<tr>'+[...row.given,...row.answers].map(x=>'<td>'+esc(x??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
    const explanation=all?'':rows[0].answers.map((v,i)=>v==null?'':'<p>'+esc(lesson.fields[i])+'　'+esc(rows[0].hints[i][2])+' → '+esc(v)+'</p>').join('');
    dialog(all?'完整答案':'第 '+(index+1)+' 行解析',table+explanation+(saved?'':'<p>记录待同步，请勿关闭页面。</p>'));
  }
  function reference() {
    const style=lesson.style||getSelectedHdlModeName();
    const code=lesson.code?.(style)||getCachedAiHdlCode(style);
    if(!code) {showToast('请先在文字描述中请求 AI 示例。','info');return;}
    const saved=log.record('code','reference','查看参考代码 · '+style,{style,code});
    const notice=!saved?'查看记录待同步，请勿关闭页面。':log.context().classId?'本班老师可查看此次记录。':'个人练习。';
    dialog('参考代码 · '+style,'<p>'+notice+'关闭后可继续修改原草稿。</p><pre data-verilog>'+esc(code)+'</pre>');
    const button=$('copy-reference'), label=$('copy-reference-label');
    button.hidden=false;
    label.textContent='复制代码';
    let reset;
    button.onclick=async function copy() {
      clearTimeout(reset);
      try {
        // Copy the original source, independent of syntax highlighting and the student's draft.
        await navigator.clipboard.writeText(code);
      } catch {
        if (!$('practice-detail').open || button.onclick!==copy) return;
        const pre=$('practice-detail-body').querySelector('pre[data-verilog]');
        document.getSelection()?.selectAllChildren(pre);
        label.textContent='请手动复制';
        return;
      }
      if (!$('practice-detail').open || button.onclick!==copy) return;
      label.textContent='已复制';
      reset=setTimeout(()=>{if(button.onclick===copy) label.textContent='复制代码';},1800);
    };
  }

  const request=async(kind,body)=>{
    const result=await callLocalApi('/api/verilog/'+kind,{method:'POST',body});
    if(!result||result.serviceError||result.errors?.some(e=>e.includes('未检测到可用的 iverilog'))) throw Error('编译仿真服务暂不可用，请稍后重试。');
    return result;
  };
  const failure=r=>(r.errors||[]).join('\n')||r.compilerLog||r.runtimeLog||'请检查代码和顶层模块。';
  const signals=(model,frames)=>model.inputs.map(name=>({kind:'in',width:1,radix:'bin',name,values:frames.map(f=>f[name])}));
  async function expectedFrames(model,frames,stepNs,ref) {
    if(model.predict) return model.predict(frames);
    const result=await request('simulate',{code:ref,topModule:'custom_logic',stepNs,signals:signals(model,frames)});
    if(!result.ok) throw Error('题目参考仿真未完成，暂不能判定。');
    if(model.outputs.some(p=>!frames.every((_,i)=>result.outputs.find(o=>o.name===p.name)?.values?.[i]!=null))) throw Error('参考波形采样缺失，请重新运行。');
    return frames.map((_,i)=>Object.fromEntries(result.outputs.map(s=>[s.name,s.values[i]])));
  }
  async function checkCode(compileOnly=false) {
    if(hdlCompileInFlight||paused) return false;
    const code=getVerilogEditorCode(), topModule=$('top-module-select').value;
    if(!readyForCheck()) return false;
    const model=lesson, context=log.context(), submission=crypto.randomUUID();
    const version=waveVersion;
    const current=()=>context===log.context()&&version===waveVersion&&code===getVerilogEditorCode()&&!paused;
    const msg=compileOnly?'仅编译':'检查代码';
    if(liveWave) {hideComparison();liveWave=false;}
    log.record('code','submit',msg,{submission,code,topModule,compileOnly});
    let outcome, result;
    const buttons=[$('btn-run-compile'),$('btn-compile-current-hdl')];
    buttons.forEach(b=>b.disabled=true);
    hdlCompileInFlight=true;
    acceptedCurrentHdlCode=code;
    setCompiledSummary('正在编译学生代码…','text-cyan-300');
    setCompileConsoleEntries([{tone:'cyan',text:'正在检查 '+(topModule||'顶层模块')+'…'}]);
    try {
      const ref=!compileOnly&&model.code&&!model.predict?model.code('门级'):null;
      result=await request('compile',{code,topModule:topModule||undefined});
      if(current()) syncCompiledDesignFromResponse(result);
      if(!result.ok) outcome={status:'fail',message:'编译失败。'+failure(result)+'\n请从首个报错行开始，检查端口声明、分号及 begin/end 配对。'};
      else if(!result.selectedTop) outcome={status:'pending',message:'存在多个顶层模块，请选择后重新检查。'};
      else if(compileOnly) outcome={status:'compiled',message:'编译成功，尚未检查功能。'};
      else if(!model.code) outcome={status:'pending',message:model.note};
      else {
        outcome=PracticeCore.checkPorts(model,result.ports);
        if(!outcome) {
          if(current()) setCompiledSummary('接口匹配，正在仿真测试…','text-cyan-300');
          const frames=model.samples(),stepNs=10;
          const expected=await expectedFrames(model,frames,stepNs,ref);
          const sim=await request('simulate',{code,topModule:result.selectedTop,stepNs,signals:signals(model,frames)});
          if(!sim.ok) throw Error('仿真未完成。'+failure(sim));
          outcome=PracticeCore.compare(model,frames,expected,sim.outputs,stepNs);
        }
      }
    } catch(error) {outcome={status:'error',message:error.message||'检查暂不可用。'};}
    finally {
      hdlCompileInFlight=false;
      buttons.forEach(b=>b.disabled=false);
    }
    const {status,message,checked}=outcome;
    log.record('code','result',message,{status,submission,checked,firstDifference:outcome.spans?.[0],topModule:result?.selectedTop||topModule},context);
    if(!current()) return false;
    const ok=['compiled','pass'].includes(status);
    setCompiledSummary(ok?message:status==='fail'?'检查未通过 · 请查看控制台':'暂未判定 · 请查看控制台',ok?'text-emerald-300':'text-amber-300');
    appendCompileConsoleEntry(message,ok?'emerald':status==='fail'?'red':'amber');
    showToast(status==='pass'?'代码通过本题测试':ok?'编译成功':'请查看检查反馈',ok?'success':'info');
    return !!compiledDesign.compileOk;
  }
  function hideComparison() {
    comparison=null;
    $('wave-diff').hidden=true;
    $('compare-wave').textContent='对比参考波形';
    document.querySelectorAll('.reference-row,.diff-overlay').forEach(el=>el.remove());
  }
  function invalidate() {
    ++waveVersion; clearTimeout(rerun); hideComparison();liveWave=false;
    $('compare-wave').disabled=true;
    $('wave-signals-container').replaceChildren();
    $('wave-timeline').replaceChildren();
    const tb=$('view-wave-code').querySelector('textarea');
    tb.value='';
    globalThis.VerilogHighlight?.refresh(tb);
    setWaveRefreshStatus('等待当前代码仿真');
  }
  function fillWaveInputs(model) {
    const frames=model.waveInputs?model.waveInputs(waveData.steps):model.samples();
    for(const s of waveData.signals.filter(s=>s.kind==='in')) {
      s.values=Array.from({length:waveData.steps},(_,i)=>frames[i%frames.length][s.name]);
    }
  }
  function stimulus() {
    if(!compiledDesign.compileOk||!lesson?.samples||PracticeCore.checkPorts(lesson,compiledDesign.ports)) {
      showToast('请先编译接口与题目匹配的代码。','info');return;
    }
    try {
      fillWaveInputs(lesson);
      waveChanged();
    } catch(e) {showToast(e.message,'error');}
  }
  function waveChanged() {
    if(!compiledDesign.compileOk) return;
    draft.stimulus=structuredClone(serializeWaveSignalsForBackend().filter(s=>s.kind==='in'));save();
    invalidate();compiledDesign.outputs=[];compiledDesign.generatedTestbench='';
    waveData.signals.filter(s=>s.kind==='out').forEach(s=>s.values=Array(waveData.steps).fill('x'));
    renderWaveformUI();setWaveRefreshStatus('输入已更新，即将重新仿真。');
    rerun=setTimeout(simulate,360);
  }
  function openWave() {
    if(paused||needsCode()) {invalidate();setWaveRefreshStatus('请先在代码页完成模板。');return;}
    if(liveWave) renderWaveformUI();
    else simulate();
  }
  async function simulate() {
    if(paused||needsCode()) {showToast('请先在代码页完成模板。','info');return;}
    if(!compiledDesign.compileOk&&!await checkCode(true)) {
      setWaveRefreshStatus('请先在代码页检查编译结果。','text-xs text-amber-300');return;
    }
    const context=log.context(), model=lesson, code=getVerilogEditorCode();
    invalidate();const version=waveVersion;
    if(!draft.stimulus) {
      if(model.samples&&!PracticeCore.checkPorts(model,compiledDesign.ports)) {
        try {
          fillWaveInputs(model);
        } catch { /* manual stimulus is still available */ }
      }
    } else {
      for (const sig of waveData.signals.filter(s=>s.kind==='in')) {
        const prev=draft.stimulus.find(x=>x.name===sig.name&&x.width===sig.width);
        if(prev) {sig.values=prev.values.slice();sig.radix=prev.radix;}
      }
    }
    const inputs=structuredClone(serializeWaveSignalsForBackend().filter(s=>s.kind==='in'));
    const stepNs=waveData.stepNs,topModule=compiledDesign.selectedTop;
    draft.stimulus=inputs; save();
    setWaveRefreshStatus('正在仿真学生代码…');
    try {
      const sim=await request('simulate',{code,topModule,stepNs,signals:inputs});
      if(!sim.ok) throw Error(failure(sim));
      const outputs=sim.outputs.map(o=>({...o,values:o.values.slice(0,waveData.steps)}));
      log.record('wave','simulate','运行学生代码仿真',{stepNs,inputs,outputs,code,topModule},context);
      if(version!==waveVersion) return;
      compiledDesign.outputs=outputs;compiledDesign.generatedTestbench=sim.generatedTestbench;
      for (const s of waveData.signals.filter(s=>s.kind==='out')) {
        const out=outputs.find(x=>x.name===s.name);
        s.values=Array.from({length:waveData.steps},(_,i)=>out?.values?.[i]??null);
      }
      liveWave=true;renderWaveformUI();
      const issue=PracticeCore.checkPorts(model,compiledDesign.ports);
      $('compare-wave').disabled=!!issue;
      setWaveRefreshStatus(issue?'仅显示学生波形 · '+issue.message:'已显示学生波形，可开启对比。');
    } catch(error) {
      log.record('wave','simulate','仿真未完成。'+error.message,{status:'error',inputs,stepNs,code,topModule},context);
      if(version===waveVersion) setWaveRefreshStatus(error.message,'text-xs text-amber-300');
    }
  }
  async function toggleComparison() {
    if(!liveWave) return;
    if(comparison) {hideComparison();renderWaveformUI();return;}
    const version=waveVersion,step=waveData.stepNs,model=lesson;
    $('compare-wave').disabled=true;
    try {
      const frames=Array.from({length:waveData.steps},(_,i)=>Object.fromEntries(waveData.signals.filter(s=>s.kind==='in').map(s=>[s.name,Number(s.values[i])])));
      const expected=await expectedFrames(model,frames,step,model.predict?null:model.code('门级'));
      if(version!==waveVersion||activeTopTabId!=='tab-wave') return;
      const check=PracticeCore.compare(model,frames,expected,compiledDesign.outputs,step);
      if(check.status==='error') throw Error(check.message);
      log.record('wave','compare','主动对比波形。'+check.message,{stepNs:step,spans:check.spans,inputs:draft.stimulus,outputs:check.expectedSignals});
      comparison=check;
      $('compare-wave').textContent='隐藏参考波形';
      $('wave-diff').textContent=check.spans.length?check.spans.map(s=>s.name+' ['+s.start*step+', '+s.end*step+') ns').join('　')+'　'+check.message:'所有有效采样点一致。';
      $('wave-diff').hidden=false;
      renderWaveformUI();
    } catch(error) {if(version===waveVersion) showToast(error.message,'error');}
    finally {if(version===waveVersion) $('compare-wave').disabled=false;}
  }
  function paintComparison(container) {
    if(!comparison) return;
    const rows=[...container.children];
    for(const signal of comparison.expectedSignals) {
      const index=waveData.signals.findIndex(s=>s.kind==='out'&&s.name===signal.name);
      const row=rows[index];
      if(!row) continue;
      const ref={...signal,radix:waveData.signals[index].radix};
      const track=signal.width===1?renderScalarWaveTrack(ref,-1):renderBusWaveTrack(ref,-1);
      const overlay=comparison.spans.filter(x=>x.name===signal.name).map(x=>`<span class="diff-overlay" style="left:${100*x.start/waveData.steps}%;width:${100*(x.end-x.start)/waveData.steps}%"></span>`).join('');
      row.lastElementChild.insertAdjacentHTML('beforeend',overlay);
      row.insertAdjacentHTML('afterend',`<div class="wave-row reference-row"><div class="wave-signal-label">参考 ${esc(ref.name)}</div><div class="flex-1 h-full relative overflow-hidden">${track}${overlay}</div></div>`);
    }
  }
  return {init,login,logout,mooreControls,navigate,refresh,codeChanged,styleChanged,readyForCheck,reference,invalidate,checkCode,
    simulate,waveChanged,openWave,stimulus,paintComparison};
})();
