'use strict'
const $=id=>document.getElementById(id),canvas=$('scene'),g=canvas.getContext('webgl2',{antialias:true}),plot=$('plot'),ctx=plot.getContext('2d')
if(!g){$('msg').textContent='WebGL 2 unavailable. Enable graphics acceleration in Chrome.';throw Error('WebGL')}
const prog=g.createProgram()
for(let [kind,src] of [[g.VERTEX_SHADER,'attribute vec3 pos,col,edge; uniform mat4 m; uniform vec4 widths; uniform mat4 toWorld; uniform vec3 head; varying vec3 c; void main(){c=col;vec3 p=pos;if(dot(edge,edge)>0.0){float d=length((toWorld*vec4(pos,1.)).xyz-head);float ratio=widths.z>0.0?d*widths.z:1.0;float scale=mix(1.0,clamp(pow(max(.01,ratio*widths.y),.65),widths.w,1.65),step(0.0,widths.y));p+=edge*widths.x*scale;}gl_Position=m*vec4(p,1.);}'],[g.FRAGMENT_SHADER,'precision mediump float; varying vec3 c;uniform float opacity; uniform bool panel; uniform sampler2D hud; uniform float chartCursor; void main(){float haze=smoothstep(36.0,150.0,1.0/gl_FragCoord.w);gl_FragColor=panel?texture2D(hud,c.xy):vec4(mix(c,vec3(.025,.046,.075),haze),opacity);if(panel&&chartCursor>0.0&&abs(c.x-chartCursor)<.0016&&c.y>.2&&c.y<.87)gl_FragColor=vec4(1.0);}']]){
 let sh=g.createShader(kind);g.shaderSource(sh,src);g.compileShader(sh);if(!g.getShaderParameter(sh,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(sh));g.attachShader(prog,sh)}
g.linkProgram(prog);g.useProgram(prog);g.enable(g.DEPTH_TEST);g.depthFunc(g.LEQUAL)
const uniform=g.getUniformLocation(prog,'m'),opacity=g.getUniformLocation(prog,'opacity'),buffers=Array.from({length:9},()=>g.createBuffer()),counts=[]
function upload(i,v){g.bindBuffer(g.ARRAY_BUFFER,buffers[i]);g.bufferData(g.ARRAY_BUFFER,new Float32Array(v),i===1?g.DYNAMIC_DRAW:g.STATIC_DRAW);counts[i]=v.length/6}
const traceBuffer=g.createBuffer(),edgeLocation=g.getAttribLocation(prog,'edge')
const widthUniform=g.getUniformLocation(prog,'widths'),worldUniform=g.getUniformLocation(prog,'toWorld'),headUniform=g.getUniformLocation(prog,'head')
let headPosition=[0,0,0],traceEdges=[],worldMatrix
function drawBuffer(i,start=0,count=counts[i]){
 g.bindBuffer(g.ARRAY_BUFFER,buffers[i])
 ;['pos','col'].forEach((k,j)=>{let l=g.getAttribLocation(prog,k);g.enableVertexAttribArray(l);g.vertexAttribPointer(l,3,g.FLOAT,false,24,12*j)})
 if(i===0){
  g.bindBuffer(g.ARRAY_BUFFER,traceBuffer);g.enableVertexAttribArray(edgeLocation)
  g.vertexAttribPointer(edgeLocation,3,g.FLOAT,false,0,0)
 }else{g.disableVertexAttribArray(edgeLocation);g.vertexAttrib3f(edgeLocation,0,0,0)}
 g.drawArrays(g.TRIANGLES,start,count)
}
function draw(matrix){g.uniformMatrix4fv(uniform,false,matrix)
 g.uniform4f(widthUniform,style.lineWidth/100,style.overview?(chase?1:1/zoom):-1,chase?1/10:xr?1/.9:0,chase?.45:.24)
 g.uniformMatrix4fv(worldUniform,false,xr||chase?worldMatrix:matrix)
 g.uniform3fv(headUniform,xr?headPosition:[0,0,0])
 g.uniform1f(opacity,1);drawBuffer(0)
 // Sort the models per eye. A depth-only pass prevents the hidden wheel
 // and interior surfaces of a single car from accumulating opacity.
 const depth=({x,y,z})=>(matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14])/(matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15])
 g.blendFuncSeparate(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA,g.ONE,g.ONE_MINUS_SRC_ALPHA)
 g.uniform1f(opacity,style.carOpacity/100)
 for(const car of carRanges.sort((a,b)=>depth(b)-depth(a))){
  g.colorMask(false,false,false,false);drawBuffer(1,car.start,car.count)
  g.colorMask(true,true,true,true);g.enable(g.BLEND)
  drawBuffer(1,car.start,car.count);g.disable(g.BLEND)
 }
 if(!counts[2])return
 // Draw the translucent fill last, keeping opaque edges and markers in the depth buffer.
 g.enable(g.BLEND);g.depthMask(false)
 g.blendFuncSeparate(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA,g.ONE,g.ONE_MINUS_SRC_ALPHA)
 g.uniform1f(opacity,(isRibbon($('mode').selectedIndex)?style.ribbonOpacity:style.wall)/100);drawBuffer(2)
 g.depthMask(true);g.disable(g.BLEND)
}
const mint=[.35,.98,.82],gold=[1,.66,.29],white=[1,1,1],red=[1,.26,.32],blue=[.36,.66,1]
let laps,t=0,end,playing=false,yaw=1.29,pitch=.88,zoom=1,panX=0,panZ=0,follow=false,cx,cy,cz,size,raw=[],xr,space,anchor,prev=0
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mul=(a,b)=>Array.from({length:16},(_,i)=>[0,1,2,3].reduce((s,k)=>s+a[i%4+k*4]*b[k+4*(i>>2)],0))
function tri(a,b,c,color){raw.push(...a,...color,...b,...color,...c,...color)}
function quad(a,b,c,d,k){tri(a,b,c,k);tri(a,c,d,k)}
const elevation=$('elevation'),presets=[1,2,3,5,10]
let scaleIndex=2,verticalScale=1,lowY=0,rangeY=0,badgeUntil=0,originalLaps
// Short-lived stereo readout, in metres relative to the headset.
function showScale(){
 const glyphs={'0':[7,5,5,5,7],'1':[2,6,2,2,7],'2':[7,1,7,4,7],'3':[7,1,7,1,7],'5':[7,4,7,1,7],x:[0,5,2,5,0]}
 const label=verticalScale+'x',w=label.length*4-1
 raw=[]
 function rect(x,y,width,height,color){
  const at=(a,b)=>[(a-w/2)*.009,-.14-b*.009,-.85]
  quad(at(x,y),at(x+width,y),at(x+width,y+height),at(x,y+height),color)
 }
 rect(-2,-1.5,w+4,8,[.04,.07,.1])
 for(let i=0;i<label.length;i++)glyphs[label[i]].forEach((row,y)=>{
  for(let x=0;x<3;x++)if(row&(4>>x))rect(i*4+x,y,1,1,mint)
 })
 upload(3,raw);raw=[];badgeUntil=prev+1400
}
function setElevation(index){
 if(!elevation.disabled)scaleIndex=index
 elevation.selectedIndex=elevation.disabled?0:scaleIndex
 verticalScale=presets[elevation.selectedIndex]
 $('height').textContent=elevation.disabled?'GPS · No matching reference':(laps.some(l=>l.reconstructed)?'Estimated ':'Recorded ')+rangeY.toFixed(1)+' m · Display '+(rangeY*verticalScale).toFixed(1)+' m'
 build()
 if(xr&&!elevation.disabled)showScale()
}
function cycleElevation(){if(!elevation.disabled)setElevation((scaleIndex+1)%presets.length)}
elevation.onchange=()=>setElevation(elevation.selectedIndex)
// LMU world coordinates are left-handed. Raw GPS already uses north = -Z.
// Keep terrain matching in the recorder frame and reflect only for rendering.
let renderZ=1
function pt(p,h=0){return [p[1]-cx,((p[2]??cy)-cy)*verticalScale+h,(p[3]-cz)*renderZ]}
function offset(p,q,w,h){let x=q[0]-p[0],z=q[2]-p[2],l=Math.hypot(x,z)||1;return [p[0]-w*z/l,p[1]+h,p[2]+w*x/l]}
function strip(p,q,w,h,color){quad(offset(p,q,w,h),offset(p,q,-w,h),offset(q,p,w,h),offset(q,p,-w,h),color)}
// Subdivide display geometry only. Blend around corners with a bounded
// subdivision mask, sharing a single cross section at each join.
function ribbonRows(lap,compare=false){
 const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2])
 let path=[]
 for(const s of motionCurve(lap).points){
  const p=[...pt(s),s[4],s[5],s[6]]
  if(compare&&laps.length===2){
   const other=sample(laps[1],aligned(s[0]))
   p.push(other[4],other[5],other[6])
  }
  if(!path.length||dist(path.at(-1),p)>.015)path.push(p)
 }
 if(path.length>2&&dist(path[0],path.at(-1))<.015)path.pop()
 if(path.length<2)return []
 // Do not bridge missing telemetry. Split long edges before smoothing.
 const at=(p,i)=>p[(i+p.length)%p.length]
 const mix=(a,b,u)=>a.map((x,i)=>x+(b[i]-x)*u)
 const dense=[]
 for(let i=0;i<path.length;i++){
  const a=path[i],b=at(path,i+1),d=dist(a,b)
  const steps=d>60?1:Math.ceil(d/Math.max(3,lap.samples.length/2000))
  for(let j=0;j<steps;j++)dense.push(mix(a,b,j/steps))
 }
 path=dense
 for(let pass=0;pass<2;pass++){
  const result=[]
  for(let i=0;i<path.length;i++){
   const a=at(path,i-1),p=path[i],b=at(path,i+1),d=dist(p,b),e=dist(a,p)
   const q=p.slice()
   if(d<60&&e<60&&d+e>0){
    const target=mix(a,b,e/(d+e))
    for(let k=0;k<3;k++)q[k]+=clamp((target[k]-p[k])*.25,-.16,.16)
   }
   result.push(q)
   if(d<=60&&d>.7)result.push(mix(p,b,.5))
  }
  path=result
 }
 // GPS quantisation is most visible in slow turns. Average the local
 // direction over several metres rather than amplifying sub-metre jitter.
 const closed=path.every((p,i)=>dist(p,at(path,i+1))<=60)
 if(closed&&path.length>20)path=path.map((p,i)=>{
  const out=p.slice()
  let x=p[0],z=p[2],sum=1
  for(const dir of [-1,1]){
   let d=0,prev=p
   for(let n=1;n<=Math.min(14,path.length/2);n++){
    const q=at(path,i+dir*n);d+=dist(prev,q);prev=q
    if(d>=5)break
    const w=(1-d/5)**2
    x+=q[0]*w;z+=q[2]*w;sum+=w
   }
  }
  out[0]+=clamp(x/sum-p[0],-.25,.25)
  out[2]+=clamp(z/sum-p[2],-.25,.25)
  return out
 })
 return path.map((p,i)=>{
  let a=at(path,i-1),b=at(path,i+1)
  if(closed&&path.length>20){
   for(let n=2;n<=9&&dist(a,p)<3;n++)a=at(path,i-n)
   for(let n=2;n<=9&&dist(b,p)<3;n++)b=at(path,i+n)
  }
  const join=dist(p,b)<=60
  if(!join)b=p
  if(dist(p,a)>60)a=p
  const dx=b[0]-a[0],dz=b[2]-a[2],len=Math.hypot(dx,dz)||1
  return {p,join,edge:(w,h)=>[p[0]-w*dz/len,p[1]+h,p[2]+w*dx/len]}
 })
}
const isRibbon=mode=>mode===3||mode===4
function hasComparison(){return laps.length===2&&progressAxes.every(a=>a.total>0)}
function speedDifference(time){
 const x=Math.min(time,laps[0].duration)
 return sample(laps[0],x)[4]-sample(laps[1],aligned(x))[4]
}
function speedLabel(delta){
 if(Math.abs(delta)<.05)return 'Equal speed'
 const i=delta>0?0:1
 return (laps[i].driver?.split(' ')[0]||(i?'B':'A'))+' +'+Math.abs(delta).toFixed(1)+' km/h'
}
// A vertical strip with a solid top edge. Its translucent fill starts at
// the road surface for every channel, even under simultaneous pedal input.
function verticalTrace(rows,side,level,tint,walls){
 const w=chase?.08:.82
 const points=rows.map(r=>{
  const h=level(r.p)
  return {h,base:r.edge(side,0),top:r.edge(side,h),a:r.edge(side-w,h),b:r.edge(side+w,h)}
 })
 rows.forEach(({join},i)=>{
  const n=(i+1)%rows.length,a=points[i],b=points[n]
  if(!join||Math.max(a.h,b.h)<=.0001)return
  const color=tint(rows[i].p,rows[n].p)
  quad(a.a,a.b,b.b,b.a,color)
  walls.push(...a.base,...color,...b.base,...color,...b.top,...color,...a.base,...color,...b.top,...color,...a.top,...color)
 })
}
function deltaOf(p){return p[3]-p[6]}
function speedWall(rows,walls){
 // Split at exact sign changes so the wall meets the road before changing colour.
 const path=[]
 let peak=0
 rows.forEach((r,i)=>{
  const next=rows[(i+1)%rows.length],a=deltaOf(r.p),b=deltaOf(next.p)
  path.push(r);peak=Math.max(peak,Math.abs(a))
  if(!r.join||a*b>=0)return
  const f=a/(a-b)
  const mix=(x,y)=>x.map((v,k)=>v+f*(y[k]-v))
  const p=mix(r.p,next.p);p[6]=p[3]
  path.push({p,join:true,edge:(w,h)=>mix(r.edge(w,h),next.edge(w,h))})
 })
 const maximum=Math.max(10,Math.ceil(peak/5)*5)
 verticalTrace(path,0,p=>Math.abs(deltaOf(p))/maximum*(chase?1.65:size*.058),
  (p,q)=>deltaOf(p)+deltaOf(q)>0?mint:gold,walls)
 return maximum
}
function road(lap,j,mode,walls){
 const compare=hasComparison()
 const rows=ribbonRows(lap,!j&&(isRibbon(mode)||mode===0||compare&&mode===1))
 const band=(width,height,color,enabled=()=>true)=>{
  const edges=rows.map(r=>[r.edge(width,height(r.p)),r.edge(-width,height(r.p))])
  rows.forEach(({p,join},i)=>{
   const next=(i+1)%rows.length
   if(!join||!enabled(p,rows[next].p))return
   const [a,b]=edges[i],[c,d]=edges[next]
   quad(a,b,d,c,color(p))
  })
 }
 if(!j)band(8,()=>0,()=>[.26,.33,.41])
 // Both neighbours share each edge vector, even where the per-vertex width varies.
 const width=chase?.24:.98,h=.10+j*.10
 const points=rows.map(r=>r.edge(0,h)),edges=rows.map((r,i)=>r.edge(width,h).map((v,k)=>v-points[i][k]))
 const offsets=new Float32Array(rows.length*18)
 let index=0
 traceEdges.push({start:raw.length/2,offsets})
 rows.forEach((row,i)=>{
  if(!row.join)return
  const n=(i+1)%rows.length,p=points[i],q=points[n]
  quad(p,p,q,q,j?gold:mint)
  for(const [edge,sign] of [[edges[i],1],[edges[i],-1],[edges[n],-1],[edges[i],1],[edges[n],-1],[edges[n],1]])
   for(const v of edge)offsets[index++]=v*sign
 })
 traceEdges.at(-1).offsets=offsets.subarray(0,index)
 // Both pedals use the same road edge and percentage scale. The translucent
 // pass blends their shared area without either ribbon writing depth.
 if(isRibbon(mode)){
  if(j)return
  const width=(chase?4:Math.min(24,size*.017))*style.ribbonWidth/100
  const stripSide=(side,value,tint)=>{
   const edges=rows.map(r=>[r.edge(side*8.5,.12),r.edge(side*(8.5+width*value(r.p)),.12)])
   rows.forEach(({join},i)=>{
    const n=(i+1)%rows.length
    if(!join||Math.max(value(rows[i].p),value(rows[n].p))<.001)return
    const [a,b]=edges[i],[c,d]=edges[n]
    walls.push(...a,...tint,...b,...tint,...d,...tint,...a,...tint,...d,...tint,...c,...tint)
   })
  }
  laps.forEach((l,i)=>{
   const side=i?1:-1,offset=i?6:3
   if(mode===4)stripSide(side,p=>clamp(p[offset]/320,0,1),i?gold:mint)
   else{
    stripSide(side,p=>clamp(p[offset+1]/100,0,1),style.driverThrottle&&i?gold:mint)
    stripSide(side,p=>clamp(p[offset+2]/100,0,1),red)
   }
  })
  return
 }
 if(j||mode===2)return
 if(mode===0){
  const full=chase?1.4:size*.041
  laps.forEach((_,i)=>{
   const side=laps.length===1?0:(i?8.5:-8.5),offset=i?6:3
   const height=k=>p=>clamp(p[offset+k]/100,0,1)*full
   verticalTrace(rows,side,height(1),()=>i?gold:mint,walls)
   verticalTrace(rows,side,height(2),()=>i?[1,.32,.13]:[1,.12,.38],walls)
  })
 }else if(mode===1&&compare){
  const max=speedWall(rows,walls)
  $('key').textContent='Mint '+(laps[0].driver?.split(' ')[0]||'A')+' / Amber '+(laps[1].driver?.split(' ')[0]||'B')+' · 0–'+max+' km/h'
 }else{
  verticalTrace(rows,0,p=>Math.max(0,p[3]/300)*(chase?1.6:size*.058),()=>blue,walls)
 }
}

