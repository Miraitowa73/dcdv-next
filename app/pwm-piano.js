'use strict';
// The editable diagram and the slow, standalone scope experiment share a lesson,
// not a simulated connection to the student's HDL.
const PwmPiano = (() => {
  const title = 'PWM 电子琴 · 四拍状态机';
  const note = '从 00 出发，沿 en 箭头走一圈。哪一拍 Y 变低？写完代码后，用波形验证占空比。';
  const states = ['00','01','10','11'].map((label,i)=>({id:i+1,label,output:i===3?'0':'1'}));
  const transitions = states.map(({id})=>({id,from:id,to:id%4+1,label:'en'}));

  function diagram(width,height) {
    const cx=width/2, cy=(height-44)/2;
    const dx=Math.min(176,width*0.26), dy=Math.min(114,cy*0.55);
    return {
      presetKey:null, idSeed:4, transSeed:4, selectedState:null, selectedTrans:null, pendingStart:null, dragObj:null,
      states:states.map((s,i)=>({...s,x:cx+([0,3].includes(i)?-dx:dx),y:cy+(i<2?-dy:dy)})),
      transitions:transitions.map(t=>({...t}))
    };
  }

  // Identify by function, so moving a circle or restoring a draft keeps the
  // lesson, but editing an output or an edge returns to regular FSM practice.
  function matches(def) {
    return def.type==='状态转换图' && !def.preset && def.moore && !def.registered &&
      def.states.length===4 && def.transitions.length===4 &&
      states.every(({id,label,output},i)=>def.states[i].id===id && def.states[i].label===label && def.states[i].output===output) &&
      transitions.every(({from,to,label})=>def.transitions.some(t=>t.from===from && t.to===to && t.label===label));
  }

  // Only for the waveform editor. Grading still exercises reset, enable and hold.
  function stimulus(steps) {
    return Array.from({length:steps},(_,i)=>({clk:i%2,rst:i===0?1:0,en:1}));
  }

  function circuit(create,connect) {
    const pulse=create('VPULSE','PWM',100,212,{v1:0,v2:5,period:0.02,duty:0.25});
    const r=create('RES','R',280,200,{R:1});
    const c=create('CAP','C',390,231,{C:0.02,v0:0,rotation:90});
    const gnd=create('GND','GND',390,308,{});
    const scope=create('OSC','示波器',542,194.72,{channels:2});
    connect(pulse,'+',r,'A','analog');
    connect(r,'B',c,'A','analog');
    connect(c,'B',gnd,'G','analog');
    connect(pulse,'-',gnd,'G','analog',[{x:180,y:224},{x:180,y:290}]);
    connect(pulse,'+',scope,'CH1','analog',[{x:180,y:200},{x:180,y:152},{x:452,y:152},{x:452,y:183.68}]);
    connect(c,'A',scope,'CH2','analog');
    connect(gnd,'G',scope,'GND','analog',[{x:452,y:290},{x:452,y:222.08}]);
    return pulse;
  }

  // For the simple, grounded series-R/shunt-C network only. A resistor's
  // voltage drop is not the source voltage. Follow the wires back to Vin.
  function charge(cap,dt,components,wires) {
    function neighbor(comp,pin,type,otherPin) {
      for(const wire of wires) {
        const {from,to}=wire;
        const end=from.compId===comp.id && from.pinId===pin ? to :
          to.compId===comp.id && to.pinId===pin ? from : null;
        if(end?.pinId!==otherPin) continue;
        const found=components.find(c=>c.id===end.compId && c.type===type);
        if(found) return found;
      }
    }
    const r=neighbor(cap,'A','RES','B'), ground=neighbor(cap,'B','GND','G');
    const pulse=r && neighbor(r,'A','VPULSE','+');
    if(!pulse || !ground || neighbor(pulse,'-','GND','G')!==ground) return false;
    const tau=r.params.R*cap.params.C;
    if(!(tau>0)) return false;
    cap.state.analog+= (pulse.state.analog-cap.state.analog)*(-Math.expm1(-dt/tau));
    return true;
  }

  return {title,note,diagram,matches,stimulus,circuit,charge};
})();
if(typeof module!=='undefined') module.exports=PwmPiano;
