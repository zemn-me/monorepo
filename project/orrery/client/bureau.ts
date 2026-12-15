// The bureau faces into the room. Within it, +x runs along the wall and +z toward the writer.
function buildChartBureau({T,scene,clock,oak,brass,black,paper,mat,surface,boardGeometry,targets}) {
  const cabinet=new T.Group();cabinet.position.set(3.74,0,.16);cabinet.rotation.y=-Math.PI/2;scene.add(cabinet);
  const finish=surface(1024,1024,c=>{
    c.drawImage(oak.image,0,0,1024,1024);c.globalCompositeOperation='multiply';
    c.fillStyle='#976e52';c.fillRect(0,0,1024,1024);
  }).texture;
  finish.wrapS=finish.wrapT=T.RepeatWrapping;
  const wood=mat(0xffffff,{map:finish,roughness:.41}),line=mat(0x402e23),pearl=mat(0xd4ba88),felt=mat(0x253c35);
  function piece(g,m,x,y,z,parent=cabinet){
    const o=new T.Mesh(g,m);o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;parent.add(o);return o;
  }
  function board(x,y,z,w,h,d,m=wood,parent=cabinet){
    const o=piece(boardGeometry(w,h,d),m,x,y,z,parent);o.scale.set(w,h,d);return o;
  }
  function plate(x,y,z,w,h,texture,parent=cabinet){
    return piece(new T.PlaneGeometry(w,h),mat(0xffffff,{map:texture,roughness:.42}),x,y,z,parent);
  }
  function rod(a,b,r,m,parent=cabinet){
    const v=new T.Vector3(...a),dest=new T.Vector3(...b),delta=dest.clone().sub(v);
    const o=piece(new T.CylinderGeometry(r,r,delta.length(),10),m,0,0,0,parent);
    o.position.copy(v.add(dest).multiplyScalar(.5));o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return o;
  }
  function bead(x,y,z,r,m,parent=cabinet){
    return piece(new T.SphereGeometry(r,18,12),m,x,y,z,parent);
  }
  // Raised centre and stepped shoulders form one continuous clock case.
  board(0,1.48,.055,2.21,1.45,.09);
  for(const x of [-1.10,-.43,.43,1.10]){
    const top=Math.abs(x)>.8?2.24:2.48;
    board(x,(top+.75)/2,.12,.083,top-.75,.14);
    for(const dx of [-.025,.025])board(x+dx,(top+.80)/2,.194,.005,top-.82,.005,line);
    board(x,1.23,.163,.097,.043,.095);
  }
  for(const x of [-.766,.766]){
    for(const [y,w,h,d] of [[2.18,.67,.07,.20],[2.235,.76,.043,.24],[1.31,.64,.047,.21]])board(x,y,.12,w,h,d);
  }
  board(0,1.83,.112,.83,1.20,.115);
  const hood=new T.Shape();hood.moveTo(-.46,2.38);hood.lineTo(-.46,2.49);
  hood.bezierCurveTo(-.26,2.49,-.21,2.68,0,2.68);hood.bezierCurveTo(.21,2.68,.26,2.49,.46,2.49);hood.lineTo(.46,2.38);hood.closePath();
  piece(new T.ExtrudeGeometry(hood,{depth:.11,bevelEnabled:true,bevelSegments:3,bevelSize:.013,bevelThickness:.012}),wood,0,0,.085);
  board(0,2.40,.152,.94,.038,.16);
  for(const x of [-.377,.377])board(x,1.89,.177,.010,.91,.005,pearl);
  bead(0,2.56,.21,.035,brass);
  clock.position.set(3.535,1.99,.16);
  // Each door has a book-matched botanical stem crossed by arcs from an armillary sphere.
  function glass(reverse){
    return surface(480,660,(c,w,h)=>{
      if(reverse){c.translate(w,0);c.scale(-1,1)}
      const ground=c.createLinearGradient(0,0,w,h);
      ground.addColorStop(0,'#8caba2');ground.addColorStop(.4,'#aec3ad');ground.addColorStop(.68,'#5e8a85');ground.addColorStop(1,'#365c60');c.fillStyle=ground;c.fillRect(0,0,w,h);
      const paths=[];
      function cell(d,color){const p=new Path2D(d);c.fillStyle=color;c.fill(p);paths.push(p);}
      cell('M0 443 Q190 425 480 118 L480 170 Q220 455 0 481Z','#c68e4b');
      cell('M0 531 Q218 478 480 198 L480 213 Q221 511 0 549Z','#d7bb78');
      cell('M124 660 C136 480 172 339 286 199 C209 345 163 492 148 660Z','#45635b');
      cell('M173 443 Q85 427 74 332 Q158 353 173 443Z','#81946e');
      cell('M208 358 Q263 275 348 264 Q299 347 208 358Z','#adb080');
      cell('M263 235 Q223 193 248 140 Q282 176 263 235Z','#a66f55');
      const orb=new Path2D();orb.arc(297,166,39,0,Math.PI*2);c.fillStyle='#d5a05e';c.fill(orb);paths.push(orb);
      let n=9161;const random=()=>((n=n*16807%2147483647)/2147483647);
      for(let i=0;i<14000;i++){c.fillStyle=random()>.5?'rgba(255,247,216,.085)':'rgba(32,54,50,.07)';c.fillRect(random()*w,random()*h,random()*5+1,random()*9+1)}
      c.strokeStyle='#393c37';c.lineWidth=5;paths.forEach(p=>c.stroke(p));
      c.lineWidth=4;for(const x of [19,461]){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke()}
      for(const y of [24,636]){c.beginPath();c.moveTo(0,y);c.lineTo(w,y);c.stroke()}
    }).texture;
  }
  for(const sign of [-1,1]){
    const x=sign*.765;
    for(const dx of [-.283,.283])board(x+dx,1.747,.163,.036,.823,.069);
    for(const y of [1.352,2.14])board(x,y,.163,.60,.044,.069);
    plate(x,1.746,.18,.532,.746,glass(sign>0));
    for(const y of [1.46,2.02])board(x+sign*.278,y,.20,.018,.060,.012,brass);
    bead(x-sign*.255,1.54,.214,.016,brass);
  }
  // Open pigeonholes and folded letters in the shadow beneath the leafy glass.
  board(0,.997,.117,2.14,.455,.045,wood);
  for(const y of [.807,1.061,1.265])board(0,y,.191,2.13,.023,.23);
  for(const x of [-1.055,-.76,-.47,.47,.76,1.055])board(x,1.035,.19,.026,.455,.23);
  for(const [i,x] of [-.91,-.60,.60,.91].entries()){
    for(let k=0;k<2+i%3;k++){
      const slip=board(x,.833+k*.009,.215,.20,.007,.151,paper);slip.rotation.y=.025*Math.sin(i*3+k);
    }
  }
  // A fan-shaped scale shares the clock case. Its brass pointer reads hours of sunlight.
  const scale=surface(820,292,(c,w,h)=>{
    c.fillStyle='#252f2d';c.fillRect(0,0,w,h);c.textAlign='center';c.fillStyle='#e3d4a5';
    c.font='28px Georgia';c.fillText('DURATION OF DAYLIGHT',410,44);
    c.strokeStyle='#b69a65';c.lineWidth=2;c.strokeRect(9,9,w-18,h-18);
    for(let i=0;i<=24;i++){const a=(i-12)*Math.PI/36,dx=Math.sin(a),dy=-Math.cos(a);
      c.beginPath();c.moveTo(410+dx*231,325+dy*231);c.lineTo(410+dx*(i%3?221:211),325+dy*(i%3?221:211));c.stroke();
      if(i%6===0){c.font='25px Georgia';c.fillText(i+'h',410+dx*183,330+dy*183);}
    }
  }).texture;
  plate(0,1.445,.181,.68,.242,scale);
  const pivot=new T.Group();pivot.position.set(0,1.445+.121-325*.68/820,.193);cabinet.add(pivot);
  board(0,.129,0,.006,.125,.006,brass,pivot);bead(0,0,0,.013,brass,pivot);
  // Flat-file drawers flank a clear kneehole, with their chart rolls stored lengthwise.
  const drawers=[];
  for(const sign of [-1,1]){
    const x=sign*.824;
    for(const dx of [-.215,.215])board(x+dx,.36,.32,.020,.68,.61);
    board(x,.36,.023,.43,.68,.026);
    for(const y of [.15,.30,.45,.60])board(x,y,.30,.421,.014,.56);
    board(x,.046,.32,.49,.073,.65);
    for(let i=0;i<3;i++){
      const drawer=new T.Group();drawer.position.set(x,.232+.151*i,.64);cabinet.add(drawer);
      const face=board(0,0,.018,.443,.14,.032,wood,drawer);
      board(0,-.049,-.145,.402,.014,.29,felt,drawer);
      for(const dx of [-.205,.205])board(dx,-.009,-.145,.014,.09,.29,wood,drawer);
      board(0,-.026,-.16,.34,.024,.23,paper,drawer);
      board(0,.009,.039,.102,.046,.009,brass,drawer);
      board(0,.009,.046,.078,.029,.004,paper,drawer);
      const handle=rod([-.042,-.027,.059],[.042,-.027,.059],.006,brass,drawer);
      for(const dx of [-.042,.042])rod([dx,-.027,.031],[dx,-.027,.059],.005,brass,drawer);
      const record={drawer,open:false};drawers.push(record);
      for(const hit of [face,handle]){hit.userData.chartDrawer=record;targets.push(hit)}
    }
  }
  return {
    setDaylight(latitude,declination){
      const limit=Math.max(-1,Math.min(1,-Math.tan(latitude*Math.PI/180)*Math.tan(declination)));
      const hours=24*Math.acos(limit)/Math.PI;
      pivot.rotation.z=-(hours-12)*Math.PI/36;
      pivot.userData.daylightHours=hours;
    },
    animate(dt){
      for(const {drawer,open} of drawers){const to=open ? .94 : .64;drawer.position.z+=Math.sign(to-drawer.position.z)*Math.min(Math.abs(to-drawer.position.z),dt*.75)}
    }
  };
}