function build(){
 raw=[];traceEdges=[];const walls=[];let mode=$('mode').selectedIndex
 boardTime=-Infinity
 const compare=hasComparison()
 if(!compare&&mode===5)$('mode').selectedIndex=mode=1
 if($('mode').options){
  $('mode').options[1].textContent=compare?'Speed difference':'Speed'
  $('mode').options[5].hidden=!compare
 }
 const pedalKey=style.driverThrottle&&laps.length>1?'Driver throttle · Red brake':'Mint throttle · Red brake'
 $('key').textContent=['Mint · throttle    /    Red · brake    /    Lap A','Blue · speed    /    Lap A','Mint · A    /    Amber · B',pedalKey,'Speed · km/h','Blue · speed    /    Lap A'][mode]
 if(mode===0&&compare)$('key').textContent='Left · '+(laps[0].driver?.split(' ')[0]||'A')+' mint / rose    Right · '+(laps[1].driver?.split(' ')[0]||'B')+' amber / coral'
 if(isRibbon(mode))$('key').textContent+='   /   '+laps.map((l,i)=>(i?'Right · ':'Left · ')+(l.driver?.split(' ')[0]||(i?'B':'A'))).join('   /   ')
 const h=Math.min(-size*.055,lowY*verticalScale-size*.01)
 if(!chase)for(let i=-12;i<=12;i++){let d=size*i/10;strip([d,h,-size],[d,h,size],size*.00032,0,[.13,.19,.25]);strip([-size,h,d],[size,h,d],size*.00032,0,[.13,.19,.25])}
 laps.forEach((lap,j)=>road(lap,j,mode,walls))
 const attributes=new Float32Array(raw.length/2)
 for(const {start,offsets} of traceEdges)attributes.set(offsets,start)
 g.bindBuffer(g.ARRAY_BUFFER,traceBuffer);g.bufferData(g.ARRAY_BUFFER,attributes,g.STATIC_DRAW)
 traceEdges=[];upload(0,raw);upload(2,walls);raw=[]
}
function sample(l,time){
 let s=l.samples,i=0,j=s.length-1;while(j-i>1){let m=(i+j)>>1;if(s[m][0]<=time)i=m;else j=m}
 let a=s[i],b=s[j],k=clamp((time-a[0])/(b[0]-a[0]),0,1)
 return a.map((v,n)=>v===null?null:v+(b[n]-v)*k)
}
// Build each car once in local coordinates. +Z is the nose, Y is up.
// Rounded cross sections along a simple GT silhouette. No texture assets.
function gtMesh(paint,longHood){
 const faces=[],glass=[.05,.115,.16],tyre=[.025,.034,.047]
 const vertex=(p,c)=>[p,c]
 function face(a,b,c,d){faces.push(a,b,c,a,c,d)}
 const tint=(c,v)=>c.map(x=>Math.min(1,x*v))
 function shell(profile,roof){
  const ring=(row,glassBand)=>{
   const [z,w,base,top]=row
   return Array.from({length:13},(_,i)=>{
    const angle=Math.PI*i/12,u=Math.cos(angle),v=Math.sin(angle)
    const x=Math.sign(u)*Math.abs(u)**.65*w,y=base+(top-base)*v**.56
    const color=roof&&(glassBand||Math.abs(u)>.72)?glass:paint
    return vertex([x,y,z],tint(color,.53+.47*v+.09*u))
   })
  }
  for(let i=0;i<profile.length-1;i++){
   const a=profile[Math.max(i-1,0)],b=profile[i],c=profile[i+1],d=profile[Math.min(i+2,profile.length-1)]
   const glassBand=roof&&(i===0||i===profile.length-2)
   let prev=ring(b,glassBand)
   for(let n=1;n<=4;n++){
    const t=n/4
    const row=b.map((v,j)=>v+.5*t*(c[j]-a[j]+t*(2*a[j]-5*v+4*c[j]-d[j]+t*(3*(v-c[j])+d[j]-a[j]))))
    const next=ring(row,glassBand)
    for(let k=0;k<12;k++)face(prev[k],prev[k+1],next[k+1],next[k])
    prev=next
   }
  }
  for(const row of [profile[0],profile.at(-1)]){
   const rim=ring(row,roof),center=vertex([0,row[2],row[0]],tint(paint,.62))
   for(let j=0;j<12;j++)faces.push(center,rim[j],rim[j+1])
  }
 }
 shell([[-2.25,.78,.17,.65],[-2,.93,.14,.83],[-1.38,1,.14,.88],[-.3,.92,.14,.8],[.55,.91,.14,.75],[1.45,.98,.14,.77],[2.02,.91,.14,.58],[2.31,.66,.17,.4]],false)
 const shift=longHood?-.26:.07
 shell([[-1.6,.69,.72,.83],[-.62,.71,.72,1.26],[.12,.69,.71,1.27],[1.16,.72,.66,.75]].map(([z,...r])=>[z+shift,...r]),true)
 for(const side of [-1,1]){
  for(const axle of [-1.43,1.44]){
   // Single solid tyre with an unbroken sidewall.
   const wheel=(x,r,a)=>vertex([side*x,.36+r*Math.cos(a),axle+r*Math.sin(a)],tyre)
   for(let j=0;j<16;j++){
    const a=j*Math.PI/8,b=(j+1)*Math.PI/8
    face(wheel(.78,.36,a),wheel(1.01,.36,a),wheel(1.01,.36,b),wheel(.78,.36,b))
    faces.push(wheel(1.01,.36,a),wheel(1.01,0,0),wheel(1.01,.36,b))
   }
  }
  for(const rear of [true,false]){
   const lamp=(x,y)=>vertex([side*x,y,rear?-2.26:2.32],rear?[-1,0,0]:white)
   const h=rear?.44:.24
   face(lamp(.32,h),lamp(.62,h),lamp(.62,h+.09),lamp(.32,h+.09))
  }
 }
 return faces
}
const cars=[gtMesh(mint,false),gtMesh(gold,true)]
// Fit only display positions. Keep time, speed, pedal channels and alignment
// tied to the source samples. No history-dependent lag on replay or seeking.
const curves=new WeakMap()
function motionCurve(l){
 if(curves.has(l))return curves.get(l)
 const s=l.samples,n=s.length
 const points=s.map((a,i)=>{
  const p=a.slice()
  // Seven-point quadratic smoothing for uniformly sampled GPS positions.
  if(i<3||i+3>=n)return p
  const dt=(s[i+3][0]-s[i-3][0])/6
  if(dt<.065||dt>.14)return p
  for(let j=-3;j<=3;j++)if(Math.abs(s[i+j][0]-a[0]-j*dt)>.003)return p
  for(let k=1;k<=3;k++){
   if(a[k]===null)continue
   const fit=(-2*(s[i-3][k]+s[i+3][k])+3*(s[i-2][k]+s[i+2][k])+6*(s[i-1][k]+s[i+1][k])+7*a[k])/21
   p[k]+=clamp(fit-a[k],-.25,.25)
  }
  return p
 })
 const velocities=points.map((p,i)=>{
  const a=points[Math.max(0,i-1)],b=points[Math.min(n-1,i+1)]
  return [0,...[1,2,3].map(k=>(b[k]-a[k])/(b[0]-a[0]))]
 })
 const result={points,velocities}
 curves.set(l,result);return result
}
function motion(l,time){
 const {points:s,velocities:v}=motionCurve(l)
 let i=0,j=s.length-1
 while(j-i>1){const m=(i+j)>>1;if(s[m][0]<=time)i=m;else j=m}
 const a=s[i],b=s[j],dt=b[0]-a[0],u=clamp((time-a[0])/dt,0,1)
 const r=a.slice()
 for(let k=1;k<=3;k++){
  if(a[k]===null)continue
  r[k]=a[k]+(b[k]-a[k])*u*u*(3-2*u)+dt*u*(1-u)*((1-u)*v[i][k]-u*v[j][k])
 }
 return pt(r)
}
// Distance channels also have quantisation. Smooth only the second car's
// visual clock, preserving the exact sector crossings and official finish.
function lapClock(i){
 if(!i||!synced())return Math.min(t,laps[i].duration)
 const exact=aligned(t)
 const gates=progressAxes.every(a=>a.gates)?laps[0].splits:[0,end]
 const radius=Math.min(.25,...gates.map(x=>Math.abs(x-t)))
 if(radius<.00001)return exact
 let sum=0
 for(let n=1;n<=10;n++){
  const step=radius*n/10
  sum+=(aligned(t-step)+aligned(t+step)-2*exact)*(11-n)
 }
 return exact+sum/121
}
function carPose(l,time,span=.22){
 const p=motion(l,time),a=motion(l,time-span),b=motion(l,time+span)
 const x=b[0]-a[0],z=b[2]-a[2],len=Math.hypot(x,z)
 const dx=len?x/len:0,dz=len?z/len:1
 const pitch=Math.atan2(b[1]-a[1],len)
 return {p,dx,dz,c:Math.cos(pitch),s:Math.sin(pitch)}
}
function overviewFactor(p){
 if(chase||!style.overview)return 1
 let distance=1
 if(xr&&p&&worldMatrix){
  const m=worldMatrix
  distance=Math.hypot(...headPosition.map((v,i)=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12]-v))/.9
 }
 return clamp(size*.0036*distance/zoom,1,5)
}
function carModel(l,time,i,brake){
 const {p,dx,dz,c,s}=carPose(l,time),k=i?gold:mint
 const raised=!chase&&style.mode===0,start=raw.length/6
 const factor=overviewFactor(p),scale=style.carSize/100*(raised?size*.006/Math.sqrt(zoom):factor)
 const lift=raised?size*.075/Math.sqrt(zoom)*style.carLift/100:.24
 const side=raised&&laps.length===2?(i?1:-1)*scale*2.6:0
 const x=p[0]+side*Math.cos(yaw),y=p[1]+lift,z=p[2]+side*Math.sin(yaw)
 if(raised){
  const w=scale*.055
  for(const [u,v] of [[w,0],[0,w]])quad([p[0]-u,p[1]+1,p[2]-v],[p[0]+u,p[1]+1,p[2]+v],[x+u,y+scale*.3,z+v],[x-u,y+scale*.3,z-v],k)
 }
 carRanges.push({x,y,z,start,count:raw.length/6-start+cars[i].length})
 const lamps=brake>2?[1,.06,.03]:[.42,.025,.025]
 for(const [[u,v,f],col] of cars[i]){
  const d=f*c-v*s,color=col[0]<0?lamps:col
  raw.push(x+scale*(dz*u+dx*d),y+scale*(v*c+f*s),z+scale*(dz*d-dx*u),color[0],color[1],color[2])
 }
}
const carRanges=[]
function markers(){raw=[];carRanges.length=0
 laps.forEach((l,i)=>{
  const time=lapClock(i)
  const a=sample(l,time)
  carModel(l,time,i,a[6])
  $(i?'b':'a').textContent=(i?'B':'A')+'  '+fmt(l.duration)+'   ·   '+Math.round(a[4])+' km/h'
 });upload(1,raw)}
