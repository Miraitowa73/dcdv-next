'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('../cloud-test/practice-core');
const { summary } = require('../cloud-test/practice-history');
const { compileDesign, simulateDesign } = require('../backend/verilog-backend');

function machine(moore = false, registered = false) {
  return { moore, registered,
    states: [{id:1,label:'S0',output:'00'}, {id:2,label:'S1',output:'10'}],
    transitions:[
      {from:1,to:1,label:'0/00'}, {from:1,to:2,label:'1/01'},
      {from:2,to:1,label:'0/10'}, {from:2,to:2,label:'1/11'}
    ] };
}

test('starters are based on the interface only and accept different correct implementations',async()=>{
  const m=core.logic('A & B','F'), other=core.logic('A | B','F');
  for(const [style,answer] of [['数据流','A & B'],['行为级','~(~A | ~B)'],['门级','and (F, A, B);']]) {
    const src=core.starter(m,{},style);
    assert.equal(src,core.starter(other,{},style));
    assert.match(src,/module custom_logic/);
    assert.match(src,/TODO/);
    const outcome=await compareCode(m,src.replace(core.blank,answer));
    assert.equal(outcome.status,'pass',outcome.message);
  }
  const unknown=core.starter({inputs:[],outputs:[]},{type:'文字描述'},'数据流');
  assert.ok(unknown.includes(core.blank));
  assert.doesNotMatch(unknown,/input wire|output wire/);
});

test('clocked templates preserve bus sizes and timing without giving state transitions or values',()=>{
  for(const registered of [true,false]) {
    const def={type:'状态转换图',...machine(false,registered)};
    const model=core.fsm(def);
    const src=core.starter(model,def,'数据流');
    assert.match(src,/posedge clk or posedge rst/);
    assert.ok(src.includes('output '+(registered?'reg':'wire')+' [1:0] Y'));
    assert.doesNotMatch(src,/S0|S1|1'b|2'b|<=/);
    const variant={...def,transitions:def.transitions.map(t=>({...t,to:3-t.to}))};
    assert.equal(src,core.starter(core.fsm(variant),variant,'数据流'));
  }
});

test('truth table uses one-bit precedence, staged feedback, blank and exact cell grading', () => {
  const model=core.logic('~A ^ B','Y');
  assert.deepEqual(model.rows.map(r=>r.answers[0]),['1','0','0','1']);
  assert.equal(core.expression('!(A + B) ^ (A & B)').evaluate({A:1,B:1}),1);
  assert.equal(core.expression('A ~^ B').evaluate({A:1,B:0}),0);
  assert.throws(()=>core.expression('(A | )'));
  assert.throws(()=>core.logic('Y & B','Y'));
  const levels={}, values={'0:0':'1','1:0':'1','2:0':'x'};
  const check=()=>core.grade(model,values,levels);
  const first=check();
  assert.deepEqual([first.correct,first.blank,first.wrong,first.passed],[1,1,2,false]);
  assert.equal(first.results['2:0'],'invalid');
  assert.match(first.errors['1:0'],/取反/);
  assert.equal(check().hints[0].level,2);
  Object.assign(values,{'1:0':'0','2:0':'0','3:0':'1'});
  assert.equal(check().passed,true);
});

test('next state and output have independent grades, ambiguous edges rejected', () => {
  const m=core.fsm(machine());
  const result=core.grade(m,{'1:0':'S1','1:1':'10'},{});
  assert.equal(result.results['1:0'],'ok');
  assert.equal(result.results['1:1'],'wrong');
  assert.equal(result.blank,6);
  const f=machine(); f.transitions.push({from:1,to:2,label:'din/00'});
  assert.throws(()=>core.fsm(f),/重叠/);
  f.transitions=f.transitions.slice(0,4).map(e=>({...e,label:e.label.split('/')[0]}));
  assert.equal(core.fsm(f).outputs[0].name,'state_out');
  assert.equal(core.grade(core.fsm(f),{},{}).total,4);
  const partial=machine();partial.transitions[0].label='0';
  const m2=core.fsm(partial);
  assert.equal(m2.rows[0].answers[1],null);
  assert.equal(m2.predict([{clk:0,rst:1,din:0}])[0].Y,null);
});

