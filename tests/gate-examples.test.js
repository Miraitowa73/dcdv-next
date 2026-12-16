const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '..', 'app', name), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'DCDV.html'), 'utf8');
function fixture() {
  const schState = {components:[],wires:[]};
  const context = vm.createContext({schState,activeDefineModeName:'电路原理图'});
  const names = ['getGateSpec','getGateInputCount','isVariableInputGate','getCounterBitWidth','getCounterModulus',
    'compressOrthoPoints','getSchWireObstacles','segmentIntersectsRect','orthPathOverlapCount','evaluateVariableInputGate',
    'solveSchematic','buildSchNetMap','generateSchStructuralVerilog','getPinPoint','isValidSignalName'];
  const base = html.slice(html.indexOf('        const baseGateSpecs ='),html.indexOf('        function getGateSpec'));
  const funcs = names.map(name=>html.match(new RegExp('^        function '+name+'\\([^]*?^        }','m'))[0]);
  const reserved = html.match(/const verilogReservedWords = new Set\([^]*?\);/)[0];
  vm.runInContext([base,reserved,...funcs,...['practice-core.js','practice-lesson.js','gate-examples.js'].map(source),
    'this.examples=GateExamples;this.lesson=PracticeLesson;this.core=PracticeCore;'].join('\n'),context);
  context.load = id => Object.assign(schState,context.examples.draft(context.examples.items.find(item=>item.id===id)));
  return context;
}

test('catalogue drafts are independent editable circuits with legal connections and clear wire lanes',()=>{
  const c=fixture();
  assert.equal(c.examples.items.length,35);
  assert.equal(new Set(c.examples.items.map(item=>item.id)).size,35);
  for(const item of c.examples.items) {
    const {components,wires}=c.load(item.id);
    assert.equal(c.examples.identify(c.lesson.source())?.id,item.id);
    const model=c.lesson.build(c.lesson.source());
    assert.ok(model.rows.length && model.outputs.length,item.id);
    assert.ok(model.rows.every(row=>row.answers.every(v=>/^[01]+$/.test(v))),item.id);
    assert.ok(c.generateSchStructuralVerilog().includes('module custom_logic'),item.id);
    const lanes=[];
    for(const w of wires){
      const {a,b}=w.route;
      const points=c.examples.path(w,a,b,c.getSchWireObstacles([w.from.compId,w.to.compId]));
      assert.ok(points,item.id+' blocked wire '+w.id);
      assert.equal(c.examples.path(w,{x:a.x+1,y:a.y},b),null,'moving a gate releases planned lanes');
      const driver=w.from.compId+'_'+w.from.pinId;
      for(let i=1;i<points.length;i++){
        const p=points[i-1],q=points[i];
        assert.ok(p.x===q.x||p.y===q.y,item.id);
        const fixed=p.x===q.x?'x':'y',vary=fixed==='x'?'y':'x';
        const lo=Math.min(p[vary],q[vary]),hi=Math.max(p[vary],q[vary]);
        assert.ok(!lanes.some(l=>l.driver!==driver&&l.fixed===fixed&&l.pos===p[fixed]&&Math.min(l.hi,hi)>Math.max(l.lo,lo)),item.id+' overlapping signals');
        lanes.push({driver,fixed,pos:p[fixed],lo,hi});
      }
    }
    components[0].x+=5;
    assert.equal(c.examples.identify(c.lesson.source())?.id,item.id);
    components[0].label='edited';
    assert.ok(!c.examples.identify(c.lesson.source()));
    assert.notEqual(c.examples.draft(item).components[0].label,'edited');
  }
});

test('adder, subtractor, multiplier and carry lookahead agree with arithmetic',()=>{
  const c=fixture(), calc=env=>c.solveSchematic(env).outVals;
  for(const id of ['half-adder','full-adder','half-subtractor','full-subtractor']){
    c.load(id);
    for(const {A,B,C} of c.core.vectors(['A','B','C'])){
      const transfer=id.startsWith('half')?0:C;
      const out=calc({A,B,Ci:C,Bi:C});
      if(id.endsWith('adder')) assert.equal(out.S+2*out.Co,A+B+transfer,id);
      else assert.equal(out.D-2*out.Bo,A-B-transfer,id);
    }
  }
  for(const id of ['ripple','cla','multiply']) {
    c.load(id);
    for(let a=0;a<4;a++) for(let b=0;b<4;b++) for(let Ci=0;Ci<2;Ci++){
      const out=calc({A0:a&1,A1:a>>1,B0:b&1,B1:b>>1,Ci});
      if(id==='multiply') assert.equal(out.P0+2*out.P1+4*out.P2+8*out.P3,a*b);
      else assert.equal(out.S0+2*out.S1+4*out.Co,a+b+Ci,id);
    }
  }
});

