'use strict';

// Read-only expression diagrams and editable schematics share this geometry.
// The existing component specification owns the pin locations and hit targets.
const LogicDrawing = (() => {
  const types = { '~':'NOT', '&':'AND', '|':'OR', '^':'XOR', '~^':'XNOR' };
  const ns = 'http://www.w3.org/2000/svg';
  function node(name, props, label) {
    const el = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
    if (label != null) el.textContent = label;
    return el;
  }

  // Trim at most half of each segment so adjacent arcs never run backwards.
  function wire(points) {
    if (!points.length) return '';
    const first = points[0], last = points[points.length-1];
    let d = 'M '+first.x+' '+first.y;
    for (let i=1; i<points.length-1; i++) {
      const a = points[i-1], b = points[i], c = points[i+1];
      const dx = a.x-b.x, dy = a.y-b.y, ex = c.x-b.x, ey = c.y-b.y;
      if (dx*ey === dy*ex) {
        d += ' L '+b.x+' '+b.y;
        continue;
      }
      const m = Math.hypot(dx,dy), n = Math.hypot(ex,ey);
      const r = Math.min(7, m/2, n/2);
      d += ' L '+(b.x+dx*r/m)+' '+(b.y+dy*r/m);
      d += ' Q '+b.x+' '+b.y+' '+(b.x+ex*r/n)+' '+(b.y+ey*r/n);
    }
    return d+' L '+last.x+' '+last.y;
  }

  function symbol(type, spec) {
    const { w, h, pins } = spec;
    const svg = node('svg', {class:'logic-symbol',viewBox:'0 0 '+w+' '+h,width:w,height:h,'aria-hidden':true});
    const inv = type==='NOT' || type==='XNOR';
    const xor = type==='XOR' || type==='XNOR';
    const curved = type==='OR' || xor;
    const mid = h/2, left = xor ? 14 : 10, right = w-(inv ? 21 : 11);
    const top = 2, bottom = h-2;
    let path;
    if (type==='NOT') {
      path = 'M10 3 L'+right+' '+mid+' L10 '+(h-3)+' Z';
    } else if (type==='AND') {
      path = 'M10 2 H30 A19 '+(mid-2)+' 0 0 1 30 '+bottom+' H10 Z';
    } else {
      path = 'M'+left+' 2 Q'+(left+13)+' '+mid+' '+left+' '+bottom+
        ' Q'+(right-14)+' '+bottom+' '+right+' '+mid+' Q'+(right-14)+' 2 '+left+' 2 Z';
    }
    for (const pin of pins) {
      const y = pin.y*h, t = (y-top)/(bottom-top);
      // For a quadratic with evenly spaced y coordinates, t is linear in y.
      const face = left+(curved ? 26*t*(1-t) : 0);
      const x = pin.dir==='in' ? face : right+(inv ? 8 : 0);
      svg.append(node('path', {class:'gate-lead',d:'M'+(pin.x*w)+' '+y+' H'+x}));
    }
    svg.append(node('path', {class:'gate-body',d:path}));
    if (xor) svg.append(node('path', {class:'gate-arc',d:'M8 2 Q21 '+mid+' 8 '+bottom}));
    if (inv) svg.append(node('circle', {class:'gate-inverter',cx:right+4,cy:mid,r:4}));
    return svg;
  }

  function preview(value) {
    const board = document.getElementById('gate-preview');
    board.replaceChildren();
    if (!value.trim()) {
      board.textContent = '输入逻辑表达式后，这里会显示逻辑门图。';
      return;
    }
    const {expression, outputName} = parseLogicExpressionInput(value);
    let tree;
    try {
      if (/=\s*$/.test(normalizeLogicExpressionText(value))) throw new Error();
      tree = PracticeCore.expression(expression);
    } catch {
      board.textContent = '请补全表达式，检查括号与运算符。';
      return;
    }
    if (tree.names.includes(outputName)) {
      board.textContent = '输出不能同时作为输入，请修改等号左侧的名称。';
      return;
    }
    let lanes = 0, longest = outputName.length;
    function place(part) {
      if (!part.op) {
        const label = String(part.name ?? part.literal);
        longest = Math.max(longest,label.length);
        return {label,level:0,y:30+52*lanes++};
      }
      const a = place(part.a), b = part.b ? place(part.b) : null;
      return {type:types[part.op],a,b,level:1+Math.max(a.level,b?.level||0),y:b?(a.y+b.y)/2:a.y};
    }
    const root = place(tree.root);
    if (root.level>16 || lanes>24 || longest>40) {
      board.textContent = '电路较大，当前仅显示公式。可分段输入查看门图。';
      return;
    }
    const pw = Math.max(34,14+longest*8.6), out = pw+root.level*84+58;
    const width = out+pw+10, height = lanes*52+8;
    const svg = node('svg',{class:'logic-tree',role:'img','aria-label':outputName+' 的逻辑门连接图',
      viewBox:'0 0 '+width+' '+height, width, height});
    svg.style.setProperty('--diagram-width',width+'px');
    svg.style.setProperty('--diagram-height',height+'px');
    function port(x,y,label,output=false) {
      svg.append(node('rect',{x,y:y-12,rx:6,width:pw,height:24,class:output?'port-out':'port-in'}));
      svg.append(node('text',{x:x+pw/2,y:y+4.5,class:output?'label-out':'label-in'},label));
    }
    function connect(start,x,y) {
      const turn = x-Math.min(16,(x-start.x)/2);
      const pts = start.y===y ? [start,{x,y}] : [start,{x:turn,y:start.y},{x:turn,y},{x,y}];
      svg.append(node('path',{class:'preview-wire',d:wire(pts)}));
    }
    const dot = (x,y)=>svg.append(node('circle',{class:'port-dot',cx:x,cy:y,r:2.8}));
    function draw(n) {
      const y = n.y;
      if (!n.type) {
        port(7,y,n.label);
        dot(7+pw,y);
        return {x:7+pw,y};
      }
      const spec = getGateSpec({type:n.type});
      const x = pw+84*n.level-53;
      const inputs = spec.pins.filter(p=>p.dir==='in');
      [n.a,n.b].filter(Boolean).forEach((child,i)=>{
        connect(draw(child),x,y+(inputs[i].y-.5)*spec.h);
      });
      const gate = symbol(n.type,spec);
      gate.setAttribute('x',x);
      gate.setAttribute('y',y-spec.h/2);
      svg.append(gate);
      if (n.type!=='NOT' && n.type!=='XNOR') dot(x+spec.w-11,y);
      return {x:x+spec.w,y};
    }
    connect(draw(root),out,root.y);
    port(out,root.y,outputName,true);
    board.append(svg);
  }
  // A dot denotes an actual split of one driver. Wires that just cross get
  // a small gap from the under-stroke, never a junction.
  function junctions(svg,tracks,color,radius) {
    const seen=new Set(), sources=new Map();
    for(const {from,points} of tracks) {
      const key=from.compId+'_'+from.pinId;
      if(!sources.has(key)) sources.set(key,[]);
      const peers=sources.get(key);
      for(const other of peers) {
        let i=1;
        while(i<points.length&&i<other.length&&points[i].x===other[i].x&&points[i].y===other[i].y) i++;
        if(i===points.length||i===other.length) continue;
        const a=points[i-1], b=points[i], c=other[i];
        const sameRay=(b.x-a.x)*(c.x-a.x)>0||(b.y-a.y)*(c.y-a.y)>0;
        if(!sameRay&&i===1) continue;
        const p=!sameRay?a:Math.hypot(b.x-a.x,b.y-a.y)<Math.hypot(c.x-a.x,c.y-a.y)?b:c;
        const point=p.x+','+p.y;
        if(seen.has(point)) continue;
        seen.add(point);
        svg.append(node('circle',{cx:p.x,cy:p.y,r:radius,fill:color,'pointer-events':'none'}));
      }
      peers.push(points);
    }
  }

  function underlay(path,width) {
    return node('path',{d:path,stroke:'#041020','stroke-width':width,fill:'none','stroke-linejoin':'round','pointer-events':'none'});
  }

  return {node,symbol,wire,preview,junctions,underlay};
})();
