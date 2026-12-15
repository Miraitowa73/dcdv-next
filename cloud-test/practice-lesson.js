'use strict';
// Bridge between the live canvases and a versioned, position-independent task.
const PracticeLesson = (() => {
  const $ = id=>document.getElementById(id);
  function source() {
    const type=activeDefineModeName;
    if(type==='逻辑表达式') return {type,expression:normalizeLogicExpressionText($('logic-input').value).trim()};
    if(type==='电路原理图') return {type,
      components:schState.components.map(({id,type,label,params})=>({id,type,label,params})),
      wires:schState.wires.map(w=>[w.from,w.to].map(({compId,pinId})=>({compId,pinId})))};
    if(type==='状态转换图') {
      const preset=fsmData.presetKey||'',moore=!!preset||$('fsm-type').value==='moore';
      return {type,preset,moore,registered:!preset&&$('fsm-register').checked,
        states:fsmData.states.map(({id,label,output})=>({id,label:label.trim(),output:moore?output:undefined})),
        transitions:fsmData.transitions.map(({id,from,to,label})=>({id,from,to,label:(moore&&!preset?label.split('/')[0]:label).trim()}))};
    }
    return {type,description:$('text-desc-input').value};
  }
  const seqType=c=>['DFF','REG2','COUNTER2','DIV'].includes(c.type);
  const periodOf=c=>Math.max(2,parseInt(c.params?.simDivide??c.params?.divide,10)||2);
  const rules={IN:'输入端的值沿导线传递',AND:'所有输入均为 1 时与门输出 1',OR:'至少一个输入为 1 时或门输出 1',
    NOT:'非门将 0 和 1 互换',XOR:'两个输入不同时异或门输出 1',XNOR:'两个输入相同时同或门输出 1',
    MUX:'按选择位读取对应数据输入',DEC:'将输入作为二进制编号，只有对应输出有效',COMP:'先按位权还原两个数，再比较数值'};
  // Emit actual registers instead of undefined DFF / counter primitives.
  function registerHdl(c,pins,nets) {
    const pin=k=>pins[c.id+'_'+k], out=k=>nets[c.id+'_'+k], q='__reg'+c.id;
    const width=c.type==='COUNTER2'?getCounterBitWidth(c):c.type==='REG2'?2:1;
    const rst=pin('RST'), en=pin('EN')||"1'b1";
    const lines=['    reg ['+(width-1)+':0] '+q+';'];
    if(c.type==='DFF') lines.push('    assign '+out('Q')+' = '+q+';', '    assign '+out('QN')+' = ~'+q+';');
    else if(c.type==='DIV') lines.push('    integer '+q+'_count;', '    assign '+out('Q')+' = '+q+';');
    else for(let i=0;i<width;i++) lines.push('    assign '+out('Q'+i)+' = '+q+'['+i+'];');
    lines.push('    always @(posedge '+pin('CLK')+(rst?' or posedge '+rst:'')+') begin');
    if(c.type==='DIV') {
      const period=periodOf(c);
      if(rst) lines.push('        if ('+rst+') begin '+q+' <= 0; '+q+'_count <= 0; end else');
      lines.push('        if ('+q+'_count == '+(period-1)+') begin '+q+' <= 1; '+q+'_count <= 0; end',
        '        else begin '+q+' <= 0; '+q+'_count <= '+q+'_count + 1; end');
    } else if(c.type==='COUNTER2') {
      if(rst) lines.push('        if ('+rst+') '+q+' <= 0; else');
      lines.push('        if ('+en+') '+q+' <= '+q+" + 1'b1;");
    } else lines.push('        '+q+' <= '+(width===1?pin('D'):'{'+pin('D1')+', '+pin('D0')+'}')+';');
    if(!rst && ['COUNTER2','DIV'].includes(c.type))
      lines.splice(lines.findIndex(s=>s.includes('always @')),0,'    // 无外部复位，教学仿真从零开始','    initial begin '+q+' = 0; '+(c.type==='DIV'?q+'_count = 0; ':'')+'end');
    return lines.concat('    end').join('\n');
  }
  function schematic() {
    const parts=schState.components;
    const byId=new Map(parts.map(c=>[c.id,c]));
    const inputs=parts.filter(c=>c.type==='IN').map(c=>c.label).sort();
    const outs=parts.filter(c=>c.type==='OUT').sort((a,b)=>a.label.localeCompare(b.label));
    const outputs=outs.map(c=>({name:c.label,width:1}));
    const {pinConnections:links}=buildSchNetMap();
    if(!parts.length) throw Error('添加输入、逻辑门和输出，连线后即可练习。');
    if(Object.keys(links).length!==schState.wires.length) throw Error('同一输入端存在多条连线或无效连线，请先修正。');
    const sourceAt=key=>byId.get(Number(links[key]?.split('_')[0]));
    const done=new Set(), stack=new Set(), clocks=new Set(), resets=new Set();
    function visit(c) {
      if(done.has(c)) return;
      if(stack.has(c)) throw Error('检测到组合反馈环，请检查连线。');
      stack.add(c);
      for(const pin of getGateSpec(c).pins.filter(p=>p.dir==='in')) {
        const up=sourceAt(c.id+'_'+pin.id);
        if(!up) {
          if(['EN','RST'].includes(pin.id)) continue;
          throw Error((c.label||c.type)+' 的 '+pin.id+' 尚未连接。');
        }
        if(up.type==='IN'&&pin.id==='CLK') clocks.add(up.label);
        if(up.type==='IN'&&pin.id==='RST') resets.add(up.label);
        if(!seqType(up)) visit(up);
      }
      stack.delete(c);done.add(c);
    }
    parts.forEach(visit);
    const regs=parts.filter(seqType), seq=!!regs.length;
    const state=regs.flatMap(c=>getGateSpec(c).pins.filter(p=>p.dir==='out'&&p.id!=='QN')
      .map(p=>({c,key:c.id+'_'+p.id,label:c.type+c.id+'.'+p.id})));
    if(!state.length&&!outs.length) throw Error('请先连接输出端口。');
    const divs=regs.filter(c=>c.type==='DIV');
    for(const c of divs) for(let i=0;i<Math.ceil(Math.log2(periodOf(c)));i++)
      state.push({c,key:c.id+'_COUNT',bit:i,label:'DIV'+c.id+'.计数'+i});
    const given=inputs.concat(state.map(s=>s.label)),fields=state.map(s=>s.label+'⁺').concat(outs.map(c=>c.label));
    const note=given.length>8?'输入与状态位合计超过 8 位，请使用仿真。':
      seq?'⁺ 表示次态。每行假设前一时钟为 0，CLK=1 表示上升沿，输出按现态读取。'+
      divs.map(c=>'DIV'+c.id+' 的教学分频系数为 '+periodOf(c)+'。').join(''):'从输入沿导线逐级计算各个输出。';
    const rows=[];
    if (given.length<=8) for(const env of PracticeCore.vectors(given)) {
      const memory={};
      for(const s of state) memory[s.key]=(memory[s.key]||0)+(env[s.label]<<(s.bit||0));
      if(divs.some(c=>memory[c.id+'_COUNT']>=periodOf(c))) continue;
      const {outVals,nextStates,nets}=solveSchematic(env,memory);
      for(const c of divs) if(!nets[c.id+'_CLK']&&!nets[c.id+'_RST']) nextStates[c.id+'_Q']=memory[c.id+'_Q'];
      const hints=state.map(s=>{
        const id=s.c.id, clk=nets[id+'_CLK'];
        const detail=s.c.type==='DIV'?'当前计数 '+memory[id+'_COUNT']+'，每 '+periodOf(s.c)+' 个上升沿产生一个脉冲，复位 '+(nets[id+'_RST']??0):
          s.c.type==='COUNTER2'?'复位 '+(nets[id+'_RST']??0)+'，使能 '+(nets[id+'_EN']??1):
          '数据端为 '+nets[id+'_'+(s.c.type==='DFF'?'D':'D'+s.key.slice(-1))];
        return ['先判断复位和时钟沿，再判断更新还是保持。','CLK='+clk+'，'+detail+'。',s.label+' 当前为 '+env[s.label]+'，CLK='+clk+'，'+detail+'。'];
      });
      outs.forEach(c=>{
        const key=links[c.id+'_A'], source=sourceAt(c.id+'_A');
        const label=(source.label||source.type)+' · '+key.split('_')[1];
        const values=getGateSpec(source).pins.filter(p=>p.dir==='in').map(p=>p.id+'='+(nets[source.id+'_'+p.id]??'未接')).join('，');
        const rule=rules[source.type]||'读取有效沿前的状态，注意反相端 QN';
        hints.push(['逆向跟踪 '+c.label+'，确认直接驱动它的器件。',seqType(source)?'检查 '+label+' 的现态，避免提前使用次态。':rule+'。'+values,
          label+' 驱动 '+c.label+'。'+rule+'。'+(seqType(source)?'':values)]);
      });
      rows.push({given:given.map(k=>env[k]),answers:state.map(s=>(nextStates[s.key]>>>(s.bit||0))&1).concat(outs.map(c=>outVals[c.label])).map(String),hints});
    }
    const code=style=>seq?generateSchStructuralVerilog():generateDynamicVerilog(style);
    function samples(){
      if(inputs.length>8) throw Error('输入超过 8 位，请拆分电路后检查。');
      if(!seq) return PracticeCore.vectors(inputs);
      const combinations=PracticeCore.vectors(inputs.filter(n=>!clocks.has(n)&&!resets.has(n)));
      const build=(x,level,reset)=>Object.fromEntries(inputs.map(n=>[n,clocks.has(n)?level:resets.has(n)?reset:x[n]]));
      const frames=[build(combinations[0],0,1),build(combinations[0],1,1)];
      for(const x of combinations) frames.push(build(x,0,0),build(x,1,0),build(x,0,0));
      const cycle=Math.min(260,2**Math.min(8,state.length)+2);
      for(let i=0;i<cycle;i++) frames.push(build(combinations.at(-1),0,0),build(combinations.at(-1),1,0));
      frames.push(build(combinations[0],0,1));
      return frames;
    }
    // Use the frozen truth table for comparisons. The user may have switched
    // diagrams or classes while the compiler was working.
    const lookup=new Map(rows.map(r=>[r.given.join(''),Object.fromEntries(outputs.map((o,i)=>[o.name,r.answers[i]]))]));
    return {inputs,outputs,given,fields,rows,seq,code,note,samples,style:seq?'结构连线与寄存器':null,
      predict:seq||!rows.length?null:frames=>frames.map(env=>lookup.get(inputs.map(n=>env[n]).join('')))};
  }
  function traffic() {
    return {seq:true,inputs:['clk','rst'],states:trafficLightPresetStates.map(s=>s.label),style:'行为级',outputs:trafficLightOutputNames.map(name=>({name,width:1})),
      given:['现态','条件'],fields:['次态','现态灯色'],note:'灯色按主路 RYG、支路 RYG 顺序填写六位。clk 上升沿，rst 高有效。',
      rows:trafficLightPresetStates.map((s,i)=>({given:[s.label,s.duration+'秒后'],
        answers:[trafficLightPresetStates[(i+1)%4].label,trafficLightOutputNames.map(k=>s.outputs[k]).join('')],
        hints:[['按箭头方向判断。','检查计时结束后的目标。','读取箭头终点。'],['先判断当前通行方向。','红、黄、绿依次占一位。','主路 RYG 在前，支路 RYG 在后。']]})),
      samples:()=>Array.from({length:70},(_,i)=>({clk:i%2,rst:i<2?1:0})),code:generateTrafficLightPresetVerilog};
  }
  function build(def) {
    let model;
    if(def.type==='逻辑表达式') {
      if(!def.expression||/=\s*$/.test(def.expression)) throw Error('请先完成表达式。');
      const parsed=parseLogicExpressionInput(def.expression);
      model=PracticeCore.logic(parsed.expression,parsed.outputName);
    } else if(def.type==='电路原理图') model=schematic();
    else if(def.type==='状态转换图') model=def.preset==='traffic-light-fsm'?traffic():PracticeCore.fsm(def);
    else throw Error('文字描述支持自行编写、编译和仿真。没有确定的逻辑定义，暂不能自动判定功能。');
    const names=model.inputs.concat(model.outputs.map(o=>o.name));
    if(new Set(names).size!==names.length||names.some(n=>!isValidSignalName(n)||verilogReservedWords.has(n)||n.startsWith('__dcdv_')||Object.hasOwn(Object.prototype,n))) throw Error('请使用合法、互不重名的 Verilog 端口名。');
    return model;
  }
  return {source,build,registerHdl,seqType};
})();