test('selection, priority, display, ALU and parity follow the stated conventions',()=>{
  const c=fixture();
  for(const id of ['compare','alu','priority','encoder','mux2','mux4','mux8','demux','decoder','segments','parity','parity-check']){
    c.load(id);
    const names=c.lesson.build(c.lesson.source()).inputs;
    for(const env of c.core.vectors(names)){
      const {A,B,C,P,S,D}=env, out=c.solveSchematic(env).outVals;
      const bus=(obj,prefix,n)=>Array.from({length:n},(_,i)=>(obj[prefix+i]||0)<<i).reduce((a,b)=>a+b,0);
      const index=bus(env,'S',3);
      switch(id){
        case 'alu':
          assert.equal(out.F,[A&B,A|B,1-A,A^B,A^B,A^B,0,0][index]);
          assert.equal(out.C,index===4?A&B:index===5?(1-A)&B:0);
          break;
        case 'compare': assert.equal(out.GT*4+out.EQ*2+out.LT,A>B?4:A===B?2:1); break;
        case 'mux2': case 'mux4': case 'mux8': assert.equal(out.Y,env['D'+(S??index)]);break;
        case 'demux': assert.equal(bus(out,'Y',4),D<<index);break;
        case 'decoder': assert.equal(bus(out,'Y',8),1<<bus(env,'A',3));break;
        case 'encoder': case 'priority': {
          const value=bus(env,'D',4);
          assert.equal(out.V,Number(value>0));
          if(id==='priority'||!(value&(value-1))) assert.equal(bus(out,'Y',2),value?Math.floor(Math.log2(value)):0);
          break;
        }
        case 'segments': {
          const display=[...'gfedcba'].reduce((v,letter)=>2*v+out[letter],0);
          assert.equal(display,[63,6,91,79,102,109,125,7,127,111][bus(env,'B',4)]??0);
          break;
        }
        case 'parity': assert.equal(out.Pe,A^B^C);assert.equal(out.Po,1^out.Pe);break;
        case 'parity-check': assert.equal(out.Err,A^B^C^P);break;
      }
    }
  }
});

test('level, address, active edge, feedback, wrap and full-cycle pulse behaviour',()=>{
  const c=fixture();
  for(const id of ['sr','dlatch','sram','dff','jkff','tff','register','shift','counter','decade','divide','fsm']) {
    c.load(id);
    let state={};
    function step(env) {
      state=c.solveSchematic(env,state).nextStates;
      return c.solveSchematic(env,state).outVals;
    }
    function tick(env) {step({...env,CLK:0});return step({...env,CLK:1});}
    if(id==='sram') {
      step({A:1,WE:1,D:1});step({A:0,WE:1,D:0});
      assert.equal(step({A:1}).Q,1);assert.equal(step({A:0}).Q,0);
    }
    if(id==='sr'||id==='dlatch'){
      assert.equal(step({S:1,D:1,G:1}).Q,1);
      assert.equal(step({}).Q,1);
      assert.equal(step({S:1,R:1,G:1,D:0}).Q,0);
    }
    if(id==='dff'||id==='register'){
      const q=id==='register'?'Q7':'Q';
      assert.equal(tick({D:1,D7:1})[q],1);assert.equal(step({CLK:1})[q],1);assert.equal(tick({})[q],0);
    }
    if(id==='jkff'||id==='tff'){
      for(let i=0;i<4;i++)assert.equal(tick({J:1,K:1,T:1}).Q,(i+1)%2);
      if(id==='jkff'){assert.equal(tick({J:1}).Q,1);assert.equal(tick({}).Q,1);assert.equal(tick({K:1}).Q,0);}
    }
    if(id==='shift')for(let i=0;i<4;i++)assert.equal(tick({SI:i===0?1:0})['Q'+i],1);
    if(id==='counter'||id==='decade'){
      for(let n=1;n<=21;n++){
        const out=tick({EN:1});
        assert.equal(out.Q0+2*out.Q1+4*out.Q2+8*(out.Q3||0),n%(id==='decade'?10:8));
      }
      assert.equal(step({RST:1}).Q0,0);
    }
    if(id==='divide') for(let n=1;n<=12;n++){
      const high=tick({}).Q;
      assert.equal(high,Number(n%4===0));assert.equal(step({CLK:0}).Q,high);
    }
    if(id==='fsm'){
      assert.equal(step({X:1,CLK:0}).Hit,1);assert.equal(step({X:1,CLK:1}).Hit,0);
    }
  }
});

