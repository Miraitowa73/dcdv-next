'use strict';

// Each example describes an editable netlist. Coordinates are left edges and
// vertical centres. A source can name an output pin (e.g. "ff.Q") and a lane.
const GateExamples = (() => {
  const items = [];
  const list = (n, fn) => Array.from({length:n}, (_,i) => fn(i));
  const bits = (letter,n) => list(n,i=>letter+i);
  const via = (source,x) => ({source,x});
  function add(id, group, title, note, keywords, build) {
    const kind = ['基础存储','寄存与移位','计数与控制'].includes(group) ? '时序逻辑' : '组合逻辑';
    items.push({id,kind,group,title,note,keywords,build});
  }

  function draft(item) {
    const components=[], wires=[], parts=new Map(), links=[];
    function put(key,type,x,y,drivers={},params) {
      const comp={id:components.length+1,type,label:['IN','OUT'].includes(type)?key:type,x,y};
      if(params) comp.params={...params};
      const spec=getGateSpec(comp);
      comp.y-=spec.h/2;
      components.push(comp);
      parts.set(key,comp);
      for(const [pin,ref] of Object.entries(drivers)) links.push({comp,pin,ref});
    }
    const input=(key,y,x=24)=>put(key,'IN',x,y);
    const output=(key,x,y,ref)=>put(key,'OUT',x,y,{A:ref});
    const gate=(name,type,x,y,...sources)=>put(name,type,x,y,
      Object.fromEntries(sources.map((s,i)=>[String.fromCharCode(65+i),s])),
      sources.length>2?{inputCount:sources.length}:undefined);
    item.build({put,input,output,gate});
    for(const {comp,pin,ref} of links) {
      const [key,out='Y']=(ref.source||ref).split('.');
      const src=parts.get(key);
      const from={compId:src.id,pinId:out}, to={compId:comp.id,pinId:pin};
      const a=point(src,out), b=point(comp,pin);
      const lane=ref.x??Math.round((a.x+b.x)/2);
      const bends=ref.bottom!=null ? [{x:lane,y:a.y},{x:lane,y:ref.bottom},{x:b.x,y:ref.bottom}]
        : ref.loop!=null
        ? [{x:a.x+(ref.offset||44),y:a.y},{x:a.x+(ref.offset||44),y:ref.loop},{x:lane,y:ref.loop},{x:lane,y:b.y}]
        : a.y===b.y?[]:[{x:lane,y:a.y},{x:lane,y:b.y}];
      wires.push({id:wires.length+1,from,to,route:{type:'example',a,b,bends}});
    }
    return {components,wires,idSeed:components.length,wireSeed:wires.length};
  }
  function point(comp,id) {
    const {w,h,pins}=getGateSpec(comp);
    const p=pins.find(pin=>pin.id===id);
    return {x:comp.x+w*p.x,y:comp.y+h*p.y};
  }

  const math='算术运算', routing='数据选择', coding='编码与译码', parity='校验与检测';
  const memory='基础存储', storage='寄存与移位', control='计数与控制';
  for(const sub of [false,true]) for(const full of [false,true]) {
    const name=(full?'全':'半')+(sub?'减':'加')+'器';
    const extra=sub?'借位':'进位';
    add((full?'full-':'half-')+(sub?'subtractor':'adder'),math,name,
      (full?'计入低位'+extra+'，':'两个 1 位数相'+(sub?'减':'加')+'，')+'输出'+(sub?'差与借位':'和与进位')+'。',
      sub?'Subtractor 二进制减法':'Adder 二进制加法',({input,gate,output})=>{
        const low=full?232:156, x=sub?242:166;
        input('A',40);input('B',low);
        const a=via('A',96),b=via('B',124);
        gate('p','XOR',x,50,a,b);
        if(sub) gate('na','NOT',154,low-58,a);
        gate('g','AND',x,low-10,sub?'na':a,b);
        const sum=sub?'D':'S',carry=sub?'Bo':'Co';
        if(!full) {
          output(sum,x+158,50,'p'); output(carry,x+158,low-10,'g');
          return;
        }
        const ci=sub?'Bi':'Ci';
        input(ci,sub?132:112);
        const p=via('p',x+90), c=via(ci,x+114);
        gate('sum','XOR',x+218,60,p,c);
        if(sub) gate('np','NOT',x+136,112,p);
        gate('h','AND',x+218,144,sub?'np':p,c);
        gate('co','OR',x+340,180,via('h',x+308),via('g',x+308));
        output(sum,x+464,60,'sum');output(carry,x+464,180,'co');
      });
  }

  for(const fast of [false,true]) {
    add(fast?'cla':'ripple',math,fast?'2 位超前进位加法器':'2 位行波进位加法器',
      fast?'用生成项和传递项直接计算最高进位。':'串联两个全加器，观察进位逐级传递。',
      fast?'CLA Carry Lookahead':'RCA Ripple Carry',({input,gate,output})=>{
        for(let i=0;i<2;i++){
          const y=42+i*250;
          input('A'+i,y);input('B'+i,y+176);
          const a=via('A'+i,92),b=via('B'+i,116);
          gate('p'+i,'XOR',148,y+10,a,b);
          gate('g'+i,'AND',148,y+166,a,b);
          const p=via('p'+i,238), c=i?via('c1',528):via('Ci',262);
          gate('s'+i,'XOR',i?568:300,y+20,p,c);
          if(!fast||!i) {
            gate('t'+i,'AND',i?568:300,y+102,p,c);
            gate('c'+(i+1),'OR',i?686:418,y+136,'t'+i,via('g'+i,i?658:390));
          }
        }
        input('Ci',112);
        if(fast) {
          gate('pg','AND',568,388,via('p1',238),via('g0',282));
          gate('ppc','AND',568,526,via('p1',238),via('p0',222),via('Ci',262));
          gate('c2','OR',686,458,'pg','g1','ppc');
        }
        output('S0',816,62,'s0');output('S1',816,312,'s1');output('Co',816,fast?458:428,'c2');
      });
  }
  add('multiply',math,'2 × 2 位乘法器','先求四个部分积，再用两个半加器相加。','Multiplier 二进制乘法器',({input,gate,output})=>{
    ['A0','B0','A1','B1'].forEach((n,i)=>input(n,40+100*i));
    const a=via('A0',94),b=via('B0',118),c=via('A1',142),d=via('B1',166);
    gate('a','AND',204,50,a,b); gate('b','AND',204,142,a,d);
    gate('c','AND',204,224,b,c);gate('d','AND',204,306,c,d);
    gate('p1','XOR',356,152,via('b',292),via('c',320));
    gate('k','AND',356,214,via('b',292),via('c',320));
    gate('p2','XOR',510,224,via('k',446),via('d',474));
    gate('p3','AND',510,296,via('k',446),via('d',474));
    ['a','p1','p2','p3'].forEach((n,i)=>output('P'+i,644,[50,152,224,296][i],n));
  });
  add('compare',math,'1 位数值比较器','分别判断 A 大于、等于或小于 B。','Comparator',({input,gate,output})=>{
    input('A',40);input('B',216);
    const a=via('A',96),b=via('B',122);
    gate('nb','NOT',166,84,b);gate('na','NOT',166,172,a);
    gate('gt','AND',278,50,a,'nb');gate('eq','XNOR',278,128,a,b);gate('lt','AND',278,206,'na',b);
    output('GT',410,50,'gt');output('EQ',410,128,'eq');output('LT',410,206,'lt');
  });
  add('alu',math,'1 位算术逻辑单元','操作码 0–5 依次选与、或、非 A、异或、加、减。F 为结果，C 为进位或借位，6、7 输出 0。','ALU',({input,gate,put,output})=>{
    input('A',40);input('B',264);
    const a=via('A',96),b=via('B',124);
    gate('and','AND',186,50,a,b);gate('or','OR',186,118,a,b);
    gate('not','NOT',186,186,a);gate('xor','XOR',186,254,a,b);
    gate('bo','AND',312,326,via('not',282),b);
    gate('zero','XOR',186,394,a,a);
    ['S2','S1','S0'].forEach((n,i)=>input(n,534+i*48));
    for(const [id,y,refs] of [['op',144,['and','or','not','xor','xor','xor','zero','zero']],
      ['flag',404,['zero','zero','zero','zero','and','bo','zero','zero']]]) {
      const x=id==='op'?580:832;
      const pins=Object.fromEntries(refs.map((r,i)=>['D'+i,via(r,{and:402,or:426,not:450,xor:474,bo:498,zero:522}[r])]));
      for(let i=0;i<3;i++)pins['S'+i]=via('S'+i,x+(3-i)*86/4);
      put(id,'MUX',x,y,{...pins},{selBits:3});
      output(id==='op'?'F':'C',x+186,y,id);
    }
  });

  add('mux2',routing,'2 选 1 多路选择器','用非门反转选择信号，切换两路数据。','MUX 数据选择器',({input,gate,output})=>{
    input('D0',40);input('S',124);input('D1',208);
    gate('ns','NOT',144,82,via('S',102));
    gate('x','AND',264,50,'D0','ns');gate('y','AND',264,198,via('S',224),'D1');
    gate('z','OR',396,124,'x','y');output('Y',536,124,'z');
  });
  for(const n of [4,8]) add('mux'+n,routing,n+' 选 1 多路选择器','按 '+Math.log2(n)+' 位地址读取一路数据，S0 为最低位。','MUX 数据选择器',({input,put,output})=>{
    const k=Math.log2(n), pins={}, mid=40+(n-1)*26;
    bits('D',n).forEach((d,i)=>{
      input(d,40+i*52);
      pins[d]=via(d,118+Math.abs((n-1)/2-i)*22);
    });
    bits('S',k).reverse().forEach((s,i)=>{
      input(s,40+n*52+i*48);
      pins[s]=via(s,274+86*(i+1)/(k+1));
    });
    put('mux','MUX',274,mid,pins,{selBits:k});output('Y',464,mid,'mux');
  });
  add('demux',routing,'1 分 4 数据分配器','地址选中的一路传递 D，其余输出为 0。','DEMUX 解复用',({input,put,gate,output})=>{
    input('S1',118);input('S0',218);input('D',316);
    put('dec','DEC',182,168,{A1:'S1',A0:'S0'},{inBits:2});
    for(let i=0;i<4;i++){
      const y=52+i*84;
      gate('g'+i,'AND',456,y,via('dec.Y'+i,326+(i<2?i:3-i)*24),via('D',396));
      output('Y'+i,596,y,'g'+i);
    }
  });

  for(const priority of [false,true]) add(priority?'priority':'encoder',coding,
    priority?'4 线优先编码器':'4 线编码器',
    priority?'D3 优先级最高，V 表示存在有效输入。':'独热输入 D0–D3 编为两位，V 指示有效输入。','Encoder',({input,gate,output})=>{
      ['D3','D2','D1','D0'].forEach((n,i)=>input(n,46+84*i));
      const d3=via('D3',96), d2=via('D2',120), d1=via('D1',144);
      gate('y1','OR',392,56,d3,d2);
      if(priority) {
        gate('n2','NOT',180,116,d2);
        gate('mask','AND',276,198,'n2',d1);
      }
      gate('y0','OR',392,166,d3,priority?'mask':d1);
      gate('v','OR',392,268,d3,d2,d1,'D0');
      output('Y1',532,56,'y1');output('Y0',532,166,'y0');output('V',532,268,'v');
    });
  add('decoder',coding,'3 线－8 线译码器','将三位地址译为八路独热信号。','3-8 Decoder 地址译码',({input,put,output})=>{
    input('A2',108);input('A1',220);input('A0',332);
    put('dec','DEC',204,220,{A2:'A2',A1:'A1',A0:'A0'},{inBits:3});
    bits('Y',8).forEach((n,i)=>output(n,510,38+52*i,via('dec.'+n,422-Math.abs(i-3.5)*24)));
  });
  add('segments',coding,'BCD 七段显示译码器','共阴极，高电平点亮 a–g。输入 10–15 时熄灭。','数码管 7 segment 七段译码器',({input,gate,put,output})=>{
    bits('B',4).reverse().forEach((n,i)=>input(n,404+i*138));
    put('dec','DEC',206,550,{A3:via('B3',168),A2:via('B2',144),A1:via('B1',120),A0:via('B0',96)},{inBits:4});
    const strokes=['02356789','01234789','013456789','0235689','0268','045689','2345689'];
    let top=26;
    strokes.forEach((digits,i)=>{
      const src=[...digits].map(n=>via('dec.Y'+n,370+Number(n)*46));
      if(src.length>8) {
        gate('pair','OR',834,top,...src.splice(0,2));
        src.unshift('pair');
      }
      const y=top+src.length*10;
      gate('seg'+i,'OR',948,y,...src);
      output('abcdefg'[i],1084,y,'seg'+i);
      top+=src.length*20+34;
    });
  });
  for(const check of [false,true]) add(check?'parity-check':'parity',parity,check?'偶校验检测器':'奇偶校验生成器',
    check?'数据和偶校验位 P 一起异或，Err 为 1 表示校验失败。':'分别生成偶校验位 Pe 和奇校验位 Po。','Parity Generator Checker 奇偶校验器',({input,gate,output})=>{
      ['A','B','C'].forEach((n,i)=>input(n,40+i*72));
      gate('ab','XOR',150,76,'A','B');
      gate('p','XOR',284,130,'ab','C');
      if(check){
        input('P',256);gate('err','XOR',418,192,'p','P');output('Err',566,192,'err');
      }else{
        gate('np','NOT',418,212,via('p',378));
        output('Pe',566,130,'p');output('Po',566,212,'np');
      }
    });

  for(const sr of [true,false]) add(sr?'sr':'dlatch',memory,sr?'SR 锁存器':'D 锁存器',
    sr?'高电平置位或复位，均为 0 时保持。本例采用复位优先。':'使能 G 为 1 时透明，为 0 时保持。','Latch 电平触发',({input,put,output})=>{
      input(sr?'S':'D',48);input(sr?'R':'G',156);
      put('m',sr?'SR':'DLATCH',208,102,sr?{S:'S',R:'R'}:{D:'D',G:'G'});
      output('Q',428,48,'m.Q');output('QN',428,156,'m.QN');
    });
  for(const t of ['D','JK','T']) add(t.toLowerCase()+'ff',memory,t+' 触发器',
    {D:'时钟上升沿采样 D，同时观察正反输出。',JK:'用 D 触发器和反馈逻辑实现保持、置位、复位和翻转。',T:'T 为 1 时，每个上升沿将当前状态翻转。'}[t],
    'Flip-Flop '+t+'触发器',({input,put,gate,output})=>{
      let d='D',x=198,y=116;
      if(t==='JK') {
        x=564;y=182;
        input('J',102);input('K',240);
        gate('nk','NOT',130,240,'K');
        gate('j','AND',258,92,{source:'ff.QN',x:94,loop:32},'J');
        gate('k','AND',258,230,{source:'ff.Q',offset:82,x:216,loop:358},'nk');
        gate('d','OR',406,167,'j','k');d='d';
      } else if(t==='T') {
        x=350;y=144;
        input('T',139);
        gate('d','XOR',182,129,{source:'ff.Q',x:108,loop:36},'T');d='d';
      } else input('D',52);
      input('CLK',y+112);
      put('ff','DFF',x,y,{D:d,CLK:via('CLK',x-58)},{initial:0});
      output('Q',x+192,y-46,'ff.Q');output('QN',x+192,y+46,'ff.QN');
    });
  for(const width of [8,32]) add(width===8?'register':'register32',storage,width+' 位并行寄存器',
    width+' 个 D 触发器共用时钟，上升沿并行锁存数据。','Register 数据存储',({input,put,output})=>{
      input('CLK',752);
      bits('D',width).forEach((n,i)=>{
        const y=54+88*(i%8), x=Math.floor(i/8)*460;
        input(n,y,x+24);
        put('r'+i,'DFF',x+218,y+15,{D:n,CLK:via('CLK',x+136)},{initial:0});
        output('Q'+i,x+414,y,'r'+i+'.Q');
      });
    });
  add('shift',storage,'4 位移位寄存器','串行输入 SI，每个上升沿向 Q3 方向移动一位。','Shift Register 串并转换',({input,put,output})=>{
    input('SI',114);input('CLK',276);
    for(let i=0;i<4;i++) {
      const x=170+i*222;
      put('r'+i,'DFF',x,129,{D:i?'r'+(i-1)+'.Q':'SI',CLK:via('CLK',x-54)},{initial:0});
      output('Q'+i,x+128,42,via('r'+i+'.Q',x+108));
    }
  });
  add('sram',storage,'2 × 1 位静态存储器','SRAM 逻辑模型。A 选地址，WE 高时写入 D，低时保持并读出。','SRAM 静态随机存储器 锁存器阵列',({input,gate,put,output})=>{
    input('A',64);input('WE',196);input('D',284);
    const a=via('A',94),we=via('WE',122),d=via('D',392);
    gate('na','NOT',166,42,a);
    gate('w0','AND',286,86,'na',we);gate('w1','AND',286,186,a,we);
    put('m0','DLATCH',446,70,{D:d,G:'w0'});
    put('m1','DLATCH',446,170,{D:d,G:'w1'});
    put('read','MUX',698,104,{D0:'m0.Q',D1:'m1.Q',S0:{source:'A',x:94,bottom:338}},{selBits:1});
    output('Q',902,104,'read');
  });
  for(const decimal of [false,true]) add(decimal?'decade':'counter',control,decimal?'十进制计数器':'3 位二进制计数器',
    'RST 高电平复位。EN 为 1 时按模 '+(decimal?10:8)+' 递增。','Counter 计数器',({input,put,output})=>{
      const n=decimal?4:3;
      input('EN',48);input('CLK',160);input('RST',272);
      put('count','COUNTER2',210,160,{EN:'EN',CLK:'CLK',RST:'RST'},decimal?{bits:n,modulus:10}:{bits:n});
      bits('Q',n).reverse().forEach((q,i)=>output(q,482,160+68*(i-(n-1)/2),via('count.'+q,410-Math.abs(i-(n-1)/2)*28)));
    });
  add('divide',control,'四分频脉冲发生器','每四个时钟上升沿产生一个周期宽的高脉冲。','分频器 Divider',({input,put,output})=>{
    input('CLK',48);input('RST',150);
    put('div','DIV',202,99,{CLK:'CLK',RST:'RST'},{divide:4});
    output('Q',432,99,'div.Q');
  });
  add('fsm',control,'有限状态机 · 01 检测','两状态 Mealy 机。保存上一位，当上一位为 0 且当前为 1 时命中。初态为 0。','FSM 序列检测器 状态机',({input,gate,put,output})=>{
    input('X',64);input('CLK',164);
    put('ff','DFF',216,102,{D:via('X',136),CLK:'CLK'},{initial:0});
    gate('hit','AND',428,252,'ff.QN',via('X',102));
    output('Q',582,87,'ff.Q');output('Hit',582,252,'hit');
  });

  add('vending',control,'自动售货机 · 投币控制','每拍 Coin 为 1 表示投入一元。售价两元，第二枚到达时 Vend 有效并回到空闲态。','FSM 有限状态机',({input,gate,put,output})=>{
    input('Coin',106);input('CLK',204);
    gate('d','XOR',228,96,{source:'m.Q',x:138,loop:32},'Coin');
    put('m','DFF',396,111,{D:'d',CLK:'CLK'},{initial:0});
    gate('vend','AND',584,282,via('m.Q',510),via('Coin',96));
    output('Bal',760,96,'m.Q');output('Vend',760,282,'vend');
  });
  for(const traffic of [true,false]) add(traffic?'traffic':'cpu',control,traffic?'交通灯 · 四状态控制':'简化 CPU 时序控制器',
    traffic?'每拍切换主绿、主黄、支绿、支黄。M 为主路，S 为支路，RST 回到主绿。':'Run 有效时依次取指、译码、执行、写回，暂停时保持当前阶段。',
    'FSM 有限状态机 Moore',({input,put,gate,output})=>{
      if(!traffic) input('Run',62);
      input('CLK',198);input('RST',310);
      put('q','COUNTER2',176,198,traffic?{CLK:'CLK',RST:'RST'}:{EN:'Run',CLK:'CLK',RST:'RST'},{bits:2});
      put('phase','DEC',388,198,{A1:'q.Q1',A0:'q.Q0'},{inBits:2});
      const lines=['Y0','Y1','Y2','Y3'].map((pin,i)=>via('phase.'+pin,538+(i<2?i:3-i)*32));
      const labels=traffic?['MG','MY','SG','SY']:['IF','ID','EX','WB'];
      labels.forEach((name,i)=>output(name,traffic?860:724,48+i*100,lines[i]));
      if(traffic) {
        gate('redS','OR',688,98,lines[0],lines[1]);
        gate('redM','OR',688,298,lines[2],lines[3]);
        output('SR',860,98,'redS');output('MR',860,298,'redM');
      }
    });

  // Keep planned lanes only while the pins and intervening space are unchanged.
  // Dragging a device or adding an obstacle falls back to the normal router.
  function path(w,a,b,obstacles=[]) {
    const r=w.route;
    if(r?.type!=='example'||r.a?.x!==a.x||r.a?.y!==a.y||r.b?.x!==b.x||r.b?.y!==b.y||
      !Array.isArray(r.bends)||!r.bends.every(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y))) return null;
    const points=compressOrthoPoints([a,...r.bends,b]);
    return orthPathOverlapCount(points,obstacles)?null:points;
  }

  function thumbnail(board) {
    const el=LogicDrawing.node;
    const svg=el('svg',{class:'logic-tree','aria-hidden':true});
    let right=0,bottom=0;
    const parts=new Map(board.components.map(c=>[c.id,c]));
    const tracks=[];
    for(const w of board.wires) {
      const a=point(parts.get(w.from.compId),w.from.pinId),b=point(parts.get(w.to.compId),w.to.pinId);
      const pts=path(w,a,b);
      tracks.push({from:w.from,points:pts});
      for(const p of pts) bottom=Math.max(bottom,p.y);
      svg.append(el('path',{d:LogicDrawing.wire(pts),class:'preview-wire'}));
    }
    LogicDrawing.junctions(svg,tracks,'#67d7ff',4);
    for(const c of board.components) {
      const spec=getGateSpec(c), {w,h}=spec;
      right=Math.max(right,c.x+w);bottom=Math.max(bottom,c.y+h);
      const g=el('g',{transform:'translate('+c.x+' '+c.y+')'});
      if(isLogicGateType(c.type)) g.append(LogicDrawing.symbol(c.type,spec));
      else {
        const out=c.type==='OUT';
        g.append(el('rect',{rx:7,width:w,height:h,class:out?'port-out':'port-in'}));
        g.append(el('text',{x:w/2,y:h/2+5,class:out?'label-out':'label-in'},c.label));
        for(const p of spec.pins) g.append(el('circle',{cx:p.x*w,cy:p.y*h,r:2.6,class:'port-dot'}));
      }
      svg.append(g);
    }
    svg.setAttribute('viewBox','0 0 '+(right+24)+' '+(bottom+24));
    return svg;
  }

  const $=id=>document.getElementById('example-'+id);
  function open() {
    if(activeTopTabId!=='tab-define'||activeDefineModeName!=='电路原理图') return;
    const dialog=$('library'), grid=$('grid'), search=$('search'), group=$('group');
    let kind='', pending=null;
    const filters=[...dialog.querySelectorAll('[data-kind]')];
    function confirmLoad(item) {
      if(!schState.components.length&&!schState.wires.length) return load(item);
      pending=item;
      $('confirm-title').textContent='载入「'+item.title+'」将替换当前画布';
      $('confirm').showModal();
    }
    function load(item) {
      if(!dialog.open||!item||activeTopTabId!=='tab-define'||activeDefineModeName!=='电路原理图') return;
      const board=draft(item);
      $('confirm').close();
      dialog.close();
      restoreSchematicDraft(board);
      schState.pendingFrame=null;
      clearSchematicPreview();
      renderSch();
      fitViewport('sch');
      showToast('已载入'+item.title+'，可继续编辑和练习','success');
    }
    function filter() {
      const q=search.value.trim().toLowerCase().replace(/\s/g,'');
      let count=0;
      for(const [i,item] of items.entries()){
        const found=(!kind||kind===item.kind)&&(!group.value||group.value===item.group)&&
          [item.title,item.keywords,item.note,item.group,item.id].join(' ').toLowerCase().replace(/\s/g,'').includes(q);
        grid.children[i].hidden=!found;
        if(found) count++;
      }
      $('count').textContent=count+' 个案例';
      $('empty').hidden=count>0;
      $('list').scrollTop=0;
    }
    function choose(value) {
      kind=value;
      filters.forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.kind===kind)));
      const names=new Set(items.filter(item=>!kind||item.kind===kind).map(item=>item.group));
      group.replaceChildren(new Option('全部分类',''),...[...names].map(name=>new Option(name,name)));
      filter();
    }
    if(!grid.children.length) {
      for(const item of items) {
        const card=document.createElement('button');
        card.type='button';card.className='example-card';card.dataset.example=item.id;
        card.setAttribute('aria-label','载入'+item.title);
        card.innerHTML='<span class="example-figure logic-board"></span><span class="example-name"><strong></strong><span aria-hidden="true">↗</span></span><span class="example-note"></span>';
        card.firstChild.append(thumbnail(draft(item)));
        card.querySelector('strong').textContent=item.title;
        card.lastChild.textContent=item.note;
        grid.append(card);
      }
    }
    grid.onclick=e=>{
      const id=e.target.closest('[data-example]')?.dataset.example;
      if(id) confirmLoad(items.find(item=>item.id===id));
    };
    filters.forEach(btn=>btn.onclick=()=>choose(btn.dataset.kind));
    search.oninput=group.onchange=filter;
    $('reset').onclick=()=>{search.value='';choose('');};
    $('replace').onclick=()=>load(pending);
    search.value='';
    choose('');
    dialog.showModal();
  }
  // Compare the task itself, so moving a gate keeps the title but rewiring
  // never attributes a student's modified circuit to the original example.
  let signatures;
  function identify(definition) {
    if(definition?.type!=='电路原理图'||!definition.components.length) return null;
    signatures??=new Map(items.map(item=>[JSON.stringify(PracticeLesson.schematicSource(draft(item))),item]));
    return signatures.get(JSON.stringify(definition));
  }
  return {items,draft,open,path,identify};
})();
