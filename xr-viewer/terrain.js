'use strict'
// Closed polyline in LMU world metres. Smooth Y by distance, independent of car speed.
function referenceLine(lap){
 const s=lap.samples
 if(lap.game!=='LMU'||!Array.isArray(s)||s.length<100||s.length>50000||
    s.some(p=>!Array.isArray(p)||p.length!==7||!p.slice(1,4).every(Number.isFinite)))
  throw Error('Select a full 3D LMU lap from the XR recorder.')
 const line=[]
 let length=0
 for(let i=0;i<s.length;i++){
  const [,x,y,z]=s[i],next=s[(i+1)%s.length]
  const ds=Math.hypot(next[1]-x,next[3]-z)
  if(ds>50)throw Error('Reference lap is incomplete.')
  if(ds>0.01){line.push({x,y,z,start:length,ds});length+=ds}
 }
 if(length<400||length>50000)throw Error('Invalid reference length.')
 const n=Math.ceil(length/5),points=[]
 let i=0
 for(let j=0;j<n;j++){
  const d=j*length/n
  while(i+1<line.length&&line[i+1].start<=d)i++
  const a=line[i],b=line[(i+1)%line.length],u=(d-a.start)/a.ds
  points.push([a.x+u*(b.x-a.x),a.y+u*(b.y-a.y),a.z+u*(b.z-a.z)])
 }
 return points.map(([x,y,z],j)=>[x,[1,4,6,4,1].reduce((sum,w,k)=>sum+w*points[(j+k+n-2)%n][1],0)/16,z])
}
function project(line,x,z){
 let d2=Infinity,y,index
 for(let i=0;i<line.length;i++){
  const a=line[i],b=line[(i+1)%line.length],dx=b[0]-a[0],dz=b[2]-a[2]
  const u=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz||1)))
  const e=(x-a[0]-u*dx)**2+(z-a[2]-u*dz)**2
  if(e<d2){d2=e;y=a[1]+u*(b[1]-a[1]);index=i+u}
 }
 return {d2,y,index}
}
function reconstruct(lap,line){
 if(!line||lap.game!=='LMU'||!lap.samples.every(p=>p[2]===null))return lap
 // Legacy GPS exports use the opposite Z sign. Test both against the same reference.
 const s=lap.samples
 function score(sign){
  let sum=0
  for(let i=0;i<s.length;i+=Math.ceil(s.length/64))sum+=project(line,s[i][1],s[i][3]*sign).d2
  return sum
 }
 const sign=score(1)<=score(-1)?1:-1
 let prev,progress=0,error=0
 const samples=[]
 for(const p of s){
  const z=p[3]*sign,q=project(line,p[1],z)
  if(q.d2>25*25)return lap
  if(prev!==undefined){
   let step=q.index-prev
   step-=Math.round(step/line.length)*line.length
   if(step>12||step< -3)return lap
   progress+=step
  }
  error+=q.d2;prev=q.index
  const row=p.slice();row[2]=q.y;row[3]=z;samples.push(row)
 }
 if(Math.abs(progress/line.length-1)>.025||error/s.length>100)return lap
 return {...lap,samples,reconstructed:true}
}

const terrainProfiles=new Map()
