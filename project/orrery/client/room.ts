// All room dimensions are in metres, with the floor at y = 0.
async function createReadingRoom(session, sound) {
  const T = AFRAME.THREE, stage = document.querySelector('#stage');
  const renderer = new T.WebGLRenderer({antialias:true, powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2.5));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.15;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,.035,80);
  const rig=new T.Group();scene.add(rig);rig.add(camera);
  const loader=new T.TextureLoader();
  const [oak,floorMap,rugPhoto,plaster,hide,glassReflection,landscape]=await Promise.all([loader.loadAsync('materials/walnut.jpg'),loader.loadAsync('materials/floorboards.jpg'),loader.loadAsync('materials/silk-carpet.jpg'),loader.loadAsync('materials/plaster.jpg'),loader.loadAsync('materials/writing-leather.jpg'),loader.loadAsync('materials/glass-reflection.jpg'),new T.CubeTextureLoader().setPath('materials/').loadAsync(['posx','negx','posy','negy','posz','negz'].map(face=>face+'.jpg'))]);
  oak.colorSpace=landscape.colorSpace=T.SRGBColorSpace;
  glassReflection.colorSpace=T.SRGBColorSpace;
  scene.background=new T.Color();scene.environment=landscape;scene.environmentIntensity=.37;
  oak.wrapS=oak.wrapT=T.RepeatWrapping;oak.anisotropy=8;
  floorMap.colorSpace=T.SRGBColorSpace;floorMap.wrapS=floorMap.wrapT=T.RepeatWrapping;floorMap.anisotropy=8;floorMap.repeat.set(3,2.6);
  oak.repeat.set(1,1);
  const mat=(color,params={})=>new T.MeshStandardMaterial({color,roughness:.72,...params});
  const timber=mat(0xf3e2d0,{map:oak,roughness:.39}),dark=mat(0xcfc1b3,{map:oak,roughness:.46}),trim=mat(0xdfc7ac,{map:oak,roughness:.42});
  for(const tex of [plaster,hide]){tex.colorSpace=T.SRGBColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=8;}
  plaster.repeat.set(2,1);
  const green=mat(0xffffff,{map:plaster,roughness:.95}),panelGreen=mat(0x516859),cream=mat(0xe5dac3),paper=mat(0xf3e4c3);
  const brass=mat(0xc5a15f,{metalness:.78,roughness:.26}),black=mat(0x302c25),leather=mat(0x853e28,{roughness:.49});
  const cube=new T.BoxGeometry(),sphere=new T.SphereGeometry(1,32,24),cylinder=new T.CylinderGeometry(1,1,1,40);
  const batches=new Map(), transform=new T.Object3D();
  function solid(geo,m,x,y,z,w,h,d,rx=0,ry=0,rz=0){
    transform.position.set(x,y,z);transform.scale.set(w,h,d);transform.rotation.set(rx,ry,rz);transform.updateMatrix();
    if(!batches.has(geo))batches.set(geo,new Map());
    const group=batches.get(geo);if(!group.has(m))group.set(m,[]);
    group.get(m).push(transform.matrix.clone());
  }
  // Cut faces from different parts of the veneer and run the grain along the board.
  let boardIndex=0;
  function boardGeometry(w,h,d){
    const geometry=cube.clone(),uv=geometry.attributes.uv,pos=geometry.attributes.position;
    const sizes=[w,h,d],off=(++boardIndex*.381966)%1,offsetY=(boardIndex*.618034)%1;
    for(let i=0;i<pos.count;i++){
      const face=Math.floor(i/8),axes=[0,1,2].filter(a=>a!==face).sort((a,b)=>sizes[b]-sizes[a]);
      const xyz=[pos.getX(i)*w,pos.getY(i)*h,pos.getZ(i)*d];
      uv.setXY(i,off+xyz[axes[0]]*.65,offsetY+xyz[axes[1]]*.70);
    }
    return geometry;
  }
  const box=(m,x,y,z,w,h,d,...angles)=>solid(m.map===oak?boardGeometry(w,h,d):cube,m,x,y,z,w,h,d,...angles),ball=(m,x,y,z,w,h,d)=>solid(sphere,m,x,y,z,w,h,d),disc=(m,x,y,z,r,h)=>solid(cylinder,m,x,y,z,r,h,r);
  function mesh(geo,m,x,y,z){const o=new T.Mesh(geo,m);o.position.set(x,y,z);scene.add(o);return o}
  function torus(x,y,z,r,tube,rx,ry,rz,m=brass){
    const o=mesh(new T.TorusGeometry(r,tube,12,144),m,x,y,z);o.rotation.set(rx,ry,rz);return o;
  }
  function surface(w,h,paint){
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d');paint(ctx,w,h);
    const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=8;
    return {ctx,texture};
  }
  function picture(x,y,z,w,h,texture,angle=0){
    const o=mesh(new T.PlaneGeometry(w,h),mat(0xffffff,{map:texture}),x,y,z);
    o.rotation.x=angle;return o;
  }
  let seed=211;function rand(){seed=(16807*seed)%2147483647;return seed/2147483647}
  // Plaster, painted wainscot, cornice and exposed casement in a complete shell.
  box(mat(0xbaa180,{map:floorMap}),0,-.06,0,7.8,.12,6.8);
  box(cream,0,3.55,0,7.8,.12,6.8);
  box(green,-3.9,1.75,0,.14,3.5,6.8);box(green,3.9,1.75,0,.14,3.5,6.8);
  box(green,0,1.75,3.4,7.8,3.5,.13);
  for(const [x,y,w,h] of [[-3.58,1.75,.64,3.5],[1.53,1.75,4.74,3.5],[-2.05,.45,2.42,.9],[-2.05,3.32,2.42,.36]])
    box(green,x,y,-3.4,w,h,.14);
  for(const z of [-3.29,3.29]){
    box(panelGreen,0,.46,z,7.75,.92,.08);
    for(let j=-4;j<=4;j++)box(green,j*.88,.46,z-Math.sign(z)*.05,.055,.78,.04);
    for(const [y,h,depth,m] of [[.1,.18,.13,trim],[.92,.075,.16,trim],[3.39,.13,.20,cream],[3.29,.055,.15,cream]])
      box(m,0,y,z,7.8,h,depth);
  }
  for(const x of [-3.8,3.8]){
    box(panelGreen,x,.47,0,.08,.94,6.7);
    for(let i=-3;i<=3;i++)box(green,x-Math.sign(x)*.05,.47,i*.9,.04,.8,.055);
    for(const [y,h,d,m] of [[.1,.18,.13,trim],[.92,.075,.16,trim],[3.39,.14,.19,cream],[3.29,.05,.15,cream]])
      box(m,x,y,0,d,h,6.72);
  }
  // The joinery projects 38 mm from the plaster. Rails butt against the stiles.
  const sashZ=-3.352,sillY=.91,sillHeight=.09,sillTop=sillY+sillHeight/2;
  for(let i=0;i<=4;i++)box(cream,-3.27+i*.61,.91+1.5*.745,sashZ,i===0||i===4?.095:.041,3*.745+.10,.12);
  for(let col=0;col<4;col++){
    const left=-3.27+col*.61+(col===0?.095:.041)/2;
    const right=-3.27+(col+1)*.61-(col===3?.095:.041)/2;
    for(let row=0;row<=3;row++){
      box(cream,(left+right)/2,.91+row*.745,sashZ,right-left,row===0||row===3?.10:.044,.12);
    }
  }
  box(timber,-2.05,sillY,-3.26,2.68,sillHeight,.39);
  const door=new T.Group();door.position.set(-1.48,.015,3.13);scene.add(door);
  for(const x of [-1.54,-.51])box(trim,x,1.11,3.16,.08,2.22,.14);
  box(trim,-1.026,2.24,3.16,1.12,.09,.14);
  function doorPanel(material,x,y,z,w,h,d){
    const part=new T.Mesh(cube,material);part.position.set(x,y,z);part.scale.set(w,h,d);door.add(part);return part;
  }
  doorPanel(timber,.45,1.08,0,.92,2.16,.07);
  for(const x of [.245,.655])for(const y of [.55,1.58])doorPanel(dark,x,y,-.041,.33,.83,.025);
  const doorknob=new T.Mesh(sphere,brass);doorknob.position.set(.81,1.05,-.084);doorknob.scale.set(.039,.039,.05);door.add(doorknob);
  // Framed celestial print, drawn as an engraved polar chart on paper.
  const chart=surface(800,1050,(c,w,h)=>{
    c.fillStyle='#eee1c3';c.fillRect(0,0,w,h);c.strokeStyle='#726746';c.lineWidth=2;c.strokeRect(24,24,w-48,h-48);
    c.textAlign='center';c.fillStyle='#332f26';c.font='46px Georgia';c.fillText('Astrological Chart',400,120);
    c.font='18px monospace';c.fillText('Z E M N . M E   /   N O V E M B E R   2 0 2 6',400,170);
    c.save();c.translate(400,545);
    for(let j=1;j<=10;j++){c.beginPath();c.arc(0,0,j*31,0,Math.PI*2);c.stroke()}
    for(let j=0;j<180;j++){c.rotate(Math.PI/90);c.beginPath();c.moveTo(j%15===0?25:299,0);c.lineTo(315,0);c.stroke()}
    for(let j=0;j<480;j++){const a=rand()*Math.PI*2,r=Math.sqrt(rand())*290;c.fillRect(r*Math.cos(a),r*Math.sin(a),2+rand()*2,2+rand()*2)}
    c.restore();c.font='italic 25px Georgia';c.fillText('Celestial bodies and orbital debris',400,937);
  }).texture;
  function frame(x,y,w,h,texture){
    box(dark,x,y,-3.24,w+.095,h+.095,.085);box(brass,x,y,-3.19,w+.028,h+.028,.028);
    picture(x,y,-3.17,w,h,texture);
  }
  frame(.73,2.12,.60,.79,chart);
  const arms=await loader.loadAsync('materials/shadwell-shield.svg');
  arms.colorSpace=T.SRGBColorSpace;arms.anisotropy=8;
  const shield=mesh(new T.PlaneGeometry(1.04,1.02),mat(0xffffff,{
    map:arms,alphaTest:.5,roughness:.54,metalness:.18
  }),-.23,2.17,-3.204);
  const plaque=new T.Shape();
  plaque.moveTo(-.51,.49);plaque.lineTo(.51,.49);plaque.bezierCurveTo(.51,.02,.39,-.28,0,-.5);
  plaque.bezierCurveTo(-.39,-.28,-.51,.02,-.51,.49);
  mesh(new T.ExtrudeGeometry(plaque,{depth:.038,bevelEnabled:true,bevelSegments:3,bevelSize:.012,bevelThickness:.009,curveSegments:32}),dark,-.23,2.17,-3.266);
  // Bay of library shelves. Each labelled folio chooses a real archive year.
  const targets=[], shelfX=2.37,shelfZ=-3.04;
  box(dark,shelfX,1.43,-3.27,2.42,2.82,.08);
  for(const dx of [-1.18,1.18])box(timber,shelfX+dx,1.44,shelfZ,.105,2.86,.5);
  for(const y of [.17,.80,1.32,1.86,2.4,2.85])box(timber,shelfX,y,shelfZ,2.44,.09,.54);
  box(trim,shelfX,2.92,shelfZ,2.62,.12,.64);
  const bindings=['#584239','#3e5043','#334451','#79523d','#654049','#8c7551'];
  doorknob.userData.action='leave';targets.push(doorknob);
  const cloth=bindings.map(s=>mat(s));
  // A shelf lip, a short ogee cornice, and raised spine bands catch the window light.
  for(const y of [.17,.80,1.32,1.86,2.4,2.85])box(trim,shelfX,y+.019,-2.752,2.445,.026,.031);
  box(trim,shelfX,2.995,-3.04,2.67,.035,.67);
  for(const dx of [-1.18,1.18]){
    box(trim,shelfX+dx,1.45,-2.767,.112,2.85,.03);
    for(const side of [-.039,.039])box(dark,shelfX+dx+side,1.45,-2.746,.011,2.76,.012);
  }
  const measure=document.createElement('canvas').getContext('2d');
  // Two printed pages per leaf, with 0.11 mm paper and a separate allowance for the cover.
  const leafCaliper=.00011;
  const thickness=(pages,cover)=>cover+Math.ceil(pages/2)*leafCaliper;
  function paginate(label,paragraphs){
    const c=measure;c.font='35px Georgia';
    const lines=paragraphs.flatMap(p=>[...wrap(c,p,643),'']);const pages=[];
    for(let i=0;i<lines.length;i+=14)pages.push(lines.slice(i,i+14));
    const result=[];for(let i=0;i<pages.length;i+=2)result.push({label,pages:pages.slice(i,i+2)});
    return result;
  }
  function edition(spreads,cover){
    const pages=spreads.reduce((sum,spread)=>sum+spread.pages.length,0);
    return {spreads,pages,cover,depth:thickness(pages,cover)};
  }
  const annuals=new Map(years.map(year=>{
    measure.font='35px Georgia';
    const spreads=archive.filter(e=>e.year===year).flatMap(e=>{
      const lines=wrap(measure,e.description||e.title,643),sections=[];
      for(let j=0;j<lines.length;j+=14)sections.push({label:e.month+' '+e.year,pages:[wrap(measure,e.title,643),lines.slice(j,j+14)]});
      return sections;
    });
    const pages=spreads.reduce((sum,spread)=>sum+spread.pages.length,0);
    const format=pages<=4?{kind:'leaflet',width:.105,height:.148,cover:.00016}
      :pages<=12?{kind:'pamphlet',width:.148,height:.21,cover:.00055}
      :{kind:'annual',width:.210,height:.297,cover:.0024};
    return [year,{...edition(spreads,format.cover),...format}];
  }));
  const texts=new Map(Object.entries(manuscripts).map(([title,paragraphs])=>[
    title,edition(paginate(title,paragraphs),title==='Letter to Kasimir'?.00055:.0012)
  ]));
  function volume(x,y,z,w,h,m){
    box(m,x,y+h/2,z,w,h,.27);
    for(const t of [.12,.84,.90])box(brass,x,y+h*t,z+.137,w*.84,.006,.006);
  }
  for(let row=0;row<5;row++){
    if(row===2||row===3)continue;
    const y=[.215,.845,1.365,1.905,2.445][row];
    let x=1.28;
    while(x<3.4){const referencePages=2*Math.round(160+rand()*480),w=thickness(referencePages,.004),h=.21+rand()*(row===4?.13:.22);volume(x+w/2,y,-2.97,w,h,cloth[Math.floor(rand()*cloth.length)]);x+=w+.008}
  }
  const spineTex=surface(1024,512,(c)=>{
    years.forEach((year,i)=>{const x=(i%9)*112,y=Math.floor(i/9)*256;
      const ed=annuals.get(year);
      if(ed.kind!=='annual'){
        const leaflet=ed.kind==='leaflet';
        c.fillStyle=leaflet?'#e6dbbb':'#879685';c.fillRect(x,y,112,256);
        c.fillStyle='#494638';c.textAlign='center';c.font='14px Georgia';
        c.fillText(leaflet?'FIELD NOTE':'CHRONICLE',x+56,y+62);
        c.fillRect(x+15,y+77,82,1);c.font='bold 34px Georgia';c.fillText(year,x+56,y+122);
        c.font='16px Georgia';c.fillText(ed.pages+' pp.',x+56,y+162);
        c.fillStyle='#978969';c.fillRect(x+4,y+2,1,252);
        if(!leaflet)for(const y0 of [54,202])c.fillRect(x+2,y+y0,5,2);
        return;
      }
      c.fillStyle=bindings[i%6];c.fillRect(x,y,112,256);
      c.save();c.globalAlpha=.36;c.globalCompositeOperation='soft-light';c.drawImage(hide.image,x,y,112,256);c.restore();
      const crown=c.createLinearGradient(x,0,x+112,0);crown.addColorStop(0,'rgba(16,9,3,.6)');crown.addColorStop(.2,'rgba(251,234,200,.14)');crown.addColorStop(.58,'transparent');crown.addColorStop(1,'rgba(10,7,4,.52)');c.fillStyle=crown;c.fillRect(x,y,112,256);
      c.strokeStyle='#b09a68';c.lineWidth=2;c.strokeRect(x+7,y+8,98,240);
      c.fillStyle='#e4cea0';c.textAlign='center';c.font='14px Georgia';c.fillText('ARCHIVE',x+56,y+81);
      c.font='bold 33px Georgia';c.fillText(year,x+56,y+129);
      c.fillRect(x+40,y+147,32,1);c.font='12px Georgia';c.fillText(annuals.get(year).pages+' pp.',x+56,y+174);
    });
  }).texture;
  const tilt=-.20;
  for(const base of [1.365,1.905]){
    box(timber,shelfX,base+.15*Math.cos(tilt),-2.91+.15*Math.sin(tilt),2.20,.30,.014,tilt);
    box(trim,shelfX,base+.006,-2.889,2.20,.012,.013);
  }
  years.forEach((year,i)=>{
    const ed=annuals.get(year),w=ed.width,h=ed.height,x=1.385+(i%9)*.244,base=i<9?1.905:1.365;
    // The sloping rack supports each format with its date facing the reader.
    const normal=new T.Vector3(0,-Math.sin(tilt),Math.cos(tilt));
    const z=-2.902+h*Math.sin(tilt)/2+ed.depth/2;
    const binding=mesh(cube,ed.kind==='leaflet'?paper:cloth[i%6],x,base+h*Math.cos(tilt)/2+ed.depth*Math.abs(Math.sin(tilt))/2,z);
    binding.rotation.x=tilt;binding.scale.set(w,h,ed.depth);
    const geom=new T.PlaneGeometry(w,h),uv=geom.attributes.uv;
    for(let j=0;j<4;j++)uv.setXY(j,((i%9)*112+uv.getX(j)*112)/1024,1-(Math.floor(i/9)*256+(1-uv.getY(j))*256)/512);
    const face=mesh(geom,mat(0xffffff,{map:spineTex}),0,0,0);
    face.position.copy(binding.position).addScaledVector(normal,ed.depth/2+.0001);face.rotation.x=tilt;
    Object.assign(face.userData,{year,body:binding,edition:ed});targets.push(face);
  });
  // Preserve the knotted pile and borders at full resolution, including contact under the furniture.
  const carpet=surface(2048,1320,(c,w,h)=>{
    c.drawImage(rugPhoto.image,0,0,w,h);
    function occlusion(x,z,rx,rz,opacity){
      c.save();c.translate((x/5.25+.5)*w,((z-.05)/3.38+.5)*h);
      c.scale(rx*w/5.25,rz*h/3.38);
      const shadow=c.createRadialGradient(0,0,0,0,0,1);
      shadow.addColorStop(0,'rgba(24,15,12,'+opacity+')');shadow.addColorStop(1,'rgba(24,15,12,0)');
      c.fillStyle=shadow;c.fillRect(-1,-1,2,2);c.restore();
    }
    occlusion(0,-.75,1.75,1.12,.56);
    for(const x of [-1.12,1.12])for(const z of [-1.13,-.37])occlusion(x,z,.18,.15,.82);
  }).texture;
  picture(0,.009,.05,5.25,3.38,carpet,-Math.PI/2);
  // Writing desk with moulded edge, tapered turned legs and brass drawer pulls.
  const dz=-.75,top=.82;
  // Mill the bullnose edge and recessed lower bead as a continuous oval profile.
  function routedTop(w,d,height){
    const sections=[[-.047,.015],[-.044,.007],[-.038,.003],[-.032,.007],[-.027,.013],[-.018,.015],[.012,0],[.028,0],[.039,.004],[.046,.014]];
    const outline=(inset)=>{
      const pts=[],rad=.028;
      for(const [cx,cz,start] of [[w/2-inset-rad,d/2-inset-rad,0],[-w/2+inset+rad,d/2-inset-rad,Math.PI/2],[-w/2+inset+rad,-d/2+inset+rad,Math.PI],[w/2-inset-rad,-d/2+inset+rad,1.5*Math.PI]])
        for(let j=0;j<=5;j++){const a=start+j*Math.PI/10;pts.push([cx+rad*Math.cos(a),cz+rad*Math.sin(a)])}
      return pts;
    };
    const vertices=[],uv=[],indices=[];
    for(const [y,inset] of sections){
      const loop=outline(inset);for(let i=0;i<=loop.length;i++){const [x,z]=loop[i%loop.length];vertices.push(x,y,z);uv.push((x+z)*.66+.21,y*2+.2);}
    }
    const count=outline(0).length+1;
    for(let k=1;k<sections.length;k++)for(let j=0;j<count-1;j++){const a=(k-1)*count+j,b=a+count;indices.push(a,b,a+1,a+1,b,b+1);}
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(indices);geo.computeVertexNormals();
    const molding=mesh(geo,timber,0,height,dz);molding.material.side=T.DoubleSide;
  }
  routedTop(2.58,1.04,top);
  box(timber,0,top+.033,dz,2.551,.029,1.011);box(trim,0,.757,dz,2.49,.045,.97);
  box(dark,0,.66,dz,2.32,.17,.86);
  // A gilt-tooled leather writing insert is let into the walnut top.
  const tooling=surface(1024,540,(c,w,h)=>{
    c.drawImage(hide.image,0,0,w,h);
    for(const inset of [10,13,23]){c.strokeStyle='#948157';c.lineWidth=inset===13?1:2;c.strokeRect(inset,inset,w-2*inset,h-2*inset);}
    for(const x of [28,w-28])for(const y of [28,h-28]){c.strokeStyle='#a08b5e';c.beginPath();c.arc(x,y,5,0,Math.PI*2);c.stroke();}
  }).texture;
  picture(0,.8685,dz,2.32,.82,tooling,-Math.PI/2);
  const drawers=[];
  const cards=[
    ['THOMAS SHADWELL','Computer security','thomas@shadwell.im'],
    ['CURRICULUM VITAE','Member of Technical Staff','OpenAI · Computer security'],
    ['LIBRARY CATALOGUE','Annual volumes, 2009–2026','Essays and correspondence at the side table.']
  ];
  for(const [i,x] of [-.78,0,.78].entries()){
    const drawer=new T.Group();scene.add(drawer);drawer.position.set(x,.66,dz+.44);
    const front=new T.Mesh(boardGeometry(.73,.14,.035),timber);front.scale.set(.73,.14,.035);drawer.add(front);
    const backplate=new T.Mesh(sphere,brass);backplate.position.z=.020;backplate.scale.set(.039,.038,.006);drawer.add(backplate);
    const handle=new T.Mesh(sphere,brass);handle.position.z=.037;handle.scale.set(.029,.023,.025);drawer.add(handle);
    function board(x,y,z,w,h,d){
      const piece=new T.Mesh(cube,dark);piece.position.set(x,y,z);piece.scale.set(w,h,d);drawer.add(piece);
    }
    board(0,-.053,-.20,.70,.018,.41);board(-.34,0,-.20,.017,.10,.41);board(.34,0,-.20,.017,.10,.41);board(0,0,-.405,.70,.10,.018);
    const card=surface(900,445,(c,w,h)=>{
      c.fillStyle='#eee1c2';c.fillRect(0,0,w,h);c.strokeStyle='#837256';c.strokeRect(17,17,w-34,h-34);
      c.textAlign='center';cards[i].forEach((line,k)=>{c.fillStyle='#343a31';c.font=(k===0?'36px':'italic 34px')+' Georgia';c.fillText(line,w/2,120+k*88,w-65)});
    });
    const slip=new T.Mesh(new T.PlaneGeometry(.48,.24),mat(0xffffff,{map:card.texture}));
    slip.position.set(0,-.04,-.20);slip.rotation.x=-Math.PI/2;drawer.add(slip);
    for(const piece of [front,handle]){piece.userData.drawer=i;targets.push(piece)}
    drawers.push({drawer,open:false,travel:0});
  }
  for(const x of [-1.12,1.12])for(const z of [dz-.38,dz+.38]){
    box(timber,x,.55,z,.12,.21,.12);
    const profile=[[.050,.009],[.060,.015],[.063,.031],[.057,.053],[.039,.071],[.035,.088],[.043,.182],[.049,.295],[.056,.367],[.067,.391],[.072,.402],[.063,.418],[.055,.424],[.063,.446],[.064,.47]];
    solid(new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),40),dark,x,0,z,1,1,1);
    for(const [y,r,h] of [[.055,.07,.065],[.43,.066,.058],[.5,.082,.08]])disc(timber,x,y,z,r,h);
  }
  // Two seats face their own work surfaces, with a clear approach from the door.
  const seats=[];
  function chair(x,z,angle,desk){
    const chair=new T.Group();chair.position.set(x,0,z);chair.rotation.y=angle;scene.add(chair);
    function part(g,m,px,py,pz,w,h,d,tilt=0){
      const o=new T.Mesh(g,m);o.position.set(px,py,pz);o.scale.set(w,h,d);o.rotation.x=tilt;chair.add(o);return o;
    }
    const wood=(px,py,pz,w,h,d,tilt=0)=>part(boardGeometry(w,h,d),timber,px,py,pz,w,h,d,tilt);
    const bottom=.445;
    wood(0,bottom,0,.47,.055,.44);const pad=part(sphere,leather,0,.481,0,.234,.035,.21);
    pad.userData.action='sit';pad.userData.seat={x,z,angle,desk};targets.push(pad);seats.push({x,z});
    for(const dx of [-.197,.197]){
      wood(dx,.215,-.173,.034,.426,.038);
      wood(dx,.478,.177,.038,.948,.039,-.045);
      wood(dx,.239,.005,.022,.035,.35);
    }
    for(const y of [.72,.84,.92])wood(0,y,.202,.403,.048,.033);
    wood(0,.25,.177,.40,.03,.025);
  }
  chair(.03,.26,0,true);chair(2.51,.19,-Math.PI/2,false);
  // Turned plinth, nested brass hoops and planetary arms of the desk orrery.
  const gears=[];let winding=0;
  const ox=-.82,oz=-.83;
  disc(dark,ox,.905,oz,.27,.071);disc(brass,ox,.949,oz,.24,.023);disc(timber,ox,.98,oz,.20,.058);
  disc(brass,ox,1.13,oz,.034,.30);ball(brass,ox,1.35,oz,.092,.092,.092);
  for(let i=0;i<5;i++){const r=.13+.037*i,a=.65+2.2*i,y=1.22+i*.025;
    torus(ox,y,oz,r,.0055,Math.PI/2,0,0);
    const assembly=new T.Group();assembly.position.set(ox,y,oz);scene.add(assembly);
    function mounted(geo,material,x,height,z,w,h,d){
      const m=new T.Mesh(geo,material);m.position.set(x,height,z);m.scale.set(w,h,d);assembly.add(m);return m;
    }
    mounted(cube,brass,r/2,0,0,r,.009,.009);
    mounted(cylinder,brass,r,.025,0,.006,.052,.006);
    mounted(sphere,cloth[(i+1)%6],r,.063,0,.029,.029,.029);
    assembly.rotation.y=-a;gears.push(assembly);
  }
  const crank=mesh(new T.TorusGeometry(.079,.008,8,40),brass,ox,1.015,oz+.227);
  const knob=new T.Mesh(sphere,dark);knob.scale.set(.021,.021,.036);knob.position.set(.072,0,.032);crank.add(knob);
  crank.userData.action='wind';knob.userData.action='wind';targets.push(crank,knob);
  torus(ox,1.28,oz,.32,.009,.05,-.35,-.29);
  box(timber,.72,.89,-.47,.29,.037,.10);
  for(const x of [.624,.812])box(dark,x,.915,-.47,.022,.03,.068);
  solid(cylinder,black,.72,.945,-.47,.009,.25,.009,0,0,Math.PI/2);
  solid(cylinder,brass,.80,.945,-.47,.01,.022,.01,0,0,Math.PI/2);
  // Banker's lamp with green glass shade, polished stem and warm pool of light.
  // Render exposure is shared. Model one 16-candlepower carbon lamp in each fitting.
  // Shade transmission is an estimate: green shade .65, opal globe .52, open reflector .80.
  const electric=16*.085;
  const lx=.91,lz=-.99;
  disc(dark,lx,.905,lz,.16,.065);disc(brass,lx,.948,lz,.13,.04);disc(brass,lx,1.15,lz,.023,.40);
  torus(lx,1.34,lz,.105,.013,0,0,0);
  const shade=mesh(new T.CylinderGeometry(.116,.116,.43,32,1,true,0,Math.PI),mat(0x236144,{metalness:.24,roughness:.22,side:T.DoubleSide}),lx,1.40,lz);
  shade.rotation.z=Math.PI/2;
  const bulb=mat(0xffdfae,{emissive:0xffc581,emissiveIntensity:.48});
  ball(bulb,lx,1.375,lz,.15,.043,.055);
  const lamp=new T.PointLight(0xffcf9d,electric*.65,0);lamp.name='Desk light';lamp.position.set(lx,1.32,lz+.03);scene.add(lamp);
  const chain=new T.Group();scene.add(chain);chain.position.set(lx+.16,1.38,lz+.025);
  for(let j=0;j<12;j++){const bead=new T.Mesh(sphere,brass);bead.scale.setScalar(.007);bead.position.y=-.014*j;chain.add(bead)}
  const pull=new T.Mesh(sphere,brass);pull.scale.set(.021,.034,.021);pull.position.y=-.184;chain.add(pull);
  for(const piece of chain.children){piece.userData.action='lamp';targets.push(piece)}
  // Braided flex enters a brass cable grommet behind the lamp.
  const flex=new T.CatmullRomCurve3([[lx+.10,.889,lz-.07],[lx+.15,.873,lz-.14],[lx+.11,.873,lz-.18],[lx+.13,.869,lz-.225]].map(p=>new T.Vector3(...p)));
  mesh(new T.TubeGeometry(flex,18,.0034,6,false),black,0,0,0);
  disc(brass,lx+.13,.869,lz-.225,.016,.004);disc(black,lx+.13,.872,lz-.225,.010,.002);
  // A brass-stemmed opal pendant provides warm room light above the desk.
  const px=-.82,pz=-1.95;
  disc(brass,px,3.45,pz,.10,.06);disc(brass,px,3.22,pz,.011,.44);disc(brass,px,3.0,pz,.066,.055);
  ball(mat(0xffebc6,{emissive:0xffdb9c,emissiveIntensity:1.6}),px,2.86,pz,.17,.15,.17);
  disc(brass,px,2.86,pz,.172,.012);
  const pendant=new T.PointLight(0xffcf9d,electric*.52,0);pendant.position.set(px,2.69,pz);scene.add(pendant);
  let pullTime=0;
  // Daylight falls through the multi-pane casement and casts its shadow across the study.
  scene.add(new T.HemisphereLight(0xffecce,0xa38f78,.75));
  const sun=new T.DirectionalLight(0xffe5c3,3.7);sun.position.set(-3.9,4.5,-6.8);sun.target.position.set(.2,.3,.2);scene.add(sun,sun.target);
  sun.castShadow=true;sun.shadow.radius=3;sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-5,right:5,top:4.3,bottom:-4.3,far:18});sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias=.012;sun.shadow.bias=-.00012;
  // The sill-length panels finish 32 mm above the timber. Hooks gather their headings.
  const hem=sillTop+.032,heading=3.152,poleY=3.214,poleZ=-3.085;
  const curtain=mat(0xb5a280,{side:T.DoubleSide,roughness:1});
  for(const x of [-3.21,-.89]){
    const geometry=new T.PlaneGeometry(.33,heading-hem,40,12),pos=geometry.attributes.position;
    for(let i=0;i<pos.count;i++){
      const u=geometry.attributes.uv.getX(i),v=geometry.attributes.uv.getY(i);
      pos.setX(i,pos.getX(i)*(.87+.3*(1-v)));
      pos.setZ(i,(.012+.031*(1-v))*Math.cos(u*Math.PI*8));
    }
    geometry.computeVertexNormals();
    const panel=mesh(geometry,curtain,x,(heading+hem)/2,poleZ);panel.name='Sill-length curtain';
    for(let ring=0;ring<5;ring++){
      const rx=x+(ring/4-.5)*.33*.87;
      torus(rx,poleY,poleZ,.026,.0035,0,Math.PI/2,0,brass);
      box(brass,rx,(poleY-.026+heading)/2,poleZ+.011,.005,poleY-.026-heading+.004,.006);
    }
  }
  solid(cylinder,brass,-2.05,poleY,poleZ,.014,2.85,.014,0,0,Math.PI/2);
  for(const x of [-3.50,-.60]){
    ball(brass,x,poleY,poleZ,.035,.035,.035);
    solid(cylinder,brass,x,poleY,-3.215,.009,.26,.009,Math.PI/2,0,0);
  }
  // The writing table holds two clothbound chapbooks and one sealed envelope.
  const writingTop=.755;
  box(timber,3.35,writingTop-.036,.16,.87,.072,2.18);
  for(const x of [3.02,3.68])for(const z of [-.82,1.13])box(dark,x,.343,z,.055,.682,.055);
  for(const x of [3.02,3.68])box(trim,x,.66,.16,.045,.06,2.00);
  const blotter=mat(0x525647,{map:hide});
  box(blotter,3.27,writingTop+.003,.19,.54,.006,.72);
  // A working plot with a ruled graticule, observation crosses and one corrected sight.
  const note=surface(960,730,(c,w,h)=>{
    c.fillStyle='#e7dbb8';c.fillRect(0,0,w,h);
    c.fillStyle='#222820';c.font='bold 34px Georgia';c.fillText('Meridian observations',55,65);
    c.font='italic 19px Georgia';c.fillText('Reduction of the afternoon sight',56,96);
    c.strokeStyle='#80765f';c.lineWidth=2;
    for(let x=65;x<915;x+=42){c.beginPath();c.moveTo(x,121);c.lineTo(x,584);c.stroke()}
    for(let y=122;y<592;y+=33){c.beginPath();c.moveTo(64,y);c.lineTo(905,y);c.stroke()}
    c.strokeStyle='#334238';c.lineWidth=4;c.beginPath();c.moveTo(68,521);c.bezierCurveTo(247,352,476,144,756,216);c.stroke();
    c.strokeStyle='#957451';c.setLineDash([7,9]);c.beginPath();c.moveTo(500,230);c.quadraticCurveTo(650,164,820,240);c.stroke();c.setLineDash([]);
    c.font='italic 28px Georgia';c.fillStyle='#363b32';
    for(const [x,y,t] of [[167,429,'I'],[344,294,'II'],[539,213,'III'],[747,215,'IV']] as const){
      c.beginPath();c.moveTo(x-7,y);c.lineTo(x+7,y);c.moveTo(x,y-7);c.lineTo(x,y+7);c.stroke();c.fillText(t,x+12,y-10);
    }
    c.font='italic bold 29px Georgia';c.fillText('Repeat the fourth sight before transcribing.',77,642);
    c.font='18px Georgia';c.fillText('FIELD SHEET   /   IV',700,684);
  }).texture;
  const under=picture(3.27,writingTop+.009,.15,.44,.31,paper.map||note,-Math.PI/2);under.rotateZ(-1.43);
  const draft=picture(3.26,writingTop+.012,.19,.443,.314,note,-Math.PI/2);draft.rotateZ(-1.52);
  draft.material.roughness=1;draft.name="Meridian field sheet";under.name="Lower field sheet";
  const hinge=new T.Vector3(3.30,writingTop+.026,.27);
  for(const tip of [[3.207,writingTop+.014,.211],[3.234,writingTop+.014,.165]]){
    const end=new T.Vector3(...tip),direction=end.clone().sub(hinge);
    const arm=mesh(new T.CylinderGeometry(.004,.0014,direction.length(),12),brass,0,0,0);
    arm.position.copy(hinge).add(end).multiplyScalar(.5);arm.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),direction.normalize());
  }
  ball(brass,hinge.x,hinge.y,hinge.z,.012,.005,.012);
  const ink=mat(0x283c39,{roughness:.23});
  box(ink,3.45,writingTop+.024,.487,.062,.048,.062);
  disc(brass,3.45,writingTop+.053,.487,.024,.014);disc(black,3.45,writingTop+.061,.487,.015,.003);
  solid(cylinder,black,3.24,writingTop+.012,.435,.005,.155,.005,0,0,Math.PI/2);
  solid(cylinder,brass,3.33,writingTop+.012,.435,.005,.025,.005,0,0,Math.PI/2);
  function coverArtwork(title,i){
    return surface(512,700,(c,w,h)=>{
      c.fillStyle=['#304a48','#79483c','#e7d5ad'][i];c.fillRect(0,0,w,h);
      c.strokeStyle=i===2?'#927c61':'#b9a16e';c.lineWidth=4;
      if(i===2){c.beginPath();c.moveTo(0,40);c.lineTo(256,326);c.lineTo(512,40);c.stroke();c.fillStyle='#883c30';c.beginPath();c.arc(256,314,29,0,7);c.fill()}
      else {c.strokeRect(24,24,w-48,h-48);c.strokeRect(33,33,w-66,h-66)}
      c.fillStyle=i===2?'#4d4537':'#eadab0';c.textAlign='center';c.font='italic 48px Georgia';
      const lines=i===2?['For Kasimir']:wrap(c,title,w-100);
      lines.forEach((l,j)=>c.fillText(l,w/2,(i===2?475:270)+j*55));
      if(i!==2){c.font='22px Georgia';c.fillText('THOMAS SHADWELL',w/2,582)}
    }).texture;
  }
  Object.keys(manuscripts).forEach((title,i)=>{
    const z=[-.67,-.32,.93][i],ed=texts.get(title),h=ed.depth,body=mesh(cube,i===2?paper:cloth[i],3.40,writingTop+h/2,z);
    body.scale.set(.47,h,.34);const cover=picture(3.40,writingTop+.0001+h,z,.34,.47,coverArtwork(title,i),-Math.PI/2);
    cover.rotateZ(-Math.PI/2);cover.userData.edition=ed;cover.userData.title=title;cover.userData.body=body;targets.push(cover);
  });
  // A local-time clock with the site's Time Eye engraved below its hands.
  const clockFace=surface(640,640,(c)=>{
    c.fillStyle='#e9dfbc';c.fillRect(0,0,640,640);c.translate(320,320);
    for(let i=0;i<60;i++){c.save();c.rotate(i*Math.PI/30);c.fillStyle='#38382c';c.fillRect(-2,-287,4,i%5===0?25:9);c.restore()}
    c.textAlign='center';c.textBaseline='middle';c.font='36px Georgia';
    for(let i=1;i<=12;i++)c.fillText(String(i),235*Math.sin(i*Math.PI/6),-235*Math.cos(i*Math.PI/6));
    c.save();c.translate(-84,57);c.scale(9.5,9.5);c.translate(-13.03,-62.53);
    c.strokeStyle='#685b46';c.lineWidth=.24;
    c.stroke(new Path2D('M16.73 62.66l-3.47 6.02h17.32l-3.47-6.02z'));
    c.beginPath();c.ellipse(21.92,65.47,3.23,1.58,0,0,7);c.stroke();
    c.beginPath();c.arc(21.92,65.47,1.61,0,7);c.stroke();c.beginPath();c.arc(21.92,65.47,.54,0,7);c.fill();
    c.stroke(new Path2D('M23.53 68.65a1.61 1.61 0 0 1-3.22 0c0-.9.72-1.2 1.61-1.62.9.42 1.61.73 1.61 1.62z'));c.restore();
  }).texture;
  const clock=new T.Group();scene.add(clock);clock.position.set(3.72,1.99,.15);clock.rotation.y=-Math.PI/2;
  const dial=new T.Mesh(new T.CircleGeometry(.335,72),mat(0xffffff,{map:clockFace}));clock.add(dial);
  const bezel=new T.Mesh(new T.TorusGeometry(.34,.024,12,72),brass);clock.add(bezel);
  function hand(length,width){const pivot=new T.Group(),needle=new T.Mesh(cube,black);needle.position.y=length*.42;needle.scale.set(width,length,.007);pivot.add(needle);pivot.position.z=.013+width;clock.add(pivot);return pivot}
  const hourHand=hand(.17,.022),minuteHand=hand(.239,.013);
  const page=surface(1536,864,()=>{}),angle=-1.17;
  const folioX=.04,folioY=1.018,folioZ=-.64;
  box(leather,folioX,folioY-.027,folioZ,.99,.588,.048,angle);
  // The sloping folio rests on a lectern with solid triangular cheeks.
  for(const x of [-.32,.40]){
    const cheek=new T.Shape();cheek.moveTo(-.22,0);cheek.lineTo(.22,0);cheek.lineTo(-.22,.185);cheek.closePath();
    const rest=mesh(new T.ExtrudeGeometry(cheek,{depth:.026,bevelEnabled:false}),dark,x,.872,-.64);
    rest.rotation.y=-Math.PI/2;
  }
  measure.font='39px Georgia';
  const folioOffsets=[0];
  for(const entry of archive){
    const parts=Math.max(1,Math.ceil(wrap(measure,entry.description||entry.title,648).length/10));
    folioOffsets.push(folioOffsets[folioOffsets.length-1]+parts);
  }
  const folioLeaves=folioOffsets[archive.length],folioDepth=folioLeaves*leafCaliper;
  // Each gathering bows away from the sewn spine and tapers toward its fore-edge.
  function paperSurface(layer){
    const geo=new T.PlaneGeometry(.955,.55,64,8),pos=geo.attributes.position;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),y=pos.getY(i),u=Math.abs(x)/.4775;
      const arch=.066*(1-Math.exp(-u*11))*(1-u*.86);
      pos.setXYZ(i,x*(.989+.011*layer),y*(.992+.008*layer),
        layer*(arch+folioDepth)+.003*Math.sin(y*7+x*3)*u*layer);
    }
    geo.computeVertexNormals();return geo;
  }
  const visibleGatherings=Math.min(22,folioLeaves);
  for(let i=0;i<visibleGatherings;i++){
    const leaf=mesh(paperSurface(i/visibleGatherings),mat(i%4===0?0xd3c7a9:0xe0d3ae),folioX,folioY+.013,folioZ+.012);
    leaf.rotation.x=angle;
  }
  const book=mesh(paperSurface(1),mat(0xffffff,{map:page.texture,roughness:.94}),folioX,folioY+.013,folioZ+.012);
  book.rotation.x=angle;
  targets.push(book);
  let index=Math.max(0,archive.findIndex(e=>e.year===select.value)),part=0,pageCount=1;
  function wrap(c,text,max){
    const lines=[];let line='';
    for(const word of text.split(/\s+/)){const next=line?line+' '+word:word;
      if(line&&c.measureText(next).width>max){lines.push(line);line=word}else line=next}
    lines.push(line);return lines;
  }
  function printBook(){
    const c=page.ctx,e=archive[index];
    c.fillStyle='#f2e6c9';c.fillRect(0,0,1536,864);
    const fold=c.createLinearGradient(650,0,809,0);fold.addColorStop(0,'#f2e6c9');fold.addColorStop(.67,'#deceac');fold.addColorStop(.74,'#ad9979');fold.addColorStop(.78,'#e2d2af');fold.addColorStop(1,'#f2e6c9');c.fillStyle=fold;c.fillRect(650,0,159,864);
    c.fillStyle='#675438';c.font='27px monospace';c.fillText('THOMAS SHADWELL',62,82);c.fillText('ZEMN.ME  /  ARCHIVE',818,82);
    c.strokeStyle='#a78b62';for(const x of [62,818]){c.beginPath();c.moveTo(x,110);c.lineTo(x+650,110);c.stroke()}
    c.fillStyle='#54372c';c.font='italic 38px Georgia';c.fillText(e.month+' '+e.year,62,205);
    c.fillStyle='#282a24';let size=66,titleLines;
    do{c.font=size+'px Georgia';titleLines=wrap(c,e.title,648);if(titleLines.length*size*1.13<415)break;size-=4}while(size>28);
    titleLines.forEach((l,i)=>c.fillText(l,62,318+i*size*1.13));
    c.font='39px Georgia';const lines=wrap(c,e.description||e.title,648),per=10;
    pageCount=Math.max(1,Math.ceil(lines.length/per));part=Math.max(0,Math.min(part,pageCount-1));
    lines.slice(part*per,(part+1)*per).forEach((l,i)=>c.fillText(l,818,201+i*49));
    c.fillStyle='#745d42';c.font='25px monospace';c.fillText('ENTRY '+(index+1)+' / '+archive.length,62,717);
    if(pageCount>1)c.fillText('PAGE '+(part+1)+' / '+pageCount,818,717);
    c.font='italic 24px Georgia';c.textAlign='right';c.fillText(String(2*(folioOffsets[index]+part)+2),1468,799);c.textAlign='left';c.fillText(String(2*(folioOffsets[index]+part)+1),62,799);
    page.texture.needsUpdate=true;showYear(e.year);
  }
  printBook();
  // Static repeated meshes share draw calls, including book bindings and mouldings.
  for(const [geo,materials] of batches)for(const [m,matrices] of materials){
    const inst=new T.InstancedMesh(geo,m,matrices.length);matrices.forEach((matrix,i)=>inst.setMatrixAt(i,matrix));scene.add(inst);
  }
  scene.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true}});
  book.castShadow=false;book.receiveShadow=false;
  let rigHeight=0;
  const places=[
    [[-1.60,1.65,2.08],[.10,1.35,-1.49]],
    [[.12,1.52,.10],[.06,1.03,-.65]],
    [[2.36,1.63,-1.28],[2.36,1.72,-3]],
    [[.73,2.04,-2.17],[.73,2.12,-3.24]],
    [[-.23,2.14,-1.94],[-.23,2.17,-3.22]],
    [[1.24,1.58,.65],[3.53,1.44,.13]],
    [[-2.06,1.57,-1.26],[-2.04,1.56,-3.4]],
    [[2.73,1.19,.17],[3.34,.89,.14]]
  ];
  let yaw=0,pitch=0;
  function visit(n){
    returnItem();
    const [eye,at]=places[n];
    if(session){
      rig.position.set(eye[0],rigHeight,eye[2]);rig.rotation.y=Math.atan2(eye[0]-at[0],eye[2]-at[2]);
    }else{
      camera.position.fromArray(eye);camera.rotation.order='YXZ';camera.lookAt(...at);yaw=camera.rotation.y;pitch=camera.rotation.x;
      document.querySelector<HTMLSelectElement>('#station').selectedIndex=n;
    }
  }
  const held=new T.Group();scene.add(held);held.visible=false;
  const sheet=surface(1536,864,()=>{}),heldPaper=mat(0xffffff,{map:sheet.texture});
  const spread=new T.Mesh(new T.PlaneGeometry(.62,.35),heldPaper);
  const boards=new T.Mesh(new T.BoxGeometry(.64,.37,.021),leather);boards.position.z=-.014;
  const leftBlock=new T.Mesh(cube,paper),rightBlock=new T.Mesh(cube,paper);
  const openFormat=new T.Group();held.add(openFormat);openFormat.add(boards,leftBlock,rightBlock,spread);targets.push(spread);
  let source=null,spreads=[],spreadIndex=0,leaf=null,leafTime=0,leafDir=1,transfer=null;
  const roomHint=document.querySelector('#room-hint');
  const defaultHint='Click the floor to walk · Drag to look · Pick up a book or letter';
  function hint(text){roomHint.textContent=text}
  function printHeld(){
    const ed=source.userData.edition;
    const leaves=Math.ceil(ed.pages/2);
    for(const [block,side,count] of [[leftBlock,-1,spreadIndex],[rightBlock,1,leaves-spreadIndex]]){
      const depth=count*leafCaliper;
      block.visible=count>0;block.scale.set(.307,.346,Math.max(.00001,depth));
      block.position.set(side*.155,0,-leaves*leafCaliper+depth/2);
    }
    boards.scale.z=ed.cover/.021;boards.position.z=-leaves*leafCaliper-ed.cover/2;
    const c=sheet.ctx,entry=spreads[spreadIndex];
    c.fillStyle=source.userData.title==='Letter to Kasimir'?'#f7edda':'#f1e4c6';c.fillRect(0,0,1536,864);
    const gradient=c.createLinearGradient(695,0,804,0);gradient.addColorStop(0,'#0000');gradient.addColorStop(.64,'#7f623950');gradient.addColorStop(1,'#0000');
    c.fillStyle=gradient;c.fillRect(695,0,109,864);
    for(let j=0;j<entry.pages.length;j++){
      const x=58+j*768;c.fillStyle='#756348';c.font='24px Georgia';c.fillText(entry.label,x,62,648);
      c.strokeStyle='#b29e79';c.beginPath();c.moveTo(x,83);c.lineTo(x+645,83);c.stroke();
      c.fillStyle='#292b25';c.font='35px Georgia';
      entry.pages[j].forEach((line,i)=>c.fillText(line,x,152+i*45));
      c.font='23px Georgia';c.fillText(String(2*spreadIndex+j+1),x,821);
    }
    sheet.texture.needsUpdate=true;
  }
  function finishLeaf(){
    if(!leaf)return;
    leaf.parent.remove(leaf);leaf.geometry.dispose();leaf.material.map.dispose();leaf.material.dispose();leaf=null;
  }
  function turnPaper(parent,canvas,width,height,direction){
    sound?.paper(parent.getWorldPosition(contact));
    finishLeaf();const image=surface(768,864,(c)=>c.drawImage(canvas,direction>0?768:0,0,768,864,0,0,768,864));
    const geo=new T.PlaneGeometry(width/2,height);geo.translate(direction*width/4,0,0);
    leaf=new T.Mesh(geo,mat(0xfffffa,{map:image.texture,side:T.DoubleSide}));leaf.name='Turning leaf';parent.add(leaf);
    leaf.position.z=.003;leafTime=performance.now();leafDir=direction;
  }
  function returnItem(){
    if(!source)return;
    transfer=null;finishLeaf();source.visible=source.userData.body.visible=true;source=null;held.visible=false;scene.attach(held);hint(defaultHint);
  }
  function openItem(obj,controller){
    returnItem();source=obj;handling(obj,false);
    const {title,year,body}=obj.userData;
    obj.visible=body.visible=false;
    spreads=obj.userData.edition.spreads;
    boards.material=title==='Letter to Kasimir'?paper:body.material;
    if(year)showYear(year);
    const ed=obj.userData.edition;
    openFormat.scale.set(year?2*ed.width/.64:1,year?ed.height/.37:1,1);
    spreadIndex=0;held.visible=true;printHeld();
    held.scale.setScalar(1);
    if(controller && renderer.xr.getSession().inputSources.length>1){
      controller.add(held);held.position.set(0,.075,-.21);held.rotation.set(-.60,0,0);held.scale.setScalar(.77);
    }else{
      const eye=session?renderer.xr.getCamera():camera;
      scene.add(held);eye.getWorldQuaternion(held.quaternion);
      const distance=session ? .62 : Math.max(.58,.38/Math.tan(T.MathUtils.degToRad(camera.fov/2))/camera.aspect);
      held.position.set(0,-.055,-distance).applyQuaternion(held.quaternion).add(eye.getWorldPosition(new T.Vector3()));
    }
    const end=held.position.clone();
    const origin=held.parent.worldToLocal(obj.getWorldPosition(new T.Vector3()));
    transfer={from:origin,to:end,start:performance.now(),returning:false};
    held.position.copy(origin);held.scale.multiplyScalar(.65);
    hint('Drag a page across the fold to turn it · Select the binding to put it back');
  }
  function shelve(){
    if(!source)return;
    const home=held.parent.worldToLocal(source.getWorldPosition(new T.Vector3()));
    transfer={from:held.position.clone(),to:home,start:performance.now(),returning:true};
  }
  const ray=new T.Raycaster();
  const floorTarget=new T.Mesh(new T.PlaneGeometry(7.6,6.6),new T.MeshBasicMaterial({visible:false}));
  floorTarget.rotation.x=-Math.PI/2;floorTarget.position.y=.012;scene.add(floorTarget);targets.push(floorTarget);
  function walk(point){
    const x=T.MathUtils.clamp(point.x,-3.55,3.55),z=T.MathUtils.clamp(point.z,-2.65,3.1);
    if((Math.abs(x)<1.45&&z>-1.38&&z<-.12)||(x>2.85&&z>-.99&&z<1.36)
      ||seats.some(seat=>Math.abs(x-seat.x)<.29&&Math.abs(z-seat.z)<.28))return;
    if(session){rig.position.set(x,rigHeight,z)}
    else camera.position.set(x,1.61,z);
  }
  function mechanismAtRay(){
    if(source)return null;
    const hit=ray.intersectObjects(targets.filter(o=>o.visible&&o!==spread),false)[0];
    if(!hit)return null;
    const data=hit.object.userData;
    return data.chartDrawer||data.drawer!==undefined||data.action==='wind'||data.action==='lamp'?hit:null;
  }
  function paperAtRay(){
    return ray.intersectObject(source?spread:book,false)[0];
  }
  function dragLeaf(from,controller=null){
    if(!from)return false;
    const to=paperAtRay();
    if(!to||to.object!==from.object||Math.abs(to.uv.x-from.uv.x)<.16)return false;
    if((from.uv.x>.55&&to.uv.x<from.uv.x)||(from.uv.x<.45&&to.uv.x>from.uv.x)){
      pick(controller,from);return true;
    }
    return false;
  }
  function pick(controller=null,selectedHit=null){
    const hit=selectedHit||ray.intersectObjects(source?[spread]:targets.filter(o=>o.visible&&o!==spread),false)[0];
    if(!hit)return;
    if(!source){
      // Prevent reaching through a desk or a shelf to an object on the far side.
      const solidHit=ray.intersectObjects(scene.children,true).find(h=>{
        if(!h.object.isMesh||h.object===floorTarget)return false;
        for(let p=h.object;p;p=p.parent)if(!p.visible||p===rig)return false;
        return true;
      });
      if(solidHit&&solidHit.distance+.018<hit.distance)return;
    }
    if(source){
      const u=hit.uv.x;if(Math.abs(u-.5)<.095){shelve();return}
      const direction=u>.5?1:-1,next=spreadIndex+direction;
      if(next<0||next>=spreads.length){shelve();return}
      turnPaper(openFormat,sheet.ctx.canvas,.62,.35,direction);spreadIndex=next;printHeld();return;
    }
    const obj=hit.object,data=obj.userData;
    if(data.chartDrawer){data.chartDrawer.open=!data.chartDrawer.open;return}
    if(obj===floorTarget){walk(hit.point);return}
    if(data.drawer!==undefined){const drawer=drawers[data.drawer];drawer.open=!drawer.open;return}
    if(data.year||data.title){openItem(obj,controller);return}
    if(data.action==='sit'){
      const {x,z,angle,desk}=data.seat;
      if(session){rig.position.set(x,rigHeight-.43,z);rig.rotation.y=angle}
      else{camera.position.set(x,1.21,z);camera.lookAt(desk ? .04 : 3.35,desk ? 1.03 : .76,desk ? -.64 : .19);yaw=camera.rotation.y;pitch=camera.rotation.x}
      return;
    }
    if(data.action==='leave'){if(session)session.end();else document.querySelector<HTMLDialogElement>('#viewer').close();return}
    if(data.action==='wind'){winding=Math.min(9,winding+2.6);return}
    if(data.action==='bureau-light'){switchBureau();return}
    if(data.action==='lamp'){lamp.intensity=lamp.intensity?0:electric*.65;bulb.emissiveIntensity=lamp.intensity?.48:0;pullTime=performance.now();return}
    if(obj===book){
      const direction=hit.uv.x>.5?1:-1;
      const next=index+direction;
      if(direction>0&&part+1<pageCount)part++;
      else if(direction<0&&part>0)part--;
      else if(next>=0&&next<archive.length){index=next;part=direction>0?0:Infinity}
      else return;
      turnPaper(book,page.ctx.canvas,.955,.55,direction);printBook();
    }
  }
  // Rain and snow fall just outside the casement.
  const outdoors=surface(768,384,()=>{});outdoors.texture.name='Lake weather';
  function snowflakes(){
    const vertices=[],indices=[];let seed=131;
    const random=()=>((seed=seed*16807%2147483647)/2147483647);
    for(let i=0;i<125;i++){
      const x=(random()-.5)*3.8,y=random()*3.2,z=-random()*.78;
      const radius=.004+random()*.006,length=radius*1.7;
      const k=vertices.length/3;vertices.push(x-radius,y,z,x+radius,y,z,x+radius,y+length,z,x-radius,y+length,z);indices.push(k,k+1,k+2,k,k+2,k+3);
    }
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));geo.setIndex(indices);geo.computeVertexNormals();
    const material=new T.MeshBasicMaterial({color:0xc6d5dd,side:T.DoubleSide});
    return [0,1].map(()=>{const o=mesh(geo,material,-2.04,0,-3.82);o.visible=false;o.castShadow=o.receiveShadow=false;return o;});
  }
  const snow=snowflakes();
  const bureau=buildChartBureau({T,scene,clock,oak,brass,black,paper,mat,surface,boardGeometry,targets});
  // Wired swing-arm bracket on the left upright, above the seated writer's hand.
  const joint=(x,y,z,r)=>{const part=mesh(sphere,brass,x,y,z);part.scale.setScalar(r);return part};
  function tubeBetween(a,b,r,material){
    const delta=b.clone().sub(a),mid=a.clone().lerp(b,.5);
    const part=mesh(new T.CylinderGeometry(r,r,delta.length(),20),material,mid.x,mid.y,mid.z);
    part.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return part;
  }
  const A=(x,y,z)=>new T.Vector3(x,y,z);
  const bracket=A(3.535,1.18,-.31),elbow=A(3.31,1.18,-.38),socket=A(3.21,1.22,-.10);
  tubeBetween(A(3.58,1.18,-.31),bracket,.048,brass);
  tubeBetween(bracket,elbow,.011,brass);tubeBetween(elbow,socket,.010,brass);
  joint(...elbow.toArray() as [number,number,number],.024);joint(...socket.toArray() as [number,number,number],.023);
  const axis=A(.045,-.35,.17).normalize(),down=A(0,-1,0);
  const hoodTop=socket.clone().addScaledVector(axis,.034);
  tubeBetween(socket,hoodTop,.024,brass);
  const reflector=mat(0x586054,{metalness:.42,roughness:.32,side:T.DoubleSide});
  const lining=mat(0xf0ddb5,{roughness:.43,side:T.DoubleSide});
  function bell(material,inset){
    const contour=[[.025,0],[.041,.013],[.057,.041],[.091,.073],[.104,.083],[.104,.089]];
    const geo=new T.LatheGeometry(contour.map(([radius,depth])=>new T.Vector2(radius-inset,-depth)),48);
    const part=mesh(geo,material,...hoodTop.toArray() as [number,number,number]);part.quaternion.setFromUnitVectors(down,axis);
  }
  bell(reflector,0);bell(lining,.002);
  const lip=hoodTop.clone().addScaledVector(axis,.088),rim=torus(...lip.toArray() as [number,number,number],.104,.003,0,0,0);
  rim.quaternion.setFromUnitVectors(A(0,0,1),axis);
  const glass=mat(0xf4d5a1,{emissive:0xffcf9d,emissiveIntensity:.48});
  const globe=mesh(sphere,glass,...hoodTop.clone().addScaledVector(axis,.052).toArray() as [number,number,number]);globe.scale.set(.037,.03,.037);globe.castShadow=false;
  const bureauLamp=new T.SpotLight(0xffcf9d,electric*.80,0,Math.PI*.37,.6,2);
  bureauLamp.name='Bureau light';bureauLamp.position.copy(lip).addScaledVector(axis,.006);
  bureauLamp.castShadow=true;bureauLamp.shadow.mapSize.set(512,512);bureauLamp.shadow.camera.near=.025;bureauLamp.shadow.camera.far=8;bureauLamp.shadow.bias=-.0002;
  bureauLamp.target.position.copy(lip).add(axis);scene.add(bureauLamp,bureauLamp.target);
  const bureauKnob=tubeBetween(A(3.44,1.105,-.31),A(3.397,1.105,-.31),.025,black);
  const lever=tubeBetween(A(3.391,1.105,-.33),A(3.391,1.105,-.29),.008,brass);
  for(const o of [bureauKnob,lever]){o.userData.action='bureau-light';targets.push(o)}
  function switchBureau(){
    bureauLamp.intensity=bureauLamp.intensity?0:electric*.80;
    glass.emissiveIntensity=bureauLamp.intensity?.48:0;
    lever.rotateX(Math.PI/2);
  }
  const rain=createWindowRain(T,scene,outdoors.texture,glassReflection,[lamp,pendant,bureauLamp]);
  const hemi=scene.children.find(o=>o.isHemisphereLight);
  let climate,lastQuarter=-1;
  function updateClimate(date){
    climate=studyClimate.state(date);const w=climate;
    scene.userData.climate=w;
    bureau.setDaylight(w.latitude,w.dec);
    // The hemisphere light represents diffuse sky through the window.
    hemi.intensity=.14+w.daylight*(.52+.34*w.cloud);
    scene.background.setRGB(.001+.22*w.daylight,.0015+.27*w.daylight,.003+.34*w.daylight);
    scene.environmentIntensity=.12+.26*w.daylight;
    sun.intensity=4*w.direct;sun.color.setRGB(1,.91-.29*w.twilight,.79-.34*w.twilight);
    const east=Math.cos(w.dec)*Math.sin(w.ha),up=Math.sin(w.elevation);
    sun.position.set(-2.05+5*east,2.0+5*Math.max(0,up),-6.8);sun.target.position.set(.15,.43,0);

    const quarter=Math.floor(date.getTime()/900000);
    if(quarter!==lastQuarter){studyClimate.paint(outdoors.ctx.canvas,landscape.images[0],w);outdoors.texture.needsUpdate=true;lastQuarter=quarter;}
  }
  function falling(now,elapsed){
    rain.update(elapsed,climate);
    snow.forEach((o,i)=>{
      o.visible=climate.kind==='snow';
      o.position.y=.9-now*.00041%3.2+i*3.2;
      o.position.x=-2.04+.075*Math.sin(now*.0008+i);
    });
  }
  const ear=new T.Vector3(),forward=new T.Vector3(),up=new T.Vector3(),orientation=new T.Quaternion();
  const contact=new T.Vector3();
  function handling(obj,settingDown){
    if(!sound)return;
    const {body,edition:ed,year,title}=obj.userData;
    const area=body.scale.x*(year?body.scale.y:body.scale.z);
    // 85 g/m² book paper. Cover mass is volume times an estimated board density.
    const grams=area*(Math.ceil(ed.pages/2)*85+ed.cover*(title==='Letter to Kasimir'?800000:700000));
    obj.getWorldPosition(contact);
    if(ed.kind==='leaflet'||title==='Letter to Kasimir')sound.paper(contact);else sound.book(contact,grams,settingDown);
  }
  let lastTick=0,minute=-1;
  function animate(now){
    const elapsed=(now-lastTick)/1000,dt=Math.min(.06,elapsed);lastTick=now;bureau.animate(dt);
    if(transfer){
      const t=Math.min(1,(now-transfer.start)/360),ease=t*t*(3-2*t);
      held.position.lerpVectors(transfer.from,transfer.to,ease);held.position.y+=.07*Math.sin(t*Math.PI);
      const size=(held.parent===scene?1:.77)*(transfer.returning?1-.35*ease:.65+.35*ease);held.scale.setScalar(size);
      if(t===1){if(transfer.returning){handling(source,true);returnItem()}transfer=null}
    }
    for(const d of drawers){const to=d.open ? .43 : 0;d.travel+=Math.sign(to-d.travel)*Math.min(Math.abs(to-d.travel),dt*.85);d.drawer.position.z=dz+.44+d.travel}
    if(winding>0){const step=Math.min(winding,dt*2.8);winding-=step;crank.rotation.z+=step*3;
      gears.forEach((g,i)=>g.rotation.y+=step/(1+i*.7))}
    if(pullTime){const t=Math.min(1,(now-pullTime)/330);chain.scale.y=1+.23*Math.sin(Math.PI*t);if(t===1)pullTime=0}
    if(leaf){const t=Math.min(1,(now-leafTime)/360);leaf.rotation.y=-leafDir*Math.PI*t;if(t===1)finishLeaf()}
    const date=new Date(),tick=Math.floor(date.getTime()/60000);
    if(tick!==minute){minute=tick;updateClimate(date);minuteHand.rotation.z=-date.getMinutes()*Math.PI/30;hourHand.rotation.z=-(date.getHours()%12+date.getMinutes()/60)*Math.PI/6}
    if(sound){
      const listener=session?renderer.xr.getCamera():camera;
      listener.getWorldPosition(ear);listener.getWorldQuaternion(orientation);
      forward.set(0,0,-1).applyQuaternion(orientation);up.set(0,1,0).applyQuaternion(orientation);
      sound.update(ear,forward,up,clock.position,climate,date.getTime());
    }
    falling(now,elapsed);
    renderer.render(scene,camera);
  }
  let observer;
  function close(){
    sound?.close();finishLeaf();returnItem();renderer.setAnimationLoop(null);observer?.disconnect();const resources=new Set([outdoors.texture,oak,floorMap,rugPhoto,glassReflection,landscape]);
    scene.traverse(o=>{if(o.geometry)resources.add(o.geometry);if(o.material){resources.add(o.material);if(o.material.map)resources.add(o.material.map)}});
    resources.forEach(r=>r.dispose());renderer.dispose();renderer.domElement.remove();
  }
  if(session){
    renderer.xr.enabled=true;
    let space='local-floor';try{await session.requestReferenceSpace(space)}catch{space='local'}
    rigHeight=space==='local'?1.6:0;renderer.xr.setReferenceSpaceType(space);visit(0);
    for(let i=0;i<2;i++){
      const hand=renderer.xr.getController(i);rig.add(hand);
      const pointer=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3(0,0,-4)]),new T.LineBasicMaterial({color:0xf4dba4,transparent:true,opacity:.65}));hand.add(pointer);
      let touch,mechanism;
      hand.addEventListener('selectstart',()=>{sound?.unlock();ray.setFromXRController(hand);touch=paperAtRay();mechanism=mechanismAtRay()});
      hand.addEventListener('select',()=>{ray.setFromXRController(hand);if(!dragLeaf(touch,hand))pick(hand,mechanism);touch=mechanism=null});
      hand.addEventListener('squeeze',()=>{if(source)shelve();else{ray.setFromXRController(hand);pick(hand)}});
    }
    session.addEventListener('end',close,{once:true});await renderer.xr.setSession(session);
  }else{
    stage.append(renderer.domElement);visit(0);
    const resize=()=>{const w=stage.clientWidth,h=stage.clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()};
    observer=new ResizeObserver(resize);observer.observe(stage);resize();
    const el=renderer.domElement;let start=null;
    function aim(e){const r=el.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera)}
    el.onpointerdown=e=>{aim(e);start={x:e.clientX,y:e.clientY,yaw,pitch,leaf:paperAtRay(),mechanism:mechanismAtRay()};el.setPointerCapture(e.pointerId)};
    el.onpointermove=e=>{if(!start||source||start.leaf||start.mechanism)return;yaw=start.yaw-(e.clientX-start.x)*.004;pitch=T.MathUtils.clamp(start.pitch-(e.clientY-start.y)*.004,-1.49,1.49);camera.rotation.set(pitch,yaw,0,'YXZ')};
    el.onpointercancel=()=>{start=null};
    el.onpointerup=e=>{if(!start)return;const drag=Math.hypot(e.clientX-start.x,e.clientY-start.y);const {leaf:touch,mechanism}=start,dy=e.clientY-start.y;start=null;aim(e);
      if(drag>6){
        if(mechanism){
          const data=mechanism.object.userData;
          if(data.chartDrawer)data.chartDrawer.open=dy>0;
          else if(data.drawer!==undefined)drawers[data.drawer].open=dy>0;
          else if(data.action==='wind')winding=Math.min(9,winding+drag*.028);
          else if(data.action==='lamp'&&dy>0)pick(null,mechanism);
        }else dragLeaf(touch);
        return;
      }
      const r=el.getBoundingClientRect();ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);pick()};
  }
  hint(defaultHint);renderer.setAnimationLoop(animate);
  return {visit,close};
}