// One canvas upload per update, shared by both eyes. The panel stays at
// the seated anchor so turning the head never drags it across the circuit.
const board=$('board'),ink=board.getContext('2d')
const panelMode=g.getUniformLocation(prog,'panel'),texture=g.createTexture()
g.bindTexture(g.TEXTURE_2D,texture)
g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR)
g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.LINEAR)
g.texImage2D(g.TEXTURE_2D,0,g.RGBA,1,1,0,g.RGBA,g.UNSIGNED_BYTE,new Uint8Array(4))
let showBoard=true,boardTime=-Infinity,progressAxes=[]
function makeAxis(l){
 const s=l.samples,times=s.map(a=>a[0]),d=[0]
 const measured=Array.isArray(l.dist)&&l.dist.length===s.length&&l.dist[0]===0&&l.dist.every((v,i)=>Number.isFinite(v)&&(!i||v>l.dist[i-1]))
 for(let i=1;i<s.length;i++)d.push(measured?l.dist[i]:d[i-1]+Math.hypot(s[i][1]-s[i-1][1],s[i][3]-s[i-1][3]))
 times[0]=0
 if(measured&&times.at(-1)<l.duration){
  d.push(d.at(-1)+(l.duration-times.at(-1))*Math.max(0,s.at(-1)[4])/3.6)
  times.push(l.duration)
 }else times[times.length-1]=l.duration
 const total=d.at(-1)
 const gates=Array.isArray(l.splits)&&l.splits.length===4&&l.splits[0]===0&&l.splits[3]===l.duration&&l.splits.every((v,i)=>Number.isFinite(v)&&(!i||v>l.splits[i-1]))?l.splits.map(x=>scan(times,d,x)):null
 return {times,d,total,gates:gates&&gates.every((v,i)=>!i||v>gates[i-1])?gates:null}
}
function scan(xs,ys,x){
 if(x<=xs[0])return ys[0]
 if(x>=xs.at(-1))return ys.at(-1)
 let lo=0,hi=xs.length-1
 while(hi-lo>1){const mid=(lo+hi)>>1;if(xs[mid]<=x)lo=mid;else hi=mid}
 return ys[lo]+(ys[hi]-ys[lo])*clamp((x-xs[lo])/(xs[hi]-xs[lo]||1),0,1)
}
function aligned(x,from=0){
 const a=progressAxes[from],b=progressAxes[1-from],d=scan(a.times,a.d,x)
 if(!a.total||!b.total)return x
 const target=a.gates&&b.gates?scan(a.gates,b.gates,d):d/a.total*b.total
 return scan(b.d,b.times,target)
}
function gapAt(x){return aligned(x)-x}
function synced(){return !$('sync').disabled&&$('sync').selectedIndex===0}
function progress(time){
 const a=progressAxes[0]
 return synced()?scan(a.times,a.d,time)/a.total:time/end
}
function seekFraction(f){
 const a=progressAxes[0]
 jump(synced()?scan(a.d,a.times,f*a.total):end*f)
}
function syncMode(){
 end=synced()?laps[0].duration:Math.max(...laps.map(l=>l.duration))
 jump(t);boardTime=-Infinity
 $('seek').setAttribute?.('aria-label',synced()?'Lap distance':'Replay time')
}
$('sync').onchange=syncMode
function toggleSync(){
 if($('sync').disabled)return
 $('sync').selectedIndex=1-$('sync').selectedIndex
 syncMode()
}
function boardData(){
 const x=Math.min(t,laps[0].duration)
 return {gap:laps.length===2?gapAt(x):null,rows:laps.map((l,i)=>{
  const time=i&&synced()?lapClock(i):t
  const a=sample(l,time)
  return {name:l.driver||((i?'B':'A')+' · '+(l.car||'Lap '+l.lap)),speed:a[4],throttle:a[5],brake:a[6]}
 })}
}
function updateBoard(now){
 if(!((xr&&showBoard)||!board.hidden)||now-boardTime<65)return
 boardTime=now
 const {gap,rows}=boardData(),fg='#f0f6ff',dim='#a4b8ce',colors=['#5df5ce','#ffb25d']
 function box(x,y,w,h,c){ink.fillStyle=c;ink.fillRect(x,y,w,h)}
 function text(v,x,y,size,color=fg,align='left',width=800){
  ink.textAlign=align;ink.fillStyle=color;ink.font='600 '+size+'px Segoe UI, sans-serif';ink.fillText(v,x,y,width)
 }
 box(0,0,900,320,'#0b1523')
 box(0,0,900,6,'#46d9b4')
 box(0,6,900,65,panelDrag?.board?'#175447':'#14283b')
 box(395,10,110,5,'#a1d5d0')
 text(synced()?Math.round(progress(t)*progressAxes[0].total)+' m':fmt(t),30,55,34);text(synced()?'DISTANCE':'TIME',210,38,21,colors[0]);if(xr)text(now<actionUntil?inputAction:chase?'Chase · '+(laps[target].driver?.split(' ')[0]||(target?'B':'A')):inputSummary,210,63,19,dim,'left',172)
 text('KM/H',465,54,24,dim,'right');text('THROTTLE',510,54,24,dim);text('BRAKE',710,54,24,dim)
 rows.forEach((row,i)=>{
  const y=112+i*78
  box(28,y-29,7,38,colors[i]);text(row.name,52,y,34,colors[i],'left',300)
  text(Math.round(row.speed),465,y,41,fg,'right')
  for(const [v,x,c] of [[row.throttle,510,colors[style.driverThrottle?i:0]],[row.brake,710,'#ff6679']]){
   text(Math.round(v)+'%',x,y-4,30)
   box(x,y+7,154,10,'#29394e');box(x,y+7,154*clamp(v/100,0,1),10,c)
  }
 })
 if($('mode').selectedIndex===1&&hasComparison()){
  const delta=speedDifference(t)
  text('SAME DISTANCE',30,225,21,dim)
  text(speedLabel(delta),868,225,27,Math.abs(delta)<.05?fg:colors[delta>0?0:1],'right',550)
 }
 box(0,236,900,84,'#142339')
 if(gap===null)text('Lap '+laps[0].lap+'   /   '+fmt(laps[0].duration),30,290,34)
 else{
  const i=gap>0?0:1,even=Math.abs(gap)<.0005
  text(even?'Even':(laps[i].driver||('Lap '+(i?'B':'A')))+' ahead',30,290,34,even?fg:colors[i],'left',430)
  text('EST. GAP',530,287,23,dim)
  text(Math.abs(gap).toFixed(3)+' s',868,292,42,fg,'right',190)
 }
 if(xr){
  g.bindTexture(g.TEXTURE_2D,texture)
  g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,board)
 }
}
function drawBoard(vp){
 if(!showBoard)return
 g.uniform1i(panelMode,1)
 g.uniformMatrix4fv(uniform,false,mul(vp,anchor))
 drawBuffer(4)
 g.uniform1i(panelMode,0)
}
function toggleBoard(){
 if(xr)showBoard=!showBoard
 else{board.hidden=!board.hidden;$('preview').textContent=board.hidden?'Dashboard':'Hide dashboard'}
 boardTime=-Infinity
}
$('preview').onclick=toggleBoard
const defaults={mode:1,overview:1,driverThrottle:1,carSize:100,carOpacity:70,carLift:100,lineWidth:34,ribbonWidth:100,ribbonOpacity:50,wall:28,panelSize:100,panelX:-28,panelY:-3.5,panelZ:92,chaseBack:18,chaseUp:8}
let style={...defaults}
function refreshDisplay(){
 $('carMode').selectedIndex=style.mode
 $('overview').selectedIndex=style.overview
 $('driverThrottle').selectedIndex=style.driverThrottle
 $('overview').disabled=style.mode===0
 for(const key of Object.keys(defaults)){
  if(key==='mode'||key==='overview'||key==='driverThrottle')continue
  const input=$(key)
  input.value=style[key]
  $(key+'Out').textContent=style[key]+(key.startsWith('chase')?' m':['panelX','panelY','panelZ'].includes(key)?' cm':'%')
  input.oninput=()=>{style[key]=Number(input.value);refreshDisplay();if(key==='ribbonWidth')build()}
 }
 $('carLift').disabled=style.mode===1
 if(style.mode===1&&!style.overview)$('carSizeOut').textContent+=' · '+(4.57*style.carSize/100).toFixed(1)+' × '+(2.02*style.carSize/100).toFixed(1)+' m'
 refreshPanel()
}
function refreshPanel(){
 for(const k of ['panelX','panelY','panelZ','panelSize']){
  $(k).value=style[k]
  $(k+'Out').textContent=Math.round(style[k]*10)/10+(k==='panelSize'?'%':' cm')
 }
 const {panelX:x,panelY:y,panelZ:z,panelSize}=style
 const scale=panelSize/100,angle=Math.atan2(-x,z)
 const corner=(u,v)=>[x/100+(u-.5)*.544*scale*Math.cos(angle),y/100+(.5-v)*.195*scale,-z/100-(u-.5)*.544*scale*Math.sin(angle),u,v,0]
 upload(4,[...corner(0,0),...corner(0,1),...corner(1,1),...corner(0,0),...corner(1,1),...corner(1,0)])
}
$('carMode').onchange=()=>{style.mode=$('carMode').selectedIndex;refreshDisplay()}
$('overview').onchange=()=>{style.overview=$('overview').selectedIndex;refreshDisplay()}
$('driverThrottle').onchange=()=>{style.driverThrottle=$('driverThrottle').selectedIndex;boardTime=-Infinity;build()}

