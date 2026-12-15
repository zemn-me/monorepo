const years = [...new Set(archive.map(entry => entry.year))];
const select = document.querySelector<HTMLSelectElement>('#year');
for (const year of years) select.add(new Option(year, year));
function showYear(year) {
  select.value = year;
  const rows = archive.filter(item => item.year === year).map(item => {
    const row = document.createElement('a');
    row.className = 'row';
    row.href = item.url;
    row.innerHTML = '<span class="meta"></span><div><strong></strong><p></p></div><span aria-hidden="true">↗</span>';
    row.querySelector('.meta').textContent = item.month + ' ' + year;
    row.querySelector('strong').textContent = item.title;
    row.querySelector('p').textContent = item.description;
    return row;
  });
  document.querySelector('#entries').replaceChildren(...rows);
}
select.onchange = () => showYear(select.value);
showYear(years[0]);

let library;
function loadRenderer() {
  if (!library) library = new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='aframe.min.js'; script.onload=resolve;
    script.onerror=()=>{library=null;reject(new Error('The room library could not load.'))};
    document.head.append(script);
  });
  return library;
}
const viewer=document.querySelector<HTMLDialogElement>('#viewer'),statusLine=document.querySelector('#status');
let room;
async function openRoom(immersive){
  statusLine.textContent='';
  const audio=createStudyAudio('');
  try {
    if(immersive && (!navigator.xr || !await navigator.xr.isSessionSupported('immersive-vr'))){
      audio?.close();statusLine.textContent='Use Explore the room on this device.';return;
    }
    const session=immersive?await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['local-floor']}):null;
    try{
      await loadRenderer();
      if(!session)viewer.showModal();
      room=await createReadingRoom(session,audio);
    }catch(error){if(session)await session.end();if(viewer.open)viewer.close();throw error}
  }catch(error){audio?.close();statusLine.textContent=error.message}
}
document.querySelector<HTMLButtonElement>('#tour').onclick=()=>openRoom(false);
document.querySelector<HTMLButtonElement>('#enter').onclick=()=>openRoom(true);
document.querySelector<HTMLButtonElement>('#leave').onclick=()=>viewer.close();
viewer.onclose=()=>{room?.close();room=null;document.querySelector<HTMLButtonElement>('#tour').focus()};
document.querySelector<HTMLSelectElement>('#station').onchange=e=>room?.visit((e.currentTarget as HTMLSelectElement).selectedIndex);

const view=new URLSearchParams(location.search).get('view');
if(view==='room'||view==='mobile')openRoom(false);