test('clock edge, async reset and Mealy vs Moore vs sampled outputs are distinct', () => {
  const frames=[[0,1,0],[0,0,1],[1,0,1],[0,0,0],[1,0,0],[0,1,0]].map(([clk,rst,din])=>({clk,rst,din}));
  const run=(moore,reg)=>core.fsm(machine(moore,reg)).predict(frames).map(x=>x.Y);
  assert.deepEqual(run(false,false),['00','01','11','10','00','00']);
  assert.deepEqual(run(true,false),['00','00','10','10','00','00']);
  assert.deepEqual(run(false,true),['00','00','01','01','10','00']);
  assert.deepEqual(run(true,true),['00','00','00','00','10','00']);
});

test('comparison preserves binary buses, X and Z, skips unknown reference and rejects missing data', () => {
  const m={outputs:[{name:'Y',width:4}]}, frames=[{},{},{},{},{}];
  const compare=values=>core.compare(m,frames,['1010','0000','0000','xxxx','0000'].map(Y=>({Y})),[{name:'Y',values}],10);
  const r=compare(['1010','xxxx','zzzz','0000','0000']);
  assert.equal(r.checked,4); assert.equal(r.status,'fail');
  assert.deepEqual(r.spans,[{name:'Y',start:1,end:3,want:'0000',got:'xxxx'}]);
  assert.equal(compare(['1010','0000','0000']).status,'error');
  assert.equal(compare(['1010',0,0,0,0]).status,'pass');
  assert.equal(core.compare({outputs:[{name:'X',width:1},{name:'Y',width:1}]},[{}],[{X:1,Y:'x'}],
    [{name:'X',values:[1]},{name:'Y',values:[0]}],10).status,'error');
});

test('Icarus flags syntax, width and direction, accepts equivalent student logic', async () => {
  const m=core.logic('A & B','Y');
  const src='module custom_logic(input A, B, output Y); assign Y = ~(~A | ~B); endmodule';
  const compile=code=>compileDesign({code,topModule:'custom_logic'});
  assert.equal((await compile(src.replace('~A','& &'))).ok,false);
  for(const header of ['output [1:0] Y','input Y']){
    const r=await compile(src.replace('output Y',header).replace('assign Y = ~(~A | ~B);',''));
    assert.equal(r.ok,true,r.compilerLog);
    assert.equal(core.checkPorts(m,r.ports).status,'fail');
  }
  assert.equal((await compareCode(m,src)).status,'pass');
  const wrong=await compareCode(m,src.replace('~(~A | ~B)','A'));
  assert.equal(wrong.status,'fail');
  assert.match(wrong.message,/20 ns/);
});

async function compareCode(m,code) {
  const frames=m.samples();
  const signals=m.inputs.map(name=>({name,kind:'in',radix:'bin',width:1,values:frames.map(x=>x[name])}));
  const r=await simulateDesign({code,signals,stepNs:10,topModule:'custom_logic'});
  assert.ok(r.ok,r.compilerLog||r.error);
  return core.compare(m,frames,m.predict(frames),r.outputs,10);
}

test('Icarus reference HDL agrees with independent truth and temporal models for all three styles', async () => {
  const models=[core.logic('~A ^ (B & C)','F'),core.fsm(machine()),core.fsm(machine(true)),core.fsm(machine(false,true)),core.fsm(machine(true,true))];
  for(const m of models) for(const style of ['行为级','门级','数据流']) {
    const r=await compareCode(m,m.code(style));
    assert.equal(r.status,'pass',style+' '+m.note+' '+r.message);
  }
  const m=models[1];
  const wrongReset=m.code('门级').replace('posedge rst','negedge rst').replace('if (rst)','if (!rst)');
  assert.equal((await compareCode(m,wrongReset)).status,'fail');
  assert.equal((await compareCode(m,models[3].code('门级'))).status,'fail');
});

