// Seasonal lake weather, evaluated in the same civil time as the study clock.
const studyClimate=(()=>{
  const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
  const smooth=n=>{n=clamp(n);return n*n*(3-2*n)};
  const hash=n=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x)};
  function noise(t,seed){const i=Math.floor(t),w=smooth(t-i);return hash(i+seed)*(1-w)+hash(i+seed+1)*w;}
  const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  function state(date,zone=localZone){
    const match=/^Etc\/GMT([+-])(\d+)$/.exec(zone);
    const fixed=/^(UTC|GMT|Etc\/(UTC|GMT|UCT|Universal|Zulu))$/.test(zone);
    const offset=fixed?0:match?(match[1]==='+'?-1:1)*Number(match[2])*15:-date.getTimezoneOffset()/4;
    const [latitude,longitude]=studyZones[zone]||[0,offset];
    const day=Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;
    const doy=day-Date.UTC(date.getFullYear(),0,0)/86400000;
    const hour=date.getHours()+date.getMinutes()/60;
    const phase=(doy-200)*2*Math.PI/365.2425+(latitude<0?Math.PI:0),lat=latitude*Math.PI/180;
    const b=(doy-81)*2*Math.PI/365.2425;
    const equation=9.87*Math.sin(2*b)-7.53*Math.cos(b)-1.5*Math.sin(b);
    const solarHour=(date.getUTCHours()+date.getUTCMinutes()/60+longitude/15+equation/60+24)%24;
    const dec=.409*Math.sin((doy-81)*2*Math.PI/365.2425),ha=(solarHour-12)*Math.PI/12;
    const elevation=Math.asin(Math.sin(lat)*Math.sin(dec)+Math.cos(lat)*Math.cos(dec)*Math.cos(ha));
    const daylight=smooth((elevation+.118)/.42),twilight=Math.exp(-Math.pow((elevation-.025)/.135,2));
    const t=date.getTime()/3600000+longitude*.47+latitude*.61,front=.76*noise(t/22,34)+.24*noise(t/5,127);
    let cloud=clamp((front-.18)*1.29+.08*(1-Math.cos(phase)));
    const arid=/Phoenix|Riyadh|Dubai|Muscat|Qatar|Kuwait|Baghdad|Cairo|Tripoli|Khartoum|Riyadh/.test(zone);
    const degrees=Math.abs(latitude),temp=27-.34*degrees-Math.max(0,degrees-47)*.39+(arid?6:0)+Math.min(17,degrees*.24)*Math.cos(phase)+3.4*Math.cos((solarHour-15)*Math.PI/12)+7*(noise(t/60,5)-.5);
    if(arid)cloud=clamp((cloud-.30)*1.13);
    if(/Los_Angeles|Vancouver|Lisbon|Athens|Madrid|Rome|Santiago|Perth|Cape_Town/.test(zone))cloud=clamp(cloud-.21*Math.cos(phase));
    const wet=smooth((cloud-.61)/.20),mist=clamp((.27-daylight)*1.4+.45*cloud)*Math.exp(-Math.pow((solarHour-6.6)/3.0,2));
    const kind=wet>.19?(temp<1?'snow':'rain'):(mist>.23?'mist':cloud>.55?'overcast':'fair');
    const direct=daylight*(1-smooth((cloud-.23)/.55));
    const mode=daylight<.21?'Night':direct<.34?'Cloud':'Sun';
    return {latitude,longitude,zone,solarHour,day,hour,cloud,wet,mist,temp,kind,daylight,twilight,direct,mode,elevation,ha,dec,season:['Winter','Spring','Summer','Autumn'][Math.floor(((date.getMonth()+1+(latitude<0?6:0))%12)/3)]};
  }
  function paint(canvas,image,s){
    const w=canvas.width,h=canvas.height,c=canvas.getContext('2d',{willReadFrequently:true});
    // The crop keeps the distant hills and the lake, clear of the photographer's railing.
    c.drawImage(image,image.width*.35,image.height*.22,image.width*.62,image.height*.41,0,0,w,h);
    const frame=c.getImageData(0,0,w,h),p=frame.data;
    const daylight=s.daylight,shade=.065+.935*Math.sqrt(daylight),warm=s.twilight*(1-.94*s.cloud);
    const cloudField=document.createElement('canvas');cloudField.width=64;cloudField.height=32;
    const sc=cloudField.getContext('2d'),cloudPixels=sc.createImageData(64,32);
    for(let y=0;y<32;y++)for(let x=0;x<64;x++){
      const drift=s.day*.07+s.hour*.08;
      let value=0;
      for(const [scale,gain] of [[13,.58],[6,.27],[2.5,.15]]){
        const a=x/scale+drift,b=y/(scale*.58),j=Math.floor(b);
        value+=gain*((1-smooth(b-j))*noise(a,j*333)+smooth(b-j)*noise(a,(j+1)*333));
      }
      const i=4*(y*64+x);cloudPixels.data.set([value*255,value*255,value*255,255],i);
    }
    sc.putImageData(cloudPixels,0,0);
    c.drawImage(cloudField,0,0,w,h);const field=c.getImageData(0,0,w,h).data;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=4*(y*w+x),v=y/h,r=p[i],g=p[i+1],b=p[i+2],l=.24*r+.55*g+.21*b;
      const sky=v<.66&&b>r*.94&&l>73,water=v>.62&&b>r*1.01,air=sky?1:water?.39:.11;
      const density=clamp((field[i]/255-.45+s.cloud*.72)*1.85)*s.cloud;
      const grey=sky?165+31*v+40*(field[i]/255-.5):water?92+28*field[i]/255:l;
      const veil=clamp(Math.max(density,.87*s.wet)*air+s.mist*(.35+.6*Math.exp(-Math.abs(v-.64)*5)));
      let rr=r*(1-veil)+grey*veil,gg=g*(1-veil)+grey*veil,bb=b*(1-veil)+(grey+5)*veil;
      if(!sky&&!water&&s.season==='Autumn'){rr+=14;gg-=3;}
      if(!sky&&!water&&s.temp<0){const snow=clamp((l-10)/78)*.84;rr+=(177-rr)*snow;gg+=(184-gg)*snow;bb+=(191-bb)*snow;}
      if(water&&s.temp<-3){
        const ice=smooth((-s.temp-3)/12)*smooth((.89-v)*5+(field[i]/255-.5)*.8);
        rr+=(151-rr)*ice;gg+=(168-gg)*ice;bb+=(174-bb)*ice;
      }
      const horizon=warm*Math.exp(-Math.abs(v-.64)*3.5);
      p[i]=clamp(rr*shade*(1-.18*s.cloud)+67*horizon,0,255);
      p[i+1]=clamp(gg*shade*(1-.16*s.cloud)+22*horizon,0,255);
      p[i+2]=clamp(bb*shade*(1-.12*s.cloud)+7*(1-daylight)-8*horizon,0,255);
    }
    c.putImageData(frame,0,0);
    if(daylight<.1&&s.cloud<.55){for(let i=0;i<125;i++){c.fillStyle='rgba(199,215,238,'+(.38*hash(i+310)*(1-s.cloud))+')';c.fillRect(hash(i+10)*w,hash(i+100)*h*.55,1,1)}}
  }
  return {state,paint};
})();
