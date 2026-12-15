'use strict';
// Pure, deterministic practice models. No student input is executed as JavaScript.
const PracticeCore = (() => {
  const invalid = message => { throw new Error(message); };
  const bits = (v,n) => Number(v).toString(2).padStart(n,'0');
  const vectors = names => Array.from({length:2**names.length},(_,i)=>
    Object.fromEntries(names.map((key,j)=>[key,(i >> (names.length-1-j)) & 1])));
  const port = (name,width=1) => ({name,width});
  const operators = {'|':1,'^':2,'~^':2,'&':3};
  const gates = {'|':'or','^':'xor','~^':'xnor','&':'and','~':'not'};
  const rules = {'|':'或运算只要一端为 1 就输出 1','&':'与运算要求所有输入均为 1','~':'取反会交换 0 和 1','^':'异或在两端不同时为 1','~^':'同或在两端相同时为 1'};
  function expression(text) {
    const raw=String(text).replace(/\+/g,'|').replace(/!/g,'~').replace(/\*/g,'&').replace(/\^~/g,'~^');
    const tokens=raw.match(/[a-zA-Z_]\w*|~\^|[01()~^&|]|\S/g)||[];
    if (tokens.length>512) invalid('表达式过长，请拆成较小的逻辑单元。');
    let pos=0;
    const names=new Set();
    function read(min) {
      const token=tokens[pos++];
      let left;
      if (token==='(') {
        left=read(1);
        if (tokens[pos++]!==')') invalid('请配对括号。');
      } else if (token==='~') left={op:'~',a:read(4)};
      else if (token==='0'||token==='1') left={literal:Number(token)};
      else if (token && /^[A-Za-z_]\w*$/.test(token)) {
        names.add(token); left={name:token};
      } else invalid('请检查操作数、括号和运算符。');
      while (operators[tokens[pos]]>=min) {
        const op=tokens[pos++]; left={op,a:left,b:read(operators[op]+1)};
      }
      return left;
    }
    const root=read(1);
    if (pos!==tokens.length) invalid('请检查相邻信号之间的运算符。');
    function evaluate(env,trace=[],node=root) {
      if (node.name) return env[node.name];
      if (!node.op) return node.literal;
      const a=evaluate(env,trace,node.a), b=node.b?evaluate(env,trace,node.b):0;
      const v={'|':a|b,'&':a&b,'~':1-a,'^':a^b,'~^':1-(a^b)}[node.op];
      trace.push({op:node.op,calculation:(node.b?a+' '+node.op+' '+b:'~'+a)+' = '+v});
      return v;
    }
    function emit(node=root,lines=null) {
      if (!node.op) return node.name||"1'b"+node.literal;
      const args=[emit(node.a,lines)];
      if (node.b) args.push(emit(node.b,lines));
      if (!lines) return '('+(node.b?args.join(' '+node.op+' '):'~'+args[0])+')';
      const net='__dcdv_gate_'+lines.length;
      lines.push('    wire '+net+';\n    '+gates[node.op]+' ('+[net,...args].join(', ')+');');
      return net;
    }
    return { names:[...names].sort(),evaluate,emit,root };
  }
  function logic(text,name) {
    const tree=expression(text), inputs=tree.names;
    if (inputs.includes(name)) invalid('输出不能同时作为表达式的输入，请修改等号左侧名称。');
    const rows=inputs.length<=6?vectors(inputs).map(env=>{
      const trace=[], value=tree.evaluate(env,trace);
      const first=trace[0];
      return { given:Object.values(env), answers:[String(value)], hints:[[
        first?rules[first.op]+'。请先核对这一步。':'请直接核对输入信号和输出的对应关系。',
        trace.length>1?'先算 '+first.calculation+'，再按括号顺序继续。':'代入 '+Object.entries(env).map(([k,v])=>k+'='+v).join('，')+' 后核对输出。',
        trace.map(x=>x.calculation).join(' → ') || '直接读取该信号。'
      ]] };
    }):[];
    function code(style) {
      const reg=style==='行为级'&&inputs.length>0;
      const ports=inputs.map(k=>'input wire '+k).concat('output '+(reg?'reg ':'wire ')+name);
      const lines=[],expr=tree.emit(undefined,style==='门级'?lines:null);
      lines.push('    '+(reg?'always @(*) ':'assign ')+name+' = '+expr+';');
      return 'module custom_logic (\n    '+ports.join(',\n    ')+'\n);\n'+lines.join('\n')+'\nendmodule';
    }
    return { inputs,outputs:[port(name)],given:inputs,fields:[name],rows,code,
      note:rows.length?'按输入组合计算每一行的输出。':'变量超过 6 个，无法完整展开真值表。',
      samples:()=>inputs.length<=8?vectors(inputs):invalid('输入过多，无法完整枚举。'),
      predict:frames=>frames.map(env=>({[name]:tree.evaluate(env)})) };
  }

  function fsm(data) {
    const {states,transitions,moore,registered}=data;
    if (!transitions.length || !states.length) invalid('请先添加状态并连接转移箭头。');
    if (states.some(s=>!s.label.trim()) || new Set(states.map(s=>s.label.trim())).size!==states.length) invalid('每个状态需要唯一且非空的名称。');
    const stateIndex=id=>states.findIndex(s=>s.id===id);
    const names=new Set(), values=[];
    const edges=transitions.map(t=>{
      const [condition,output,...rest]=t.label.split('/').map(s=>s.trim());
      if (!condition||rest.length||(!moore&&output==='')) invalid('转移请填写条件或「条件/输出」。');
      const from=stateIndex(t.from), to=stateIndex(t.to);
      if (from<0||to<0) invalid('有转移缺少起点或终点。');
      const expr=expression(/^[01]$/.test(condition)?(condition==='1'?'din':'~din'):condition.replace(/([A-Za-z_]\w*)\s*={1,2}\s*([01])/g,(_,n,v)=>v==='1'?n:'~'+n));
      expr.names.forEach(n=>names.add(n));
      const value=moore?states[from].output:output;
      if (value!=null&&value!=='') values.push(value);
      return {from,to,condition,value,expr};
    });
    if (moore && states.some(s=>!s.output)) invalid('请先为每个 Moore 状态填写输出。');
    if (moore) values.push(...states.map(s=>s.output));
    if (values.some(v=>!/^[01]{1,32}$/.test(v))) invalid('输出请填写 1 至 32 位二进制数。');
    const has=values.length>0,width=has?Math.max(...values.map(x=>x.length)):Math.max(1,Math.ceil(Math.log2(states.length)));
    const stateWidth=Math.max(1,Math.ceil(Math.log2(states.length)));
    const norm=v=>String(v??'0').padStart(width,'0');
    const specified=v=>v==null ? null : norm(v);
    const inputs=[...names].sort();
    if (inputs.length>8) invalid('转移输入超过 8 位，无法枚举条件。');
    if (inputs.some(n=>['clk','rst','Y','state_out','__q','__d','__y'].includes(n))) invalid('转移输入名称与时钟、复位、输出或内部状态重名。');
    const vec=vectors(inputs), outgoing=states.map((_,i)=>edges.filter(e=>e.from===i));
    const choose=(i,env)=>outgoing[i].find(e=>e.expr.evaluate(env));
    outgoing.forEach((list,i)=>{
      for(const env of vec) if(list.filter(e=>e.expr.evaluate(env)).length>1) invalid('状态 '+states[i].label+' 的转移条件重叠，请先消除歧义。');
    });
    const rows=edges.map(({from,to,condition,value})=>{
      const label=states[from].label, dest=states[to].label;
      return {given:[label,condition],answers:[dest,value?norm(value):null],hints:[
        ['沿着满足条件的箭头寻找终点。','从 '+label+' 出发，只考虑条件为 '+condition+' 的出边。','从 '+label+' 经 '+condition+' 到 '+dest+'。'],
        [moore?'Moore 输出取自现态。':'检查转移条件斜杠右侧的输出。',moore?'读取 '+label+' 的状态输出，注意不要提前换到次态。':'先找到 '+label+' 上满足 '+condition+' 的转移。',moore?'现态 '+label+' 的输出为 '+value+'。':'对应转移标注为 '+condition+'/'+value+'。']
      ]};
    });
    const note=(has?(moore?'Moore · 输出取自现态':'Mealy · 输出取自转移')+(registered?'，表中为沿上采样的值，输出在上升沿后更新，复位时清零。':'，组合输出。'):'state_out 按状态创建顺序从 0 编码。')+'clk 上升沿，rst 高电平异步复位到 '+states[0].label+'。未匹配时保持状态。'+(has&&!moore?'未标明的输出不判分。':'');
    function samples() {
      // Find a shortest input path to each reachable state, then exercise
      // every outgoing input and sample both sides of each active edge.
      const paths=new Map([[0,[]]]);
      for (const [i,path] of paths) for (const x of vec) {
        const e=choose(i,x);
        if (e&&!paths.has(e.to)) paths.set(e.to,path.concat(x));
      }
      const frames=[];
      for (const path of paths.values()) for (const input of vec) {
        frames.push({...vec[0],clk:0,rst:1});
        if (registered || moore) frames.push({...vec[0],clk:1,rst:1});
        for(const x of [...path,input]) frames.push({...x,clk:0,rst:0},{...x,clk:1,rst:0});
        frames.push({...input,clk:0,rst:0});
        if(frames.length>4096) invalid('可达转移测试超过 4096 个采样点，请拆分状态机。');
      }
      return frames;
    }
    function predict(frames) {
      let q=null,y=null,prev=0;
      const val=(i,x)=>moore?states[i].output:choose(i,x)?.value;
      return frames.map(x=>{
        if (x.rst) {q=0;y=norm('0');}
        else if (q!==null && !prev && x.clk) {
          y=specified(val(q,x)); q=choose(q,x)?.to??q;
        }
        prev=x.clk;
        if (q===null) return {};
        if (!has) return {state_out:bits(q,width)};
        return {Y:registered?y:specified(val(q,x))};
      });
    }
    function code(style) {
      const behavioral=style==='行为级', structural=style==='门级';
      const portList=['clk','rst',...inputs].map(n=>'input wire '+n);
      const out=has?'Y':'state_out', bus=width===1?'':'['+(width-1)+':0] ', sb='['+(stateWidth-1)+':0] ';
      const reg=has&&registered;
      portList.push('output '+(reg?'reg ':'wire ')+bus+out);
      const lines=['module custom_logic (\n    '+portList.join(',\n    ')+'\n);',
        '    reg '+sb+'__q;', '    '+(behavioral?'reg ':'wire ')+sb+'__d;'];
      if(has) lines.push('    '+(behavioral?'reg ':'wire ')+bus+'__y;');
      const st=i=>stateWidth+"'d"+i, lit=v=>width+"'b"+norm(v);
      states.forEach((s,i)=>lines.push('    // '+st(i)+'  '+s.label.replace(/[\r\n]/g,' ')));
      if (behavioral) {
        lines.push('    always @(*) begin','        __d = __q;');
        if(has) lines.push('        __y = 0;');
        lines.push('        case (__q)');
        outgoing.forEach((list,i)=>{
          lines.push('            '+st(i)+': begin');
          if(moore) lines.push('                __y = '+lit(states[i].output)+';');
          for (const e of list) {
            lines.push('                if ('+e.expr.emit()+') begin','                    __d = '+st(e.to)+';');
            if(has&&!moore) lines.push('                    __y = '+lit(e.value)+';');
            lines.push('                end');
          }
          lines.push('            end');
        });
        lines.push('        endcase','    end');
      } else {
        const tests=edges.map((e,i)=>{
          const test='(__q == '+st(e.from)+') && ('+e.expr.emit()+')';
          if (!structural) return '('+test+')';
          lines.push('    wire __sel'+i+';','    and (__sel'+i+', (__q == '+st(e.from)+'), '+e.expr.emit()+');');
          return '__sel'+i;
        });
        lines.push('    assign __d = '+edges.map((e,i)=>tests[i]+' ? '+st(e.to)+' : ').join('')+'__q;');
        if(has) lines.push('    assign __y = '+(moore?states.map((s,i)=>'(__q == '+st(i)+') ? '+lit(s.output)+' : '):edges.map((e,i)=>tests[i]+' ? '+lit(e.value)+' : ')).join('')+'0;');
      }
      lines.push('    always @(posedge clk or posedge rst) begin','        if (rst) __q <= 0;','        else __q <= __d;');
      if(reg) lines.push('        if (rst) Y <= 0;', '        else Y <= __y;');
      lines.push('    end');
      if(!reg) lines.push('    assign '+out+' = '+(has?'__y':'__q')+';');
      return lines.concat('endmodule').join('\n');
    }
    return {inputs:['clk','rst',...inputs],outputs:[port(has?'Y':'state_out',width)],states:states.map(s=>s.label),fields:['次态',registered?'采样输出':'输出'],given:['现态','条件'],rows,samples,predict,code,note,seq:true};
  }

  function checkPorts(lesson,ports) {
    if (!lesson.outputs.length) return {status:'pending',message:lesson.note||'题目未定义可检查的输出。'};
    const problems=[];
    const expected=lesson.inputs.map(name=>({name,width:1,direction:'input'}))
      .concat(lesson.outputs.map(p=>({...p,direction:'output'})));
    for(const p of ports) {
      if ([p.msbRaw,p.lsbRaw].some(s=>s!=null&&!/^\d+$/.test(s))) return {status:'pending',message:'暂不能确认参数化端口 '+p.name+' 的实际位宽。'};
      if(!expected.some(x=>x.name===p.name)) problems.push('多余端口 '+p.name);
    }
    for (const e of expected) {
      const p=ports.find(x=>x.name===e.name);
      if (!p) problems.push('缺少 '+e.direction+' 端口 '+e.name);
      else if (p.direction!==e.direction||p.width!==e.width) problems.push(e.name+' 应为 '+e.direction+' '+e.width+' 位，当前为 '+p.direction+' '+p.width+' 位');
    }
    return problems.length ? {status:'fail',message:'接口不符。'+problems.join('。')} : null;
  }
  function binary(v,width) {
    if(v==null || !/^[01xz]+$/i.test(String(v))) return null;
    return String(v).toLowerCase().padStart(width,'0');
  }
  function compare(lesson,frames,expected,actual,stepNs) {
    const spans=[],missing=[],marks={},expectedSignals=[];
    let checked=0;
    const unverified=[];
    for(const {name,width} of lesson.outputs) {
      const before=checked;
      const signal=actual.find(s=>s.name===name);
      marks[name]=[];
      expectedSignals.push({name,width,kind:'out',values:frames.map((_,i)=>expected[i]?.[name]??'x')});
      for(let i=0;i<frames.length;i++) {
        const want=binary(expected[i]?.[name],width);
        if(want==null||/[xz]/.test(want)) continue;
        const got=binary(signal?.values?.[i],width);
        if(got==null) {missing.push(i);continue;}
        checked++;
        if(got===want) continue;
        marks[name][i]=true;
        const last=spans.at(-1);
        if(last&&last.name===name&&last.end===i) last.end++;
        else spans.push({name,start:i,end:i+1,want,got});
      }
      if(checked===before) unverified.push(name);
    }
    spans.sort((a,b)=>a.start-b.start);
    const result={marks,spans,expectedSignals,checked};
    if(!checked || missing.length || unverified.length) return {...result,status:'error',message:missing.length?'仿真采样缺失，请重新运行。':unverified.join('、')+' 没有可比较的有效输出，请检查复位、初态和输入序列。'};
    if(!spans.length) return {...result,status:'pass',message:'通过本题测试，共核对 '+checked+' 个有效输出采样点。'};
    const first=spans[0];
    const data=Object.entries(frames[first.start]).map(([n,v])=>n+'='+v).join('，');
    const reset=lesson.seq && frames[first.start].rst===1;
    const help=reset?'请检查复位极性、复位状态和异步复位敏感列表。':/[xz]/.test(first.got)?'请检查初始化、复位、悬空端口或多驱动。':lesson.seq?'核对采样沿与输出是否提前或滞后一拍。':'请沿该输出反查门电路、运算符和括号。';
    const edges=frames.slice(0,first.start+1).filter((f,i)=>f.clk&&!frames[i-1]?.clk).length;
    const cycle=lesson.seq&&'clk' in frames[0]?(edges?'，第 '+edges+' 个上升沿后':'，首个上升沿前'):'';
    return {...result,status:'fail',message:(reset?'复位时序':lesson.seq?'时序或功能':'功能')+'不符。第 '+(first.start+1)+' 个采样点（'+first.start*stepNs+' ns'+cycle+'，'+data+'），'+first.name+' 实测 '+first.got+'，期望 '+first.want+'。'+help};
  }
  function grade(lesson,values,levels) {
    const errors={},hints=[],results={};
    let total=0,correct=0,blank=0;
    lesson.rows.forEach((row,r)=>row.answers.forEach((expected,c)=>{
      if(expected==null) return;
      const id=r+':'+c, v=String(values[id]??'').trim();
      total++;
      if (!v) { blank++; results[id]='blank'; return; }
      if (v===String(expected)) {correct++; results[id]='ok';return;}
      const isState=lesson.fields[c]==='次态';
      const invalid=isState?!!lesson.states&&!lesson.states.includes(v):!/^[01]+$/.test(v)||v.length!==String(expected).length;
      results[id]=invalid?'invalid':'wrong';
      const level=Math.min(2,1+(levels[id]||0));
      levels[id]=level;
      const hint=invalid?(isState?'请填写图中已有的状态名称。':'请填写 '+String(expected).length+' 位二进制数，每位只能是 0 或 1。'):row.hints[c][level-1];
      errors[id]=hint;
      hints.push({row:r+1,field:lesson.fields[c],level,hint});
    }));
    return {total,correct,blank,wrong:total-blank-correct,results,hints,errors,
      passed:total>0&&correct===total};
  }
  // A starter only consumes the interface and timing contract. It never reads
  // answer rows, transition destinations, the logic tree or reference code.
  const blank='/* TODO */';
  function starter(model,definition,style) {
    const {inputs,outputs,seq}=model;
    const fsm=seq&&definition.type==='状态转换图';
    const registered=fsm&&definition.registered&&outputs.some(p=>p.name==='Y');
    const behavioral=style==='行为级'&&(seq||inputs.length>0);
    const kind=registered||behavioral?'reg':'wire';
    const ports=inputs.map(n=>'input wire '+n).concat(outputs.map(({name,width})=>
      'output '+kind+' '+(width>1?'['+(width-1)+':0] ':'')+name));
    const lines=['module custom_logic (','    '+(ports.join(',\n    ')||blank),');',''];
    const outputLogic=()=>{
      if(behavioral) {
        lines.push('    always @(*) begin',...outputs.map(p=>'        '+p.name+' = '+blank+';'),'    end');
      } else if(style==='门级') {
        lines.push('    // 声明中间连线，实例化逻辑门并连接输出。','    '+blank);
      } else {
        lines.push(...outputs.map(p=>'    assign '+p.name+' = '+blank+';'));
      }
    };
    if(!ports.length) {
      lines.push('    // 先补全上方端口，再实现模块功能。','    '+blank);
    } else if(fsm) {
      const width=Math.max(1,Math.ceil(Math.log2(model.states.length)));
      const busy=new Set([...inputs,...outputs.map(o=>o.name)]);
      function net(n) {while(busy.has(n)) n='_'+n; return n;}
      const state=net('state'),next=net('next_state');
      lines.push('    reg ['+(width-1)+':0] '+state+', '+next+';','',
        '    always @(posedge clk or posedge rst) begin',
        '        if (rst) begin','            '+blank+'  // 复位'+(registered?'状态和输出':'到初态'),
        '        end else begin','            '+blank+'  // 更新状态'+(registered?'和寄存输出':''),
        '        end','    end','',
        '    always @(*) begin','        // 根据现态和转移条件计算 '+next,'        '+blank,'    end');
      if(!registered) {lines.push('','    // 输出逻辑');outputLogic();}
    } else if(seq) {
      lines.push('    // 按原理图声明内部连线和寄存器。','    '+blank,'',
        '    // 按器件的时钟、复位及使能条件更新寄存器。','    '+blank,'',
        '    // 连接输出端口。',...outputs.map(p=>'    assign '+p.name+' = '+blank+';'));
    } else outputLogic();
    return lines.concat('','endmodule').join('\n');
  }
  return {logic,expression,fsm,vectors,grade,compare,checkPorts,starter,blank};
})();
if (typeof module!=='undefined') module.exports=PracticeCore;
