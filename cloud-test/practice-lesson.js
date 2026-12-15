'use strict';
// Bridge between the live canvases and a versioned, position-independent task.
const PracticeLesson = (() => {
  const $ = id=>document.getElementById(id);
  function schematicSource(board) {
    return {type:'电路原理图',
      components:board.components.map(({id,type,label,params})=>({id,type,label,params})),
      wires:board.wires.map(w=>[w.from,w.to].map(({compId,pinId})=>({compId,pinId})))};
  }
  function source() {
    const type=activeDefineModeName;
    if(type==='逻辑表达式') return {type,expression:normalizeLogicExpressionText($('logic-input').value).trim()};
    if(type==='电路原理图') return schematicSource(schState);
    if(type==='状态转换图') {
      const preset=fsmData.presetKey||'',moore=!!preset||$('fsm-type').value==='moore';
      return {type,preset,moore,registered:!preset&&$('fsm-register').checked,
        states:fsmData.states.map(({id,label,output})=>({id,label:label.trim(),output:moore?output:undefined})),
        transitions:fsmData.transitions.map(({id,from,to,label})=>({id,from,to,label:(moore&&!preset?label.split('/')[0]:label).trim()}))};
    }
    return {type,description:$('text-desc-input').value};
  }
  const latch=c=>c.type==='SR'||c.type==='DLATCH';
  const seqType=c=>latch(c)||['DFF','REG2','COUNTER2','DIV'].includes(c.type);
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
    if(latch(c)) {
      const update=c.type==='SR'
        ? 'if ('+pin('R')+') '+q+' <= 0; else if ('+pin('S')+') '+q+' <= 1;'
        : 'if ('+pin('G')+') '+q+' <= '+pin('D')+';';
      return lines.concat('    initial '+q+' = 0;', '    always @(*) begin', '        '+update, '    end',
        '    assign '+out('Q')+' = '+q+';', '    assign '+out('QN')+' = ~'+q+';').join('\n');
    }
    if(c.type==='DFF'&&c.params?.initial===0) lines.push('    initial '+q+' = 0;');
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
      const increment=q+" + 1'b1";
      const expr=getCounterModulus(c)===10?'('+q+' >= 9) ? 0 : '+increment:increment;
      lines.push('        if ('+en+') '+q+' <= '+expr+';');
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
    const counters=regs.filter(c=>c.type==='COUNTER2'&&getCounterModulus(c)===10);
    const note=[
      given.length>8?'本表为代表性练习，选取全零、全一、交替位和单位置位等组合。':'',
      !seq?'从输入沿导线逐级计算各个输出。':'⁺ 表示次态。',
      regs.some(latch)?'锁存器按当前电平更新并读出，未使能时保持。':'',
      regs.some(c=>c.type==='SR')?'SR 高电平有效，复位优先。':'',
      regs.some(c=>!latch(c))?'每行假设前一时钟为 0，CLK=1 表示上升沿，触发器按现态读出。':'',
      counters.length?'十进制计数器从 9 回到 0。':'',
      ...divs.map(c=>'DIV'+c.id+' 的教学分频系数为 '+periodOf(c)+'。')
    ].filter(Boolean).join('');
    const rows=[];
    const id=given.length>8?GateExamples.identify(schematicSource(schState))?.id:'';
    const bank=id==='register'||id==='register32', mux8=id==='mux8';
    // Bound the practice table independently from HDL verification vectors.
    function exercises() {
      if(given.length<=8) return PracticeCore.vectors(given);
      if(bank) {
        return [0,255,85,170,129,60].flatMap((data,n)=>[0,1].map(CLK=>{
          const env={CLK};
          state.forEach((s,i)=>{
            env['D'+i]=(data>>(i%8))&1;
            env[s.label]=([165,90,15,240,24,195][n]>>(i%8))&1;
          });
          return env;
        }));
      }
      if(mux8) return Array.from({length:16},(_,n)=>{
        const env={S2:(n>>2)&1,S1:(n>>1)&1,S0:n&1};
        for(let i=0;i<8;i++) env['D'+i]=((n<8?165:90)>>i)&1;
        return env;
      });
      const signals=given.filter(k=>!clocks.has(k));
      const patterns=[()=>0,()=>1,i=>i%2,i=>1-i%2,...signals.slice(0,24).map((_,bit)=>i=>Number(i===bit))];
      return patterns.flatMap(fn=>(clocks.size?[0,1]:[0]).map(level=>Object.fromEntries(
        given.map(k=>[k,clocks.has(k)?level:fn(signals.indexOf(k))]))));
    }
    for(const env of exercises()) {
      const memory={};
      for(const s of state) memory[s.key]=(memory[s.key]||0)+(env[s.label]<<(s.bit||0));
      if(counters.some(c=>[0,1,2,3].reduce((v,i)=>v+((memory[c.id+'_Q'+i]||0)<<i),0)>=10)) continue;
      if(divs.some(c=>memory[c.id+'_COUNT']>=periodOf(c))) continue;
      const {outVals,nextStates,nets}=solveSchematic(env,memory);
      const hints=state.map(s=>{
        const id=s.c.id, clk=nets[id+'_CLK'];
        if(latch(s.c)) {
          const values=s.c.type==='SR'?'S='+nets[id+'_S']+'，R='+nets[id+'_R']:'G='+nets[id+'_G']+'，D='+nets[id+'_D'];
          return ['检查锁存器是否保持。',s.c.type==='SR'?'先检查复位 R，再检查置位 S。':'G 为 1 时读入 D。',values+'，原状态为 '+env[s.label]+'。'];
        }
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
        if(latch(source)) {
          hints.push(['先判断锁存器是否更新。',values+'。',label+' 由当前电平决定，QN 是 Q 的反相。']);
          return;
        }
        hints.push(['逆向跟踪 '+c.label+'，确认直接驱动它的器件。',seqType(source)?'检查 '+label+' 的现态，避免提前使用次态。':rule+'。'+values,
          label+' 驱动 '+c.label+'。'+rule+'。'+(seqType(source)?'':values)]);
      });
      rows.push({given:given.map(k=>env[k]),answers:state.map(s=>(nextStates[s.key]>>>(s.bit||0))&1).concat(outs.map(c=>outVals[c.label])).map(String),hints});
    }
    const code=style=>seq?generateSchStructuralVerilog():generateDynamicVerilog(style);
    function samples(){
      if(id==='register32') {
        // Walking ones and zeros, plus alternating patterns. Never enumerate 2^32 words.
        const patterns=[()=>0,()=>1,i=>i%2,i=>1-i%2];
        for(let n=0;n<32;n++) patterns.push(i=>Number(n===i),i=>Number(n!==i));
        return patterns.flatMap(fn=>[0,1,0].map(CLK=>Object.fromEntries(
          inputs.map(k=>[k,k==='CLK'?CLK:fn(Number(k.slice(1)))]))));
      }
      if(inputs.length>(seq?9:11)) throw Error('输入过多，请拆分电路后检查。');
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
    // Keep the actual HDL ports independent. Only the worksheet packs bits,
    // and its answers still come from the editable schematic solver.
    if(bank) {
      const packed=[];
      for(let base=0;base<state.length;base+=8) {
        const byte=Array.from({length:8},(_,i)=>base+7-i);
        const collect=(row,labels,names)=>names.map(k=>row[labels.indexOf(k)]).join('');
        for(const row of rows) {
          const clk=row.given[given.indexOf('CLK')];
          const data=collect(row.given,given,byte.map(i=>'D'+i));
          const present=collect(row.given,given,byte.map(i=>state[i].label));
          const next=collect(row.answers,fields,byte.map(i=>state[i].label+'⁺'));
          const output=collect(row.answers,fields,byte.map(i=>'Q'+i));
          packed.push({given:[(base+7)+'…'+base,clk,data,present],answers:[next,output],hints:[
            ['先看当前行是否有上升沿。',clk?'上升沿采样 D，注意高低位顺序。':'没有上升沿，保留原来的 Q。','从左到右按高位到低位填写。'],
            ['区分当前输出和次态。','输出端连接触发器的 Q。','读取变化前的 8 位现态。']
          ]});
        }
      }
      return {inputs,outputs,seq,code,samples,style:'结构连线与寄存器',predict:null,
        note:'按每组 8 位练习，高位在左。CLK=1 表示上升沿，输出按现态读取。',
        byteFields:true,given:['位段','CLK','D','现态'],fields:['次态 Q⁺','输出 Q'],rows:packed};
    }
    if(mux8) {
      const packed=rows.map(row=>({
        given:['S2 S1 S0','D7 D6 D5 D4 D3 D2 D1 D0'].map(keys=>keys.split(' ').map(k=>row.given[given.indexOf(k)]).join('')),
        answers:row.answers,hints:row.hints
      }));
      return {inputs,outputs,seq,code,samples,predict:null,note:'八种地址各练习两组数据。高位在左，D0 在最右侧。',
        given:['S[2:0]','D[7:0]'],fields,rows:packed};
    }
    // Use the frozen truth table for comparisons. The user may have switched
    // diagrams or classes while the compiler was working.
    const lookup=new Map(rows.map(r=>[r.given.join(''),Object.fromEntries(outputs.map((o,i)=>[o.name,r.answers[i]]))]));
    return {inputs,outputs,given,fields,rows,seq,code,note,samples,style:seq?'结构连线与寄存器':null,
      predict:seq||given.length>8||!rows.length?null:frames=>frames.map(env=>lookup.get(inputs.map(n=>env[n]).join('')))};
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
  return {source,schematicSource,build,registerHdl,seqType};
})();