test('A1–A5, A8 teacher classification keeps reference, edit, error and successful checks separate', () => {
  const event=(kind,extra={})=>({kind,area:'code',at:'2026-01-01',...extra});
  const submit=event('submit',{submission:'1',code:'a'});
  const pass=event('result',{submission:'1',status:'pass'});
  const ref=event('reference');
  const code=events=>summary(events,'code');
  assert.equal(code([submit,pass,ref]).label,'独立通过 · 通过后查看');
  const corrected=code([1,2,3].flatMap(i=>[event('submit',{submission:i,code:i===3?'b':'a'}),
    event('result',{submission:i,status:i===3?'pass':'fail'}),event('hint',{hints:i===2?[{}]:[]})]));
  assert.deepEqual([corrected.label,corrected.edits,corrected.failed,corrected.hints],['自主纠错通过',1,2,1]);
  assert.equal(code([ref,submit,pass]).label,'直接查看 · 参考后通过');
  assert.equal(code([event('edit'),ref,submit,pass]).label,'尝试后查看 · 参考后通过');
  assert.equal(code([submit,ref,pass]).label,'提交后、结果返回前查看 · 已通过');
  assert.equal(code([event('row',{area:'table'}),event('compare',{area:'wave'}),submit,pass]).label,'独立通过');
  assert.equal(summary([submit,pass],'code',true).label,'记录不完整');
  assert.equal(summary([pass],'code').label,'记录不完整');
  const fault=code([event('submit',{submission:'2'}),event('result',{submission:'2',status:'error'}),submit,pass]);
  assert.equal(fault.failed,0); assert.equal(fault.label,'独立通过');
  assert.notEqual(code([submit,event('result',{status:'compiled',submission:'1'})]).label,'独立通过');
});

test('A6 offline reload and a late callback retain ownership, class and original order', async () => {
  const requests=[], label={classList:{toggle(){}}};
  const storage=Object.create({getItem(k){return this[k]},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}});
  let online=false;
  function create() {
    const window={addEventListener(){},DcdvAuth:{async request(path,{data}){
      if(!online) throw Error('offline');
      if(data.event)requests.push([data.classId,data.event.kind,data.event.seq]);
      return {id:'stored'};
    }}};
    vm.runInNewContext(fs.readFileSync(require.resolve('../cloud-test/practice-log'),'utf8'),
      {window,localStorage:storage,TextEncoder,structuredClone,document:{getElementById:()=>label},crypto:{randomUUID},setTimeout(){},clearTimeout(){}});
    return window.PracticeLog;
  }
  const log=create();log.connect('student','A');
  const ctx=log.start('题目',{type:'逻辑表达式'});
  log.record('code','edit','填写');
  log.record('code','edit','填写');
  log.connect('student','B');log.start('题目',{type:'逻辑表达式'});
  log.record('code','reference','查看');log.record('code','result','迟到的结果',{},ctx);
  await new Promise(r=>setImmediate(r));
  assert.equal(Object.keys(storage).length,5);
  online=true;
  const restored=create();restored.connect('someone-else','A');
  await new Promise(r=>setImmediate(r));assert.equal(requests.length,0);
  restored.connect('student','B');
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(requests,[['A','begin',1],['A','edit',2],['B','begin',1],['B','reference',2],['A','result',3]]);
  assert.equal(Object.keys(storage).length,0);
  online=false;
  restored.start('',{type:'文字描述'});
  restored.record('code','reference','查看',{code:'x'.repeat(270000)});
  assert.equal(Object.keys(storage).length,2);
  const short=Object.values(storage).map(v=>JSON.parse(v)).find(job=>job.event.kind==='reference');
  assert.ok(short.event.omitted);
  assert.equal(short.title,'文字描述');
});
