'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const piano = require('../app/pwm-piano');
const core = require('../app/practice-core');

function lesson() {
  return {type:'状态转换图',moore:true,registered:false,...piano.diagram(620,360)};
}

test('piano opens as an editable four-state Moore exercise with a blank template',()=>{
  const def=lesson(), model=core.fsm(def);
  assert.equal(piano.matches(def),true);
  assert.equal(def.presetKey,null);
  assert.deepEqual(model.inputs,['clk','rst','en']);
  assert.deepEqual(model.rows.map(r=>r.answers),[['01','1'],['10','1'],['11','1'],['00','0']]);
  assert.match(core.starter(model,def,'数据流'),/\/\* TODO \*\//);
  def.states[0].x+=10;
  assert.equal(piano.matches(def),true);
  def.states[0].output='0';
  assert.equal(piano.matches(def),false);
  const other=lesson();
  assert.equal(piano.matches(other),true);
  assert.equal(piano.matches({...other,registered:true}),false);
  other.transitions[3].to=2;
  assert.equal(piano.matches(other),false);
});

test('preview demonstrates 75% duty, while grading also tests disabled clocks',()=>{
  const model=core.fsm(lesson()), frames=piano.stimulus(16);
  assert.equal(model.predict(frames).map(v=>v.Y).join(''),'1111100111111001');
  assert.equal(model.samples().length,64);
  assert.ok(model.samples().some(v=>v.en===0 && v.clk && !v.rst));
  assert.ok(model.predict(frames.map(x=>({...x,en:0}))).every(x=>Number(x.Y)===1));
});

test('scope taps PWM and the capacitor, with one RC time constant per period',()=>{
  const components=[],wires=[];
  const pulse=piano.circuit((type,label,x,y,params)=>{
    const c={id:components.length+1,type,params,state:{analog:0}};
    components.push(c);
    return c;
  },(a,p,b,q,domain)=>{
    assert.equal(domain,'analog');
    wires.push({from:{compId:a.id,pinId:p},to:{compId:b.id,pinId:q}});
  });
  const [source,r,c,ground,scope]=components;
  assert.equal(source,pulse);
  assert.equal(pulse.params.duty,0.25);
  assert.equal(wires.length,7);
  assert.deepEqual(wires.filter(w=>w.to.compId===scope.id).map(w=>[w.from.compId,w.to.pinId]),
    [[pulse.id,'CH1'],[c.id,'CH2'],[ground.id,'GND']]);
  const step=dt=>piano.charge(c,dt,components,wires);
  pulse.state.analog=5;
  assert.ok(step(0.02));
  assert.ok(Math.abs(c.state.analog-5*(1-Math.exp(-1)))<1e-10);
  c.state.analog=0;
  r.params.R=2;
  step(0.02);
  assert.ok(Math.abs(c.state.analog-5*(1-Math.exp(-0.5)))<1e-10);
  r.params.R=1;
  for (const duty of [0.25,0.5,0.75]) {
    const samples=[];
    for (let i=0;i<400;i++) {
      pulse.state.analog=i%20<20*duty?5:0;
      step(0.001);
      samples.push(c.state.analog);
    }
    const last=samples.slice(-20);
    assert.ok(Math.abs(last.reduce((a,b)=>a+b)/20-5*duty)<1e-6);
    assert.ok(Math.max(...last)-Math.min(...last)<1.3);
  }
  // A disconnected source must not drive a scripted waveform.
  wires.shift();
  assert.equal(step(0.001),false);
});
