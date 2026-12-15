// The Bazel simulation supplies mono sources. Web Audio places them in room coordinates.
function createStudyAudio(assetRoot){
  const button=document.querySelector<HTMLButtonElement>('#room-sound');
  const Context=window.AudioContext||window.webkitAudioContext;
  if(!Context){button.hidden=true;return null}
  let ctx,loading,closed=false,muted=false,rain,lastRain=-1,lastBeat=-1,paperIndex=0;
  const buffers=new Map(),events=new AbortController();
  const names=['tick','tock','paper0','paper1','paper2','book60','book200','book600','rain'];
  try{muted=localStorage.getItem('study-muted')==='yes'}catch{}
  function label(){button.textContent=!muted&&ctx?.state==='running'?'Mute sound':'Enable sound'}
  async function unlock(){
    if(closed||muted||document.hidden)return;
    try{
      if(!ctx){ctx=new Context();ctx.onstatechange=label}
      if(ctx.state!=='running')await ctx.resume();
      if(closed)return;
      if(!loading)loading=Promise.all(names.map(async name=>{
        if(buffers.has(name))return;
        const response=await fetch(assetRoot+'sounds/'+name+'.wav',{signal:events.signal});
        if(!response.ok)throw Error('Missing audio asset '+name);
        const buffer=await ctx.decodeAudioData(await response.arrayBuffer());
        if(!closed)buffers.set(name,buffer);
      })).catch(()=>{loading=null});
      label();
    }catch{label()}
  }
  function gesture(event){if(event.target!==button)unlock()}
  for(const type of ['pointerup','keydown'])document.addEventListener(type,gesture,{signal:events.signal});
  function pause(){if(ctx?.state==='running')ctx.suspend().catch(()=>{})}
  button.addEventListener('click',()=>{
    muted=!muted&&ctx?.state==='running';
    try{localStorage.setItem('study-muted',muted?'yes':'no')}catch{}
    if(muted)pause();else unlock();
    label();
  },{signal:events.signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();else if(ctx)unlock()},{signal:events.signal});
  window.addEventListener('pagehide',pause,{signal:events.signal});
  window.addEventListener('pageshow',()=>{if(ctx)unlock()},{signal:events.signal});
  label();if(navigator.userActivation?.isActive)unlock();

  function play(name,pos,gain,rate=1,when=0,loop=false){
    if(closed||muted||ctx?.state!=='running'||!buffers.has(name))return;
    const source=ctx.createBufferSource(),pan=ctx.createPanner(),volume=ctx.createGain();
    source.buffer=buffers.get(name);source.playbackRate.value=rate;source.loop=loop;
    pan.panningModel='equalpower';pan.refDistance=.85;pan.rolloffFactor=.8;
    pan.setPosition(pos.x,pos.y,pos.z);volume.gain.value=gain;
    source.connect(volume).connect(pan).connect(ctx.destination);
    source.onended=()=>{source.disconnect();volume.disconnect();pan.disconnect()};
    source.start(when);return {source,volume};
  }
  const pane={x:-2.05,y:1.55,z:-3.37};
  function update(eye,forward,up,clock,weather,ms){
    if(closed||muted||ctx?.state!=='running'||document.hidden)return;
    const l=ctx.listener;
    if(l.positionX){
      for(const [axis,k] of [['X','x'],['Y','y'],['Z','z']]){
        l['position'+axis].value=eye[k];l['forward'+axis].value=forward[k];l['up'+axis].value=up[k];
      }
    }else{l.setPosition(eye.x,eye.y,eye.z);l.setOrientation(forward.x,forward.y,forward.z,up.x,up.y,up.z)}
    const beat=Math.ceil(ms/1000),delay=beat-ms/1000;
    if(beat!==lastBeat&&buffers.has('tick')&&buffers.has('tock')){
      // Schedule ahead on the audio clock, including when a visual frame runs long.
      play(beat%2?'tick':'tock',clock,.15,1,ctx.currentTime+delay);lastBeat=beat;
    }
    const level=weather.kind==='rain'?.13+.30*weather.wet:0;
    if(level&&!rain)rain=play('rain',pane,0,1,0,true);
    if(rain&&level!==lastRain){
      rain.volume.gain.setTargetAtTime(level,ctx.currentTime,.18);
      if(!level){rain.source.stop(ctx.currentTime+1);rain=null}
      lastRain=level;
    }
  }
  function paper(pos){play('paper'+(paperIndex++%3),pos,.24,.96+Math.random()*.08)}
  function book(pos,grams,settingDown){
    const ref=grams<110?60:grams<345?200:600;
    play('book'+ref,pos,(settingDown?.35:.13)*Math.min(1.5,Math.sqrt(grams/140)),
      Math.max(.45,Math.min(2.3,Math.sqrt(ref/grams))));
  }
  function close(){
    if(closed)return;closed=true;events.abort();if(ctx){ctx.onstatechange=null;ctx.close().catch(()=>{})}
    buffers.clear();
  }
  return {unlock,update,paper,book,close};
}