$('dashReset').onclick=()=>{
 panelDrag=null
 for(const k of ['panelX','panelY','panelZ','panelSize'])style[k]=defaults[k]
 refreshPanel()
}
$('styleReset').onclick=()=>{style={...defaults};refreshDisplay();build()}
$('saveView').onclick=()=>{
 const data=JSON.stringify({format:'TTXR-view-1',placement,style,scaleIndex,showBoard,controller,graph})
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}))
 a.download='TTXR-view.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function restoreView(v){
 if(v.format!=='TTXR-view-1'||!Array.isArray(v.placement)||v.placement.length!==4||!v.placement.every(Number.isFinite)||
 !Number.isInteger(v.scaleIndex)||!presets[v.scaleIndex]||typeof v.showBoard!=='boolean'||![0,1].includes(v.style?.mode))throw Error('Choose a TTXR settings file.')
 const next={mode:v.style.mode,overview:v.style.overview===0?0:1,driverThrottle:v.style.driverThrottle===0?0:1}
 for(const key of Object.keys(defaults)){
  if(key==='mode'||key==='overview'||key==='driverThrottle')continue
  const value=v.style[key]??defaults[key]
  if(!Number.isFinite(value)||value<Number($(key).min)||value>Number($(key).max))throw Error('Invalid setting: '+key)
  next[key]=value
 }
 if(v.graph!==undefined&&(!v.graph||!Number.isInteger(v.graph.channel)||v.graph.channel<0||v.graph.channel>5||
  Object.entries({x:[-180,180],y:[-90,130],z:[65,300],width:[50,240]}).some(([k,[a,b]])=>!Number.isFinite(v.graph[k])||v.graph[k]<a||v.graph[k]>b)))throw Error('Invalid graph settings')
 if(v.controller!==undefined)applyController(v.controller)
 if(v.graph){graph={...v.graph};graphControls()}
 style=next;showBoard=v.showBoard;scaleIndex=v.scaleIndex
 refreshDisplay();setPlacement(v.placement);setElevation(scaleIndex)
}
$('loadView').onchange=async e=>{try{restoreView(JSON.parse(await e.target.files[0].text()));$('msg').textContent='Settings loaded'}catch(err){error(err)}finally{e.target.value=''}}
refreshDisplay()

function fmt(v){return Math.floor(v/60)+':'+(v%60).toFixed(3).padStart(6,'0')}
function load(data){
 if(!data.length||data.length>2)throw Error('Choose one or two lap files.')
 for(let l of data){let s=l.samples
 if(!['LMU','AC EVO'].includes(l.game)||!l.track||!Array.isArray(s)||s.length<2||s.length>50000||!Number.isFinite(l.duration)||l.duration<=0||s.some((a,i)=>!Array.isArray(a)||a.length!==7||a.some((x,j)=>!(j===2&&x===null)&&!Number.isFinite(x))||(i&&a[0]<=s[i-1][0])))throw Error('Invalid lap format. See README.')
 if(l.track!==data[0].track||l.game!==data[0].game||l.layout!==data[0].layout||l.frame!==data[0].frame)throw Error('Select matching game, layout and coordinate system.')}
 boardTime=-Infinity;progressAxes=data.map(makeAxis)
 originalLaps=data
 const line=terrainProfiles.get(data[0].track)
 const mapped=data.map(l=>reconstruct(l,line))
 const world=mapped.every(l=>l.samples.every(p=>p[2]!==null))
 if(world)data=mapped
 renderZ=data[0].game==='LMU'&&world?-1:1
 laps=data;t=0;$('sync').disabled=laps.length<2||progressAxes.some(a=>!a.total);$('sync').selectedIndex=$('sync').disabled?1:0;syncMode();playing=false;let l=laps[0],s=l.samples
 $('refLabel').hidden=!(l.game==='LMU'&&originalLaps.some(x=>x.samples.every(p=>p[2]===null)))
 let bounds=[1,2,3].map(i=>{let v=s.map(a=>a[i]??0);return [Math.min(...v),Math.max(...v)]})
 ;[cx,cy,cz]=bounds.map(([a,b])=>(a+b)/2);size=Math.max(10,...bounds.map(([a,b])=>b-a))
 $('title').textContent=l.track;$('info').textContent=l.game+'  /  '+l.car+'  /  '+laps.map(x=>'Lap '+x.lap).join(' + ')
 elevation.disabled=laps.some(l=>l.samples.some(a=>a[2]===null))
 lowY=Infinity;let highY=-Infinity
 for(const lap of laps)for(const a of lap.samples){let y=(a[2]??cy)-cy;lowY=Math.min(lowY,y);highY=Math.max(highY,y)}
 rangeY=highY-lowY
 $('b').textContent='';$('msg').textContent='';reset();setElevation(scaleIndex)
}
// Chase coordinates are in metres. Both eyes share one level heading.
// Apply the tracked headset views after this transform to retain head motion.
let chase=false,target=0
function chaseModel(vr,aspect){
 const l=laps[target],time=lapClock(target)
 const {p,dx,dz}=carPose(l,time,.38)
 const back=style.chaseBack,high=style.chaseUp
 const prevPoint=motion(l,time-back/Math.max(10,sample(l,time)[4]/3.6))
 const rise=clamp(prevPoint[1]-p[1],-high*.36,back*.65)
 const x=p[0]-dx*back,y=p[1]+high+rise,z=p[2]-dz*back
 const view=[-dz,0,-dx,0,0,1,0,0,dx,0,-dz,0,dz*x-dx*z,-y,dx*x+dz*z,1]
 if(vr)return mul(anchor,view)
 worldMatrix=view // Use metre distances before perspective projection.
 const angle=Math.atan2(high*.66+rise,back),c=Math.cos(angle),s=Math.sin(angle)
 const tilt=[1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1]
 const f=1/Math.tan(.46),projection=[f/aspect,0,0,0,0,f,0,0,0,0,-1.0001,-1,0,0,-.2,0]
 return mul(projection,mul(tilt,view))
}
function cameraUI(){
 $('chase').textContent=chase?'Exit chase':'Chase · J'
 $('chase').setAttribute?.('aria-pressed',String(chase))
 $('focus').textContent=follow&&!chase?'Full circuit':'Follow car'
 $('target').disabled=laps.length<2
 $('target').textContent='Target · '+(laps[target].driver?.split(' ')[0]||(target?'B':'A'))
 $('hint').textContent=chase?'W/S · Height   /   Q/Z · Distance   /   K · Car':'Drag to orbit · Wheel to scale · Shift + drag to pan'
 boardTime=-Infinity
}
function setChase(on){
 if(chase===on)return
 chase=on;cameraUI();build()
}
$('chase').onclick=()=>setChase(!chase)
$('target').onclick=()=>{target=(target+1)%laps.length;cameraUI()}
function changeDistance(delta){
 style.chaseBack=clamp(style.chaseBack+delta,5,36)
 $('chaseBack').value=style.chaseBack
 $('chaseBackOut').textContent=style.chaseBack.toFixed(1)+' m'
}

function reset(){
 const wasChase=chase
 yaw=1.29;pitch=.88;zoom=1;panX=panZ=0;follow=false;chase=false;target=0;anchor=null;cameraUI()
 if(wasChase)build()
}
// Store offsets in the horizontal frame captured at recenter, never in the moving eye frame.
const poseKeys=['lift','side','reach','tilt'],defaultPose=[-40,32,74,0]
const poseLimits=[[-100,180],[-150,150],[55,300],[0,85]]
let placement,originMatrix,floorSpace,floorAnchor=null
function setPlacement(values,smooth=false){
 const exact=values.map((v,i)=>clamp(smooth?v:Math.round(v),...poseLimits[i]))
 placement=exact.map(Math.round)
 poseKeys.forEach((key,i)=>$(key).value=placement[i])
 const [up,right,away,degrees]=placement
 $('positionText').textContent=(up===0?'Eye level':Math.abs(up)+' cm '+(up>0?'above':'below'))+' · '+(right===0?'Centered':Math.abs(right)+' cm '+(right>0?'right':'left'))+' · '+away+' cm ahead · '+degrees+'° tilt'
 const angle=degrees*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
 originMatrix=[1,0,0,0,0,c,s,0,0,-s,c,0,exact[1]/100,exact[0]/100,-exact[2]/100,1]
 if(floorAnchor!==null)$('positionText').textContent+=' · Center '+(floorAnchor+up)+' cm from floor'
}
poseKeys.forEach((key,i)=>$(key).oninput=()=>{const p=placement.slice();p[i]=Number($(key).value);setPlacement(p)})
$('trial').onclick=()=>setPlacement(defaultPose)
$('oldPose').onclick=()=>setPlacement([-37,0,93,0])
$('centre').onclick=()=>{anchor=null}
function positionKey(code){
 if(xr&&code==='KeyU'){headAim=!headAim;menuOpen=headAim;headHit=-1;inputNote(headAim?'Look + I to select':'Head aim off');return true}
 if(xr&&code==='KeyI'&&headAim){chooseMenu(headHit);return true}
 if(chase&&(code==='KeyW'||code==='KeyS')){
  style.chaseUp=clamp(Math.round((style.chaseUp+(code==='KeyW'?.5:-.5))*10)/10,1.5,16)
  $('chaseUp').value=style.chaseUp
  $('chaseUpOut').textContent=style.chaseUp.toFixed(1)+' m'
  return true
 }
 if(chase&&(code==='KeyQ'||code==='KeyZ')){changeDistance(code==='KeyQ'?-.5:.5);return true}
 if(code==='KeyJ'){$('chase').onclick();return true}
 if(code==='KeyK'){$('target').onclick();return true}
 if(code==='KeyF'){$('focus').onclick();return true}
 if(code==='KeyX'){toggleSync();return true}
 if(code==='KeyV'){style.mode=1-style.mode;refreshDisplay();return true}
 if(code==='KeyB'){toggleBoard();return true}
 if(code==='KeyC'){anchor=null;return true}
 if(code==='KeyP'){if(!chase&&!follow)restoreTable();else setPlacement(defaultPose);return true}
 const item={KeyW:[0,2],KeyS:[0,-2],KeyA:[1,-2],KeyD:[1,2],KeyQ:[2,-2],KeyZ:[2,2],KeyT:[3,2],KeyG:[3,-2]}[code]
 if(!item)return false
 const p=placement.slice();p[item[0]]+=item[1];setPlacement(p);return true
}
setPlacement(defaultPose)
function model(vr,aspect){
 if(chase)return chaseModel(vr,aspect)
 let c=Math.cos(yaw),s=Math.sin(yaw),u=Math.sin(pitch),v=Math.cos(pitch),p=follow?motion(laps[target],lapClock(target)):[0,0,0],x=p[0]+panX,z=p[2]+panZ
 let scale=zoom/size*(vr?1.05:Math.min(2.38,aspect*1.57)),rot=[c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]
 let local=mul(rot,[scale,0,0,0,0,scale,0,0,0,0,scale,0,-x*scale,-p[1]*scale,-z*scale,1])
 return vr?mul(anchor,mul(originMatrix,local)):mul([1/aspect,0,0,0,0,v,-u*.02,0,0,-u,-v*.02,0,0,0,0,1],local)}