test('wide worksheets cover all MUX addresses and grade register bytes high bit first',()=>{
  const c=fixture();
  c.load('mux8');
  const mux=c.lesson.build(c.lesson.source());
  assert.equal(mux.samples().length,2048);
  assert.equal(new Set(mux.rows.map(r=>r.given[0])).size,8);
  for(const row of mux.rows) assert.equal(row.answers[0],row.given[1][7-parseInt(row.given[0],2)]);
  for(const id of ['register','register32']){
    c.load(id);
    const model=c.lesson.build(c.lesson.source());
    const bytes=id==='register'?1:4;
    assert.equal(model.rows.length,bytes*12);
    for(const row of model.rows){
      const [,clk,data,q]=row.given;
      assert.deepEqual([...row.answers],[clk?data:q,q]);
      assert.equal(q.length,8);
    }
    for(let i=0;i<bytes*8;i++)assert.ok(model.samples().some(f=>f.CLK===1&&f['D'+i]===1));
  }
});

test('controller examples advance only on the intended events',()=>{
  const c=fixture();
  c.load('vending');
  let memory={};
  for(const [Coin,Bal,Vend] of [[1,0,0],[0,1,0],[1,1,1],[0,0,0]]){
    const {outVals,nextStates}=c.solveSchematic({CLK:0,Coin},memory);
    assert.deepEqual({...outVals},{Bal,Vend});
    memory=c.solveSchematic({CLK:1,Coin},nextStates).nextStates;
  }
  for(const id of ['traffic','cpu']){
    c.load(id);
    let state={};
    const phases=id==='traffic'?['MG SR','MY SR','MR SG','MR SY']:['IF','ID','EX','WB'];
    for(let i=0;i<9;i++){
      const {outVals,nextStates}=c.solveSchematic({CLK:0,Run:1},state);
      assert.equal(Object.keys(outVals).filter(k=>outVals[k]).sort().join(' '),phases[i%4]);
      state=c.solveSchematic({CLK:1,Run:1},nextStates).nextStates;
    }
  }
});

test('mixed examples have clear orthogonal paths, direct clocks, separated lamp lanes and editable taps',()=>{
  const ctx=fixture();
  Object.assign(ctx,{mixedState:{sim:{}},compiledDesign:{compileOk:false},document:{getElementById:()=>({value:''})}});
  const builders=['buildRunningLedMixedDemo','buildTrafficLightMixedDemo','buildSimpleVoltmeterMixedDemo','buildDdsSignalGeneratorMixedDemo'];
  const names=[...builders,'getMixedPins','getMixedSpec','getMixedChannelCount','isMixedPassiveType','getMixedPassiveRotation',
    'isMixedPassiveVertical','rotateMixedPinPosition','getMixedPinPosition','createMixedComponentDirect','getMixedPresetConfig',
    'connectMixedPins','materializeMixedWireGeometry','normalizeMixedRoutePoint','extractMixedWireVia','getMixedRenderedWirePoints',
    'getMixedWireObstacles','routeAnchorsOrthogonally','chooseOrthoPoints','orthPathLength','buildFpgaPinsFromProject',
    'defaultMixedState','defaultMixedParams','getTrafficLightFpgaPins','getDdsSignalGeneratorFpgaPins','getDdsDaTapLaneX',
    'getSimpleVoltmeterFpgaPins','generateDdsSignalGeneratorPresetHdl','generateSimpleVoltmeterPresetHdl',
    'buildRunningLedSchematicDemo','createSchematicComponent','connectSchematicPins'];
  const base=html.slice(html.indexOf('        const mixedSpecs ='),html.indexOf('        function getMixedChannelCount'));
  const functions=names.map(name=>html.match(new RegExp('^        function '+name+'\\([^]*?^        }','m'))[0]);
  vm.runInContext([base,...functions].join('\n'),ctx);
  ctx.buildRunningLedSchematicDemo();
  for(const build of builders) {
    ctx[build]();
    const laneSets={};
    for(const w of ctx.mixedState.wires){
      const a=ctx.getMixedPinPosition(w.from.compId,w.from.pinId);
      const b=ctx.getMixedPinPosition(w.to.compId,w.to.pinId);
      const pts=ctx.getMixedRenderedWirePoints(w,a,b);
      const obstacles=ctx.getMixedWireObstacles([w.from.compId,w.to.compId]);
      assert.equal(ctx.orthPathOverlapCount(pts,obstacles),0,build+' '+w.id);
      assert.ok(pts.every((p,i)=>!i||p.x===pts[i-1].x||p.y===pts[i-1].y));
      if(w.from.pinId==='CLK') assert.equal(pts.length,2);
      if(w.route?.type==='trafficSignalFanout'||w.route?.type==='ledFanout'){
        assert.equal(pts.length,4);
        const group=w.route.group||Math.floor(w.route.index/4);
        const lanes=laneSets[group]??=new Set();
        assert.ok(!lanes.has(pts[1].x));
        lanes.add(pts[1].x);
        w.via.forEach(p=>p.x-=9);
        assert.equal(ctx.getMixedRenderedWirePoints(w,a,b)[1].x,pts[1].x-9);
      }
    }
  }
});