function tick(now){
 let dt=Math.min(.1,(now-prev)/1000);prev=now
 if(playing){t+=dt*parseFloat($('rate').value);if(t>=end){t=end;playing=false}}
 if(xr)worldMatrix=model(true,1)
 const speedInfo=$('speedInfo')
 speedInfo.hidden=$('mode').selectedIndex!==1||!hasComparison()
 if(!speedInfo.hidden)speedInfo.textContent=speedLabel(speedDifference(t))+(synced()?'':' · same distance')
 markers();updateChart();updateBoard(now);$('play').textContent=playing?'Ⅱ Pause':'▶ Play';$('seek').value=progress(t)*10000;$('clock').textContent=synced()?Math.round(progress(t)*progressAxes[0].total)+' / '+Math.round(progressAxes[0].total)+' m':fmt(t)+' / '+fmt(end)
}
function desktop(now){
 requestAnimationFrame(desktop);if(xr)return
 tick(now);let W=canvas.clientWidth,H=canvas.clientHeight,d=Math.min(2,devicePixelRatio)
 if(canvas.width!==Math.round(W*d)||canvas.height!==Math.round(H*d)){canvas.width=Math.round(W*d);canvas.height=Math.round(H*d)}
 g.bindFramebuffer(g.FRAMEBUFFER,null);g.viewport(0,0,canvas.width,canvas.height);if(chase)g.clearColor(.025,.046,.075,1);else g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);draw(model(false,W/H))
 let w=plot.clientWidth;if(plot.width!==w*2){plot.width=w*2;plot.height=130}
 ctx.clearRect(0,0,w*2,130);ctx.lineWidth=3
 laps.forEach((l,j)=>{ctx.strokeStyle=j?'#ffb25d':'#5df5ce';ctx.beginPath();let step=Math.ceil(l.samples.length/2500);for(let i=0;i<l.samples.length;i+=step){let a=l.samples[i];ctx.lineTo((synced()?progress(j?aligned(a[0],1):a[0]):a[0]/end)*w*2,126-a[4]*.35)}ctx.stroke()})
 ctx.fillStyle='white';ctx.fillRect(progress(t)*w*2,0,3,130)
}
function toggle(){if(t>=end)t=0;playing=!playing}
function jump(x){t=clamp(x,0,end)}
function error(e){$('msg').textContent=e.message||String(e)}
$('play').onclick=toggle;$('back').onclick=()=>jump(t-2);$('next').onclick=()=>jump(t+2);$('seek').oninput=e=>seekFraction(e.target.value/10000)
plot.onclick=e=>seekFraction(e.offsetX/plot.clientWidth)
$('mode').onchange=build;$('reset').onclick=reset;$('focus').onclick=()=>{follow=chase||!follow;setChase(false);zoom=follow?10:1;panX=panZ=0;cameraUI()}
window.onkeydown=e=>{
 if(xr&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&(e.code==='KeyU'||e.code==='KeyI')){if(!e.repeat)positionKey(e.code);return}
 if(e.altKey||e.ctrlKey||e.metaKey||(e.code==='KeyF'&&e.repeat))return
 if(e.code==='KeyJ'||e.code==='KeyK'){if(!e.repeat)positionKey(e.code);return}
 if(e.code==='KeyX'){if(!e.repeat)toggleSync();return}
 if(e.code==='KeyV'){if(!e.repeat)positionKey(e.code);return}
 if(e.code==='KeyB'){if(!e.repeat)toggleBoard();return}
 if((xr||$('placement').open||(chase&&['KeyW','KeyS','KeyQ','KeyZ'].includes(e.code)))&&positionKey(e.code)){e.preventDefault();return}
 if(e.target.tagName==='SELECT'||e.target.tagName==='INPUT')return
 if(e.code==='KeyE'&&!e.repeat)cycleElevation()
 if(e.code==='Space'){e.preventDefault();toggle()}
 if(e.code==='ArrowLeft'||e.code==='ArrowRight'){e.preventDefault();jump(t+(e.code==='ArrowLeft'?-2:2))}
 if(e.code==='KeyR')reset()
 if(e.code==='KeyM')cycle()
 if(e.code==='KeyF')$('focus').click()}
function cycle(){$('mode').selectedIndex=($('mode').selectedIndex+1)%(hasComparison()?6:5);build()}
canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
canvas.onpointermove=e=>{if(chase||!canvas.hasPointerCapture(e.pointerId))return
 if(e.shiftKey){let dx=e.movementX*size/zoom/canvas.clientHeight,dz=e.movementY*size/zoom/canvas.clientHeight;panX-=dx*Math.cos(yaw)-dz*Math.sin(yaw);panZ-=dx*Math.sin(yaw)+dz*Math.cos(yaw)}
 else{yaw+=e.movementX*.009;pitch=clamp(pitch+e.movementY*.008,.06,1.57)}}
canvas.onwheel=e=>{e.preventDefault();if(chase){changeDistance(Math.sign(e.deltaY)*.5);return}zoom=clamp(zoom*Math.exp(-e.deltaY*.001),.25,30)}
$('file').onchange=async e=>{try{load(await Promise.all([...e.target.files].map(async f=>JSON.parse(await f.text()))))}catch(x){error(x)}e.target.value=''}
$('refFile').onchange=async e=>{
 const file=e.target.files[0],source=originalLaps
 if(!file)return
 try{
  const ref=JSON.parse(await file.text())
  if(source!==originalLaps)return
  if(ref.track!==source[0].track||ref.reconstructed)throw Error('Select a recorded 3D lap of this circuit.')
  const line=referenceLine(ref)
  if(source.some(l=>l.samples.some(p=>p[2]===null)&&!reconstruct(l,line).reconstructed))throw Error('Reference geometry does not match these laps.')
  terrainProfiles.set(ref.track,line)
  const time=t,resume=playing
  load(source);jump(time);playing=resume
 }catch(x){error(x)}finally{e.target.value=''}
}
$('export').onclick=()=>{let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(originalLaps[0])],{type:'application/json'}));a.download='TTXR-lap-'+laps[0].lap+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
$('list').onchange=async e=>{try{load(e.target.value?[await (await fetch('/lap/'+e.target.value)).json()]:demo)}catch(x){error(x)}}
async function status(){try{let s=await (await fetch('/status')).json();$('status').textContent=s.state;$('arm').textContent=s.armed?'Stop capture':'Record LMU'
 for(let f of s.laps)if(![...$('list').options].some(o=>o.value===f))$('list').add(new Option(f.slice(0,-5),f))}catch{$('status').textContent='Recorder offline'}}
$('arm').onclick=async()=>{await fetch('/arm',{method:'POST'});status()}
if(location.protocol==='http:'&&location.pathname==='/'){status();setInterval(status,1500)}else { $('arm').disabled=true; $('status').textContent='Local replay' }
// The graph lives in seated space, independently of the table's rotation and scale.
const chart=$('lapChart'),chartInk=chart.getContext('2d'),chartTexture=g.createTexture()
const chartCursor=g.getUniformLocation(prog,'chartCursor')
const graphDefaults={channel:3,x:28,y:33,z:155,width:128}
let graph={...graphDefaults},chartKey='',chartLaps,panelDrag=null,chartMesh=''
const graphNames=['Speed','Throttle','Brake','Overlay','Off','Stacked']
// Preserve channel 4 for profiles saved with the graph hidden.
const graphOrder=[0,1,2,3,5,4]
function graphVisible(){return graph.channel!==4&&!chase&&!follow}
function graphControls(){
 $('graphChannel').selectedIndex=graph.channel
 for(const k of ['x','y','z','width']){
  const el=$('graph'+k)
  el.value=graph[k];$('graph'+k+'Out').textContent=Math.round(graph[k])+' cm'
  el.oninput=()=>{graph[k]=Number(el.value);graphControls()}
 }
 $('chartWrap').hidden=graph.channel===4
 $('graphStatus').textContent=graphNames[graph.channel]+' · '+Math.round(graph.width)+' cm'
}
function resetGraph(){panelDrag=null;graph={...graphDefaults};graphControls()}
$('graphReset').onclick=resetGraph
$('graphChannel').onchange=()=>{graph.channel=$('graphChannel').selectedIndex;graphControls()}
chart.onclick=e=>seekFraction(clamp((e.offsetX/chart.clientWidth*1440-90)/1310,0,1))
graphControls()
function updateChart(){
 if(graph.channel===4)return
 const f=progress(t)
 $('chartNeedle').style && ($('chartNeedle').style.left=(90+1310*f)/14.4+'%')
 const key=graph.channel+'-'+synced()
 if(chartKey===key&&chartLaps===laps)return
 chartKey=key;chartLaps=laps
 const ctx=chartInk,channel=graph.channel,colors=['#5df5ce','#ffb25d']
 const box=(x,y,w,h,c)=>{ctx.fillStyle=c;ctx.fillRect(x,y,w,h)}
 function label(s,x,y,c='#a7bdd5',size=23,align='left',max=400){
  ctx.font='600 '+size+'px Segoe UI, sans-serif';ctx.textAlign=align;ctx.fillStyle=c;ctx.fillText(s,x,y,max)
 }
 box(0,0,1440,450,'#091420');box(0,0,1440,80,'#173149')
 box(0,0,1440,5,'#5df5ce')
 const overlay=channel===3,split=channel===5
 if(overlay){
  label('Throttle',32,51,'#edf7ff',30)
  label('+',166,51,'#a7bdd5',29)
  label('Brake',201,51,'#ff7584',30)
  label('%',310,51,'#a7bdd5',28)
 }else label((split?'Both pedals':graphNames[channel])+(channel?'  %':'  km/h'),36,53,'#edf7ff',34)
 laps.forEach((l,i)=>{
  const x=405+i*355
  if(i){box(x,37,12,6,colors[i]);box(x+18,37,12,6,colors[i])}
  else box(x,37,30,6,colors[i])
  label((i?'R · ':'L · ')+(l.driver||'Lap '+(i+1)),x+44,50,colors[i],28,'left',295)
 })
 label('✥   MOVE GRAPH',1400,49,'#c3d5e7',23,'right')
 let max=100
 if(!channel){
  let top=0
  for(const l of laps)for(const a of l.samples)top=Math.max(top,a[4])
  max=Math.max(100,Math.ceil(top/40)*40)
 }
 const total=synced()?progressAxes[0].total:end

 if(split){
  for(const [name,y,color] of [['THR',110,'#5df5ce'],['BRK',263,'#ff7584']]){
   label(name,74,y+55,color,22,'right')
   for(const v of [0,1]){box(90,y+v*123,1310,2,'#344759');label(v?'0':'100',73,y+v*123+7,undefined,20,'right')}
  }
 }else for(let i=0;i<=4;i++){
  const y=386-i*69
  box(90,y,1310,2,'#263b50');label(Math.round(i*max/4),73,y+8,undefined,22,'right')
 }
 for(let i=0;i<=5;i++){
  const x=90+i*262
  box(x,110,2,276,'#203548')
  label(synced()?Math.round(total*i/5)+' m':fmt(total*i/5),x,429,undefined,22,i===0?'left':i===5?'right':'center')
 }
 // Fill all traces first so no translucent area dims another driver's line.
 const traces=[]
 laps.forEach((l,i)=>{
  const lines=(split||overlay?[1,2]:[channel]).map(metric=>({
   i,metric,points:[],color:overlay&&metric===2?(i?'#ff9b9b':'#ff485f'):colors[i]
  }))
  for(let n=0;n<=1310;n++){
   const a=progressAxes[0],time=synced()?scan(a.d,a.times,n*total/1310):n*total/1310
   const u=i&&synced()?aligned(time):time
   if(u>l.duration+.0001)break
   const values=sample(l,u)
   for(const {metric,points} of lines){
    const baseline=split&&metric===1?233:386
    points.push(baseline-(split?123:276)*clamp(values[4+metric]/max,0,1))
   }
  }
  traces.push(...lines)
 })
 function path(points){
  ctx.beginPath();ctx.moveTo(90,points[0])
  for(let n=1;n<points.length;n++)ctx.lineTo(90+n,points[n])
 }
 if(overlay)for(const {points,color} of traces){
  path(points);ctx.lineTo(89+points.length,386);ctx.lineTo(90,386)
  ctx.fillStyle=color+'33';ctx.fill()
 }
 for(const {points,color,i} of traces){
  path(points)
  ctx.strokeStyle=color;ctx.lineWidth=i?3:5
  ctx.setLineDash(i?[12,6]:[]);ctx.lineJoin='round'
  ctx.stroke()
 }
 ctx.setLineDash([])
 g.bindTexture(g.TEXTURE_2D,chartTexture)
 for(const p of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,p,g.LINEAR)
 for(const p of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,p,g.CLAMP_TO_EDGE)
 g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,chart)
 g.bindTexture(g.TEXTURE_2D,texture)
}
function drawChart(vp){
 if(!graphVisible())return
 const {x,y,z,width}=graph,key=[x,y,z,width].join()
 if(key!==chartMesh){
  chartMesh=key
  const corner=(u,v)=>[(x+(u-.5)*width)/100,(y+(.5-v)*width*450/1440)/100,-z/100,u,v,0]
  upload(8,[...corner(0,0),...corner(0,1),...corner(1,1),...corner(0,0),...corner(1,1),...corner(1,0)])
 }
 g.bindTexture(g.TEXTURE_2D,chartTexture)
 g.uniform1i(panelMode,1);g.uniform1f(chartCursor,(90+1310*progress(t))/1440)
 g.uniformMatrix4fv(uniform,false,mul(vp,anchor));drawBuffer(8)
 g.uniform1f(chartCursor,0);g.uniform1i(panelMode,0);g.bindTexture(g.TEXTURE_2D,texture)
}
function panelRay(src,frame){
 if(!anchor||!src?.targetRaySpace)return
 const m=frame?.getPose?.(src.targetRaySpace,space)?.transform.matrix
 if(!m)return
 const dot=(i,x,y,z)=>anchor[i]*x+anchor[i+1]*y+anchor[i+2]*z
 const origin=i=>dot(i,m[12]-anchor[12],m[13]-anchor[13],m[14]-anchor[14])
 const dir=i=>-dot(i,m[8],m[9],m[10])
 const ox=origin(0),oy=origin(4),oz=origin(8),dx=dir(0),dy=dir(4),dz=dir(8)
 if(dz>-.08)return
 return {ox,oy,oz,dx,dy,dz}
}
function panelHit(src,frame){
 const ray=panelRay(src,frame)
 if(!ray)return
 const {ox,oy,oz,dx,dy,dz}=ray
 let hit
 function test(board,x,y,z,width,height,angle){
  // Match the facing angle of the dashboard mesh, even after moving it sideways.
  const s=Math.sin(angle),c=Math.cos(angle),den=s*dx+c*dz
  if(den>=-.001)return
  const d=(s*(x/100-ox)+c*(-z/100-oz))/den
  if(d<=0||hit&&hit.d<=d)return
  const u=.5+((100*(ox+d*dx)-x)*c-(100*(oz+d*dz)+z)*s)/width
  const v=.5-(100*(oy+d*dy)-y)/height
  if(u>=0&&u<=1&&v>=0&&v<=1)hit={board,u,v,d}
 }
 if(graphVisible())test(false,graph.x,graph.y,graph.z,graph.width,graph.width*450/1440,0)
 if(showBoard)test(true,style.panelX,style.panelY,style.panelZ,.544*style.panelSize,.195*style.panelSize,Math.atan2(-style.panelX,style.panelZ))
 return hit
}
function seekGraph(p){
 seekFraction(clamp((p.u*1440-90)/1310,0,1));inputNote('Graph seek')
}
function beginPanel(src,frame,kind){
 if(headAim||menuOpen||holds.size||panelDrag||menuHit(src,frame)>=0)return false
 const p=panelHit(src,frame)
 if(!p)return false
 if(p.board||p.v<80/450){
  panelDrag={src,kind,...p}
  inputNote(p.board?'Move dashboard':'Move graph')
 }else if(kind==='pinch'){
  seekGraph(p)
 }else return false
 return true
}
function movePanel(frame,step){
 if(!panelDrag)return
 const {src,board,u,v}=panelDrag,ray=panelRay(src,frame)
 if(!ray||!Array.from(xr.inputSources).includes(src)||(board?!showBoard:!graphVisible())){panelDrag=null;return}
 const {ox,oy,oz,dx,dy,dz}=ray
 const axis=i=>{const a=src.gamepad?.axes?.at(i)||0;return Math.abs(a)>controller.deadZone/100?a:0}
 const depth=axis(-1)*step*controller.zoomSpeed/100
 if(board){
  const z=style.panelZ=clamp(style.panelZ-depth,50,220)
  const size=style.panelSize=clamp(style.panelSize+axis(-2)*step*.65,50,175)
  const offset=(u-.5)*.544*size
  let x=style.panelX,d
  // Keep the grabbed point on the ray as the panel turns toward the viewer.
  for(let i=0;i<4;i++){
   const angle=Math.atan2(-x,z)
   d=((-z-offset*Math.sin(angle))/100-oz)/dz
   if(d<=0){panelDrag=null;return}
   x=clamp(100*(ox+d*dx)-offset*Math.cos(angle),-120,120)
  }
  style.panelX=x;style.panelY=clamp(100*(oy+d*dy)-(0.5-v)*.195*size,-90,70)
  refreshPanel()
 }else{
  graph.z=clamp(graph.z-depth,65,300)
  graph.width=clamp(graph.width+axis(-2)*step*.65,50,240)
  const d=(-graph.z/100-oz)/dz
  if(d<=0){panelDrag=null;return}
  graph.x=clamp(100*(ox+dx*d)-graph.width*(u-.5),-180,180)
  graph.y=clamp(100*(oy+dy*d)-graph.width*450/1440*(.5-v),-90,130)
  graphControls()
 }
}
let inputSummary='',inputAction='',actionUntil=0
// Menu geometry and hit testing use the same seated coordinate frame.
const menuCanvas=$('xrMenu'),menuInk=menuCanvas.getContext('2d'),menuTexture=g.createTexture()
let menuOpen=false,menuVisible=false,menuKey='',menuHover=new Set()
let headAim=false,headHit=-1
const menuX=.055,menuY=.145,menuZ=-.92,cellW=.155,cellH=.073
function menuItems(){
 const key=code=>()=>positionKey('Key'+code)
 const layer=i=>()=>{$('mode').selectedIndex=i;build()}
 return [
  [playing?'Pause':'Play',toggle],['−2 sec',()=>jump(t-2)],['+2 sec',()=>jump(t+2)],
  ['Circuit',()=>{const saved=anchor;reset();anchor=saved;if(tableMoved)restoreTable()},!chase&&!follow],['Follow',()=>{if(!follow||chase)$('focus').onclick()},follow&&!chase],['Chase',()=>setChase(true),chase],
  ['Lines',layer(2)],['Pedals',layer(0)],[hasComparison()?($('mode').selectedIndex===1?'Speed A':'Δ Speed'):'Speed',layer(hasComparison()&&$('mode').selectedIndex===1?5:1)],
  [laps[target].driver?.split(' ')[0]||'Driver '+(target+1),key('K')],[synced()?'Distance':'Time',key('X')],['Dash',toggleBoard,showBoard],
  [chase?'Higher':'Zoom +',chase?key('W'):()=>zoom=Math.min(15,zoom*1.25)],[chase?'Lower':'Zoom −',chase?key('S'):()=>zoom=Math.max(.23,zoom/1.25)],[verticalScale+'× height',cycleElevation],
  ['Pedal ribbons',layer(3),$('mode').selectedIndex===3],['Speed ribbons',layer(4),$('mode').selectedIndex===4],['Graph · '+graphNames[graph.channel],()=>{graph.channel=graphOrder[(graphOrder.indexOf(graph.channel)+1)%graphOrder.length];graphControls()}],
  ...(chase?[['Closer',key('Q')],['Farther',key('Z')],['Reset cam',()=>{style.chaseUp=defaults.chaseUp;style.chaseBack=defaults.chaseBack;refreshDisplay()}]]:[])
 ]
}
function menuHit(src,frame,beam,head){
 if(!anchor||(!head&&!src?.targetRaySpace))return -1
 const m=head||frame?.getPose?.(src.targetRaySpace,space)?.transform.matrix
 if(!m)return -1
 // Inverse of the rigid yaw + translation captured on recenter.
 const project=(i,x,y,z)=>anchor[i]*x+anchor[i+1]*y+anchor[i+2]*z
 const origin=i=>project(i,m[12]-anchor[12],m[13]-anchor[13],m[14]-anchor[14])
 const dir=i=>-project(i,m[8],m[9],m[10])
 if(dir(8)>=-.001)return -1
 const hitPanel=beam&&!menuOpen&&panelHit(src,frame)
 const d=hitPanel?hitPanel.d:(menuZ-origin(8))/dir(8)
 if(d<0)return -1
 if(beam&&d<4){
  const color=src.handedness==='left'?gold:mint
  const point=(t,u,v)=>[origin(0)+t*dir(0)+u,origin(4)+t*dir(4)+v,origin(8)+t*dir(8)]
  function strip(a,b,c,d){for(const p of [a,b,c,a,c,d])beam.push(...p,...color)}
  for(const [x,y] of [[.001,0],[0,.001]])strip(point(0,x,y),point(0,-x,-y),point(d,-x,-y),point(d,x,y))
  strip(point(d,-.006,0),point(d,0,.006),point(d,.006,0),point(d,0,-.006))
 }
 const menuDepth=(menuZ-origin(8))/dir(8)
 const u=(origin(0)+menuDepth*dir(0)-menuX)/cellW,v=(menuY-origin(4)-menuDepth*dir(4))/cellH
 if(u<0||u>=3||v<0)return -1
 if(v<1)return menuOpen||u<1?0:-1
 if(!menuOpen||v>=(chase?8:7))return -1
 return (Math.floor(v)-1)*3+Math.floor(u)+1
}
function menuSelect(src,frame){
 return chooseMenu(menuHit(src,frame))
}
function chooseMenu(hit,source=''){
 if(hit<0)return menuOpen
 if(!hit){menuOpen=!menuOpen;if(!menuOpen)headAim=false;inputNote(source+(menuOpen?'Controls open':'Controls closed'))}
 else{
  const [label,action]=menuItems()[hit-1]
  action();inputNote('Selected · '+label)
 }
 return true
}
function prepareMenu(frame,pose){
 const sources=Array.from(xr.inputSources).filter(s=>s.targetRaySpace)
 menuVisible=!gesture?.started&&(headAim||sources.length>0)
 if(!menuVisible){menuOpen=false;return}
 const beam=[]
 menuHover=new Set(sources.map(s=>menuHit(s,frame,beam)))
 if(headAim){headHit=menuHit(null,null,null,pose.transform.matrix);menuHover.add(headHit)}
 upload(6,beam)
 const items=menuOpen?menuItems():[]
 const signature=JSON.stringify([menuOpen,items,[...menuHover],$('mode').selectedIndex])
 if(signature===menuKey)return
 menuKey=signature
 const cols=menuOpen?3:1,rows=1+items.length/3
 const w=menuCanvas.width=cols*256,h=menuCanvas.height=rows*120
 const ctx=menuInk
 ctx.fillStyle='#07121f';ctx.fillRect(0,0,w,h)
 function button(id,label,x,y,width,on){
  const hover=menuHover.has(id)
  ctx.fillStyle=hover?'#65f5d4':on?'#145347':id?'#192c42':'#12405b'
  ctx.fillRect(x+5,y+5,width-10,110)
  ctx.fillStyle=hover?'#051426':'#effaff';ctx.font='bold 38px Segoe UI, sans-serif';ctx.textAlign='center'
  ctx.fillText(label,x+width/2,y+73,width-24)
 }
 button(0,menuOpen?'Close controls  ×':'Controls',0,0,w,false)
 items.forEach(([label,,on],i)=>button(i+1,label,i%3*256,(1+Math.floor(i/3))*120,256,i>=6&&i<=8?[2,0,1][i-6]===$('mode').selectedIndex:on))
 const v=(u,t)=>[menuX+u*cols*cellW,menuY-t*rows*cellH,menuZ,u,t,0]
 upload(5,[...v(0,0),...v(0,1),...v(1,1),...v(0,0),...v(1,1),...v(1,0)])
 g.bindTexture(g.TEXTURE_2D,menuTexture)
 for(const p of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,p,g.LINEAR)
 for(const p of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,p,g.CLAMP_TO_EDGE)
 g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,menuCanvas)
 g.bindTexture(g.TEXTURE_2D,texture)
}
function drawMenu(vp){
 if(!menuVisible)return
 g.disable(g.DEPTH_TEST);g.uniform1i(panelMode,1)
 g.bindTexture(g.TEXTURE_2D,menuTexture)
 g.uniformMatrix4fv(uniform,false,mul(vp,anchor));drawBuffer(5)
 g.bindTexture(g.TEXTURE_2D,texture);g.uniform1i(panelMode,0)
 if(counts[6]){g.uniform1f(opacity,1);drawBuffer(6)}
 g.enable(g.DEPTH_TEST)
}
let pinches=new WeakMap()
// Track thumb and index tips directly in the XR reference space.
function fingertip(out,{x,y,z},color){
 const r=.006,ring=[[x+r,y,z],[x,y+r,z],[x-r,y,z],[x,y-r,z]]
 for(let i=0;i<4;i++){
  const a=ring[i],b=ring[(i+1)%4]
  out.push(x,y,z+r,...color,...a,...color,...b,...color,x,y,z-r,...color,...b,...color,...a,...color)
 }
}
function drawFingers(vp){
 if(!counts[7])return
 g.disable(g.DEPTH_TEST);g.uniformMatrix4fv(uniform,false,vp)
 g.uniform1f(opacity,1);drawBuffer(7);g.enable(g.DEPTH_TEST)
}
function inputNote(text){
 inputAction=text;actionUntil=prev+1800;boardTime=-Infinity
 if(typeof report==='function')report('Input · '+text)
}
function handAction(side){
 if(side==='left')cycle();else toggle()
 inputNote(side+' pinch · '+(side==='left'?$('mode').value:playing?'play':'pause'))
}
const bindingDefaults={A:'play',B:'dash',X:'driver',Y:'view',leftTrigger:'play',rightTrigger:'play',leftGrip:'elevation',rightGrip:'layer'}
const actionNames={play:'Play / pause',dash:'Dashboard',driver:'Switch driver',view:'Cycle camera',layer:'Cycle layer',elevation:'Cycle elevation',sync:'Time / distance',back:'Back 2 seconds',next:'Forward 2 seconds',chase:'Toggle chase',follow:'Toggle follow',reset:'Reset circuit',center:'Recenter VR',cars:'Car placement',none:'Disabled'}
const controllerRanges={
 deadZone:[20,0,60,'%'],scrubSpeed:[100,0,200,'%'],turnSpeed:[100,0,200,'%'],zoomSpeed:[100,0,200,'%'],
 grabSlop:[4,0,25,' mm'],grabSmooth:[24,0,100,' ms']
}
const controllerDefaults={...bindingDefaults,grabEnabled:true}
for(const [key,[value]] of Object.entries(controllerRanges))controllerDefaults[key]=value
let controller={...controllerDefaults},controlRevision=0,saveQueue=Promise.resolve()
function checkedController(data){
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid controller profile')
 const next={...controllerDefaults}
 for(const key of Object.keys(next)){
  if(!Object.hasOwn(data,key))continue
  const value=data[key],range=controllerRanges[key]
  const valid=range?Number.isInteger(value)&&value>=range[1]&&value<=range[2]:
   key==='grabEnabled'?typeof value==='boolean':typeof value==='string'&&Object.hasOwn(actionNames,value)
  if(!valid)throw Error('Invalid controller setting '+key)
  next[key]=value
 }
 return next
}
function renderController(){
 for(const key of Object.keys(bindingDefaults))$('bind'+key).value=controller[key]
 for(const [key,[,,,unit]] of Object.entries(controllerRanges)){
  $(key).value=controller[key];$(key+'Out').textContent=controller[key]+unit
 }
 $('grabEnabled').checked=controller.grabEnabled
 $('bindSummary').textContent=['A','B','X','Y'].map(k=>k+' · '+actionNames[controller[k]]).join('    /    ')
}
function applyController(data){
 controller=checkedController(data)
 if(!controller.grabEnabled&&holds.size)cancelHolds()
 renderController()
 const serial=++controlRevision
 const status=$('controllerStatus')
 status.textContent='Applied'
 if(location.pathname!=='/'||location.protocol!=='http:'){
  status.textContent='Applied for this session. Use Save settings to keep a copy.'
  return
 }
 const payload=encodeURIComponent(JSON.stringify(controller))
 saveQueue=saveQueue.then(async()=>{
  if(serial!==controlRevision)return
  try{
   const res=await fetch('/controls?'+payload,{method:'POST',keepalive:true})
   if(await res.text()!=='saved')throw Error()
   if(serial===controlRevision)status.textContent='Applied and saved'
  }catch{
   if(serial===controlRevision)status.textContent='Applied for this session only. Use Save settings to keep a copy.'
  }
 })
}
function setupController(){
 for(const key of Object.keys(bindingDefaults)){
  const el=$('bind'+key)
  el.innerHTML=Object.entries(actionNames).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('')
  el.onchange=()=>applyController({...controller,[key]:el.value})
 }
 for(const [key,[,min,max,unit]] of Object.entries(controllerRanges)){
  const el=$(key);el.min=min;el.max=max
  el.oninput=()=>{controller[key]=Number(el.value);$(key+'Out').textContent=el.value+unit}
  el.onchange=()=>applyController({...controller,[key]:Number(el.value)})
 }
 $('grabEnabled').onchange=()=>applyController({...controller,grabEnabled:$('grabEnabled').checked})
 $('controllerReset').onclick=()=>applyController(controllerDefaults)
 $('controllerSave').onclick=()=>$('saveView').onclick()
 $('controllerLoad').onclick=()=>$('loadView').click()
 renderController()
 if(location.protocol==='http:'&&location.pathname==='/')fetch('/controls',{method:'POST'}).then(r=>r.text()).then(data=>{
  if(controlRevision||!data)return
  controller=checkedController(JSON.parse(data));renderController()
  $('controllerStatus').textContent='Saved profile loaded'
 }).catch(()=>{if(!controlRevision)$('controllerStatus').textContent='Could not load profile. Using defaults.'})
}
function controllerAction(key){
 const action=controller[key]
 if(!action||action==='none')return
 let note=actionNames[action]
 if(holds.size&&['view','follow','chase','center','reset'].includes(action))cancelHolds()
 switch(action){
  case 'play':toggle();note=playing?'Play':'Pause';break
  case 'dash':toggleBoard();note=showBoard?'Dash on':'Dash off';break
  case 'driver':
   if(laps.length>1)positionKey('KeyK')
   note=laps.length===1?'Single lap':laps[target].driver||'Lap '+(target+1);break
  case 'view':cycleControllerView();note=chase?'Chase':follow?'Follow':'Circuit';break
  case 'layer':cycle();note=$('mode').value;break
  case 'elevation':cycleElevation();note=verticalScale+'×';break
  case 'sync':toggleSync();note=synced()?'Distance':'Time';break
  case 'back':jump(t-2);break
  case 'next':jump(t+2);break
  case 'chase':positionKey('KeyJ');break
  case 'follow':positionKey('KeyF');break
  case 'reset':{const saved=anchor;reset();anchor=saved;restoreTable();break}
  case 'center':anchor=null;break
  case 'cars':positionKey('KeyV');break
 }
 inputNote(key.replace(/(Grip|Trigger)/,m=>' '+m.toLowerCase())+' · '+note)
}
let faceState=new WeakMap(),tableView=null
let sticksLatched=false
function checkStickClicks(){
 let left=false,right=false,down=0
 for(const src of xr.inputSources){
  if(src.hand||!src.gamepad?.buttons?.[3])continue
  if(src.handedness==='left')left=true
  else if(src.handedness==='right')right=true
  else continue
  if(src.gamepad.buttons[3].pressed)down|=src.handedness==='left'?1:2
 }
 // Require both releases before rearming, including after a tracking dropout.
 if(left&&right&&!down)sticksLatched=false
 if(down===3&&!sticksLatched){
  sticksLatched=true
  if(holds.size)cancelHolds()
  panelDrag=null
  chooseMenu(0,'Both sticks · ')
 }
 return down===3||(sticksLatched&&down!==0)
}
function cycleControllerView(){
 if(chase){
  setChase(false)
  if(follow){
   follow=false
   ;[zoom,panX,panZ]=tableView||[1,0,0]
  }
  tableView=null
  cameraUI()
 }else if(follow)setChase(true)
 else{
  tableView=[zoom,panX,panZ]
  $('focus').onclick()
 }
}
function faceButtons(src){
 const buttons=src.gamepad?.buttons,side=src.handedness
 if(!buttons||buttons.length<5||(side!=='left'&&side!=='right'))return
 // Touch-style WebXR controllers expose the lower and upper buttons at 4 and 5.
 const down=(buttons[4]?.pressed?1:0)|(buttons[5]?.pressed?2:0)
 const last=faceState.get(src)
 faceState.set(src,down)
 if(last===undefined)return // A held button on connection is not a new press.
 const pressed=down&~last
 if(pressed&1)controllerAction(side==='right'?'A':'X')
 if(pressed&2)controllerAction(side==='right'?'B':'Y')
}
function inspectInputs(frame,now,pose){
 const labels=[],tips=[]
 for(const src of xr.inputSources){
  const side=src.handedness||'unknown'
  if(!src.hand){faceButtons(src);labels.push(side+(src.gamepad?' controller':' pointer'));continue}
  const tip=joint=>{
   const spaceJoint=src.hand.get(joint)
   return spaceJoint&&frame.getJointPose?.(spaceJoint,space)?.transform.position
  }
  const a=tip('thumb-tip'),b=tip('index-finger-tip')
  const state=pinches.get(src)||{armed:false,closed:false}
  pinches.set(src,state)
  if(!a||!b){
   endHold(src,'pinch');state.armed=state.closed=false
   labels.push(side+' hand (waiting)')
   continue
  }
  const d=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
  state.point=[(a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2]
  if(d>.04){
   const hold=holds.get(src)
   if(hold?.kind==='pinch'&&!hold.active&&!hold.paired)handAction(side)
   endHold(src,'pinch')
   state.armed=true;state.closed=false
  }
  if(state.armed&&d<.022){
   state.armed=false;state.closed=true
   const hit=headAim?menuHit(null,null,null,pose.transform.matrix):menuHit(src,frame)
   if(typeof report==='function')report(side+' hand pinch · '+(headAim?'head aim':hit>=0?'menu':'free'))
   if(!chooseMenu(hit)&&!beginPanel(src,frame,'pinch')){
    if(canGrab())beginHold(src,'pinch',frame)
    else handAction(side)
   }
  }
  const color=state.closed?white:side==='left'?gold:mint
  fingertip(tips,a,color);fingertip(tips,b,color)
  labels.push(side+' hand '+(state.closed?'pinched':state.armed?'ready':'open fingers'))
 }
 if(tips.length)upload(7,tips);else counts[7]=0
 inputSummary=labels.join(' + ')||'No tracked input'
 $('inputStatus').textContent=inputSummary+(now<actionUntil?' · '+inputAction:'')
}
function selectInput(event){
 const src=event?.inputSource
 if(src?.hand){
  // A runtime can send select for the same pinch as the joint stream.
  if(!pinches.has(src)&&!menuSelect(src,event.frame))handAction(src.handedness)
  return
 }
 if(blockedSelect.has(src)||grips.get(src)?.down||menuSelect(src,event?.frame))return
 const panel=panelHit(src,event?.frame)
 if(panel){
  if(!panel.board&&panel.v>=80/450)seekGraph(panel)
  return
 }
 controllerAction(src?.handedness==='left'?'leftTrigger':'rightTrigger')
}
function squeezeInput(event){
 const src=event?.inputSource
 const grip=grips.get(src)
 if(src?.hand||grip?.mixed||suppressTap(src,'grip')||holds.size||(grip&&prev-grip.since>=gripTapLimitMs))return
 controllerAction(src?.handedness==='left'?'leftGrip':'rightGrip')
}

// Keep grab coordinates relative to the seated anchor, independent of head motion.
const holds=new Map(),consumed=new WeakMap()
const gripTapLimitMs=300
let grips=new WeakMap(),blockedSelect=new WeakSet()
function gripStart({inputSource:src,frame}){
 if(src.hand)return
 consumed.delete(src)
 const state={since:prev,down:true,mixed:false}
 grips.set(src,state)
 if(beginPanel(src,frame,'grip')){
  state.mixed=true
 }else if(!panelHit(src,frame)){
  beginHold(src,'grip',frame)
 }
}
function gripEnd({inputSource:src}){
 const grip=grips.get(src)
 if(grip)grip.down=false
 endHold(src,'grip')
}
let gesture=null,tableMoved=false
function canGrab(){return !panelDrag&&controller.grabEnabled&&xr&&anchor&&!chase&&!follow&&!menuOpen}
function beginHold(src,kind,frame){
 if(!src||!canGrab()||holds.has(src))return
 if(kind!=='pinch'&&(src.hand||!src.gripSpace&&!src.targetRaySpace||menuHit(src,frame)>=0))return
 for(const h of holds.values())h.paired=true
 holds.set(src,{src,kind,active:false,paired:holds.size>0})
}
function endHold(src,kind){
 if(panelDrag?.src===src&&panelDrag.kind===kind)panelDrag=null
 const h=holds.get(src)
 if(!h||h.kind!==kind)return
 holds.delete(src);gesture=null
 if((h.active||h.paired)&&kind!=='pinch')consumed.set(src,kind)
 if(h.active&&!holds.size)inputNote('Placed · '+zoom.toFixed(2)+'× · '+Math.round(yaw*180/Math.PI)%360+'°')
}
function cancelHolds(){
 for(const h of holds.values()){
  h.active=true
  if(h.kind==='pinch'&&pinches.has(h.src))pinches.get(h.src).armed=false
  endHold(h.src,h.kind)
 }
 gesture=null
}
function triggerStart({inputSource:src}){
 if(src.hand)return
 const grip=grips.get(src)
 if(grip?.down||(src.gamepad?.mapping==='xr-standard'&&src.gamepad.buttons?.[1]?.pressed)){
  if(grip)grip.mixed=true
  blockedSelect.add(src)
 }else blockedSelect.delete(src)
}
function suppressTap(src,kind){
 if(!src)return false
 const h=holds.get(src)
 if(h?.kind===kind&&(h.active||h.paired))return true
 if(consumed.get(src)!==kind)return false
 consumed.delete(src);return true
}
function grabPoint(h,frame){
 const src=h.src
 let p
 if(h.kind==='pinch')p=pinches.get(src)?.point
 else{
  const pose=(src.gripSpace&&frame.getPose?.(src.gripSpace,space))||(src.targetRaySpace&&frame.getPose?.(src.targetRaySpace,space))
  p=pose?.transform.matrix.slice(12,15)
 }
 if(!p||!Array.from(p).every(Number.isFinite))return null
 return [0,4,8].map(i=>anchor[i]*(p[0]-anchor[12])+anchor[i+1]*(p[1]-anchor[13])+anchor[i+2]*(p[2]-anchor[14]))
}
const difference=(a,b)=>a.map((v,i)=>v-b[i])
function grabFrame(points){
 const [a,b]=points
 if(!b)return {mid:a,span:0,angle:0}
 const [x,y,z]=difference(b,a)
 return {mid:a.map((v,i)=>(v+b[i])/2),span:Math.hypot(x,y,z),angle:Math.atan2(-z,x),flat:Math.hypot(x,z)}
}
function updateGrab(frame,now){
 if(!holds.size)return
 if(!canGrab()){cancelHolds();return}
 const sources=Array.from(xr.inputSources),hands=[]
 for(const h of holds.values()){
  if(!sources.includes(h.src)){endHold(h.src,h.kind);continue}
  const p=grabPoint(h,frame)
  if(!p){gesture=null;h.point=null;continue}
  if(!h.point){h.point=p;h.start=p}
  // Ignore tiny tracking jitter during a tap. Neither hand waits on a timer.
  if(!h.active&&!h.paired&&Math.hypot(...difference(p,h.start))<controller.grabSlop/1000)continue
  const alpha=controller.grabSmooth?1-Math.exp(-Math.max(1,now-prev)/controller.grabSmooth):1
  h.point=p.map((v,i)=>h.point[i]+(v-h.point[i])*alpha)
  hands.push(h)
 }
 if(!hands.length)return
 const pair=hands.slice(0,2),current=grabFrame(pair.map(h=>h.point))
 if(pair.length===2&&(current.span<.09||current.flat<.055)){
  for(const h of pair)h.active=true
  gesture=null;return
 }
 if(!gesture||gesture.pair.length!==pair.length||pair.some((h,i)=>h!==gesture.pair[i])){
  const initial=pair.length===1&&!pair[0].active?grabFrame([pair[0].start]):current
  gesture={pair,...initial,center:originMatrix.slice(12,15),yaw,zoom}
 }
 const base=gesture
 if(!base.started){
  base.started=true
  for(const h of pair)h.active=true
  inputNote((pair.length===2?'Resize + rotate':'Move circuit')+' · '+pair[0].kind)
 }
 const angle=pair.length===2?current.angle-base.angle:0
 zoom=pair.length===2?clamp(base.zoom*current.span/base.span,.23,Math.max(15,base.zoom)):base.zoom
 yaw=base.yaw+angle
 // Rotate around the table normal, keeping its tilt and the grabbed pivot.
 const k=zoom/base.zoom,c=Math.cos(angle),s=Math.sin(angle)
 const [x,y,z]=difference(base.center,base.mid),ct=originMatrix[5],st=originMatrix[6]
 const v=ct*y+st*z,w=ct*z-st*y,r=c*w-s*x
 const [mx,my,mz]=current.mid
 const next=[100*(my+k*(ct*v-st*r)),100*(mx+k*(c*x+s*w)),-100*(mz+k*(st*v+ct*r)),placement[3]]
 setPlacement(next,true);tableMoved=true
}
function restoreTable(){
 cancelHolds();setPlacement(defaultPose);yaw=1.29;zoom=1;panX=panZ=0;tableMoved=false
 inputNote('Table reset')
}
let recenterHeld=false
const integratedReplay=new URLSearchParams(location.search).get('integrated')==='1'
function showBrowserFallback(){
 const address=$('browserReplayAddress')
 address.value=location.origin+location.pathname
 $('browserFallback').hidden=false
 $('copyBrowserReplay').onclick=async()=>{
  try{
   await navigator.clipboard.writeText(address.value)
   $('copyBrowserReplay').textContent='Copied'
  }catch{address.select()}
 }
}
$('vr').onclick=async()=>{
 let session
 try{
 if(!navigator.xr||!await navigator.xr.isSessionSupported('immersive-vr')){
  throw Error(integratedReplay?'Headset playback is unavailable in this Total Telemetry window.':'Headset playback is unavailable in this browser.')
 }
 session=await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['local-floor','hand-tracking']})
 await g.makeXRCompatible()
 session.updateRenderState({baseLayer:new XRWebGLLayer(session,g)})
 space=await session.requestReferenceSpace('local');anchor=null;xr=session
 try{floorSpace=await session.requestReferenceSpace('local-floor')}catch{floorSpace=null}
 space.onreset=()=>{anchor=null}
 pinches=new WeakMap();headAim=false;menuOpen=false;menuKey="";recenterHeld=false;prev=0;badgeUntil=0;boardTime=-Infinity;$('msg').textContent=''
 if(typeof report==='function')report('WebXR hand-tracking feature · '+(session.enabledFeatures?Array.from(session.enabledFeatures).includes('hand-tracking')?'enabled':'not granted':'unknown'))
 session.onend=()=>{xr=null;panelDrag=null;holds.clear();gesture=null;anchor=null;floorSpace=null;floorAnchor=null;setPlacement(placement);prev=0;build()}
 session.onselectstart=triggerStart
 grips=new WeakMap();blockedSelect=new WeakSet();faceState=new WeakMap();tableView=null;sticksLatched=false
 session.onsqueezestart=gripStart
 session.onsqueezeend=gripEnd
 session.onselect=selectInput;session.onsqueeze=squeezeInput
 if(t===end)t=0;playing=true;session.requestAnimationFrame(stereo)
 }catch(e){
  if(session)session.end()
  xr=null
  if(integratedReplay)showBrowserFallback()
  error(new Error('VR: '+e.message+' Check the headset and active OpenXR runtime.'))
 }
}
function stereo(now,frame){
 if(!xr)return
 xr.requestAnimationFrame(stereo);let pose=frame.getViewerPose(space);if(!pose)return
 let step=prev?clamp((now-prev)*.09,0,4):1,recenter=false
 let dead=x=>Math.abs(x)>controller.deadZone/100?x:0
 inspectInputs(frame,now,pose)
 const stickShortcut=checkStickClicks()
 if(stickShortcut)recenterHeld=false
 for(let src of xr.inputSources){if(stickShortcut||src.hand||holds.size||panelDrag||src.gamepad?.buttons?.[3]?.pressed)continue;let axes=src.gamepad?.axes;if(!axes?.length)continue
 let x=dead(axes.at(-2)),y=dead(axes.at(-1))
 if(src.handedness==='left'){jump(t+x*.16*step*controller.scrubSpeed/100);recenter=y>.85}
 else if(src.handedness==='right'){if(chase){if(y&&controller.zoomSpeed)changeDistance(y*.13*step*controller.zoomSpeed/100)}else{yaw+=x*.022*step*controller.turnSpeed/100;if(y&&controller.zoomSpeed)zoom=clamp(zoom*Math.exp(-y*.019*step*controller.zoomSpeed/100),.23,15)}}}
 // Some runtimes initially report a zero pose until positional tracking starts.
 const floorPose=floorSpace&&floorAnchor===null?frame.getViewerPose(floorSpace):null
 const trackedHeight=floorPose?Math.round(floorPose.transform.matrix[13]*100):0
 const validHeight=trackedHeight>=35&&trackedHeight<=260
 if(!anchor||(recenterHeld&&!recenter)||validHeight){
 gesture=null
 let m=pose.transform.matrix,angle=Math.atan2(m[8],m[10]),c=Math.cos(angle),s=Math.sin(angle)
 const currentFloor=floorPose||(floorSpace&&frame.getViewerPose(floorSpace))
 const eyeHeight=currentFloor?Math.round(currentFloor.transform.matrix[13]*100):0
 floorAnchor=eyeHeight>=35&&eyeHeight<=260?eyeHeight:null
 setPlacement(placement)
 anchor=[c,0,-s,0,0,1,0,0,s,0,c,0,m[12],m[13],m[14],1]}
 recenterHeld=recenter
 updateGrab(frame,now);movePanel(frame,step)
 headPosition=Array.from(pose.transform.matrix.slice(12,15))
 tick(now);prepareMenu(frame,pose);let layer=xr.renderState.baseLayer;g.bindFramebuffer(g.FRAMEBUFFER,layer.framebuffer);g.clearColor(.025,.046,.075,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT)
 for(let v of pose.views){
  let r=layer.getViewport(v);g.viewport(r.x,r.y,r.width,r.height)
  const vp=mul(v.projectionMatrix,v.transform.inverse.matrix)
  drawChart(vp);draw(mul(vp,worldMatrix));drawBoard(vp);drawMenu(vp);drawFingers(vp)
  if(now<badgeUntil){
   g.disable(g.DEPTH_TEST);g.uniform1f(opacity,1)
   g.uniformMatrix4fv(uniform,false,mul(vp,pose.transform.matrix));drawBuffer(3);g.enable(g.DEPTH_TEST)
  }
 }
}
setupController()
load(demo);requestAnimationFrame(desktop)





if(location.protocol==='http:'){
 fetch('handoff.json').then(async response=>{
  if(!response.ok)return
  const {laps,elevation}=await response.json()
  if(elevation){
   try{terrainProfiles.set(laps[0].track,referenceLine(elevation))}
   catch{ /* Keep the recorded GPS trace when elevation geometry is unusable. */ }
  }
  load(laps)
 }).catch(error)
}
