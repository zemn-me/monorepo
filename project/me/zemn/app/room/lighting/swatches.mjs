// Replay the workshop's painters in a hermetic browser. Average in linear
// light so a small white motif contributes its actual share of bounced light.
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
import { chromiumPath } from '#root/ts/bin/host/chromium/path.js';
import { fileURLToPath } from 'node:url';

const bundle=await build({
	stdin:{resolveDir:fileURLToPath(new URL('../client/',import.meta.url)),contents:`
		export {studyCurtainFabric} from './curtains.js';
		export {animalCarpet} from './animal-carpet.js';
		export {paintStudyRug} from './woven-rugs.js';
		export {paintHouseCarpet,designs,runner} from './house-carpets.js';
		export {deskRug,bookcaseRug,hearthRug} from './room-dimensions.js';
		export {bathroomFinishes,lilyPanel} from './bathroom-finishes.js';
		export {chamberPaper} from './chamber-paper.js';
	`},
	bundle:true,write:false,format:'iife',globalName:'paint',
});
const browser=await puppeteer.launch({executablePath:chromiumPath,pipe:true,headless:true,
	args:['--no-sandbox','--disable-gpu']});
try {
	const page=await browser.newPage();
	await page.addScriptTag({content:bundle.outputFiles[0].text});
	const begin=performance.now();
	const result=await page.evaluate(()=>{
		const linear=Array.from({length:256},(_,i)=>i<=10 ? i/3294.6 : ((i/255+.055)/1.055)**2.4);
		function surface(width,height,draw) {
			const canvas=document.createElement('canvas');
			canvas.width=width; canvas.height=height;
			const c=canvas.getContext('2d',{willReadFrequently:true});
			draw(c,width,height);
			const pixels=c.getImageData(0,0,width,height).data;
			const sum=[0,0,0];
			let weight=0;
			for(let i=0;i<pixels.length;i+=4) {
				for(let j=0;j<3;j++) sum[j]+=linear[pixels[i+j]]*pixels[i+3];
				weight+=pixels[i+3];
			}
			if(!weight) throw Error('Empty material swatch');
			return {texture:{repeat:{set(){}},rgb:sum.map(x=>x/weight)}};
		}
		const workshop={surface,mat:(_,params)=>({userData:{},...params})};
		const result={central:surface(2048,1320,paint.animalCarpet).texture.rgb,
			curtain:paint.studyCurtainFabric(surface).rgb,paper:paint.chamberPaper(surface).rgb,lily:paint.lilyPanel(workshop).map.rgb};
		for(const [key,m] of Object.entries(paint.bathroomFinishes(workshop))) result[key]=m.map.rgb;
		for(const [pattern,area] of Object.entries({domeRug:paint.deskRug,flatweave:paint.bookcaseRug,hearthRug:paint.hearthRug})) {
			const warp=Math.round(area.width*670),weft=Math.round(area.depth*670),scale=2048/Math.max(warp,weft);
			result[pattern]=surface(Math.round(warp*scale),Math.round(weft*scale),
				(c,width,height)=>paint.paintStudyRug(c,{pattern,width,height,warp,weft})).texture.rgb;
		}
		for(const design of Object.keys(paint.designs)) {
			result['rug-'+design]=surface(1024,paint.runner(design)?1024:680,c=>paint.paintHouseCarpet(design,c)).texture.rgb;
		}
		return result;
	});
	console.error("Paint and integrate swatches (ms)",Math.round(performance.now()-begin));
	process.stdout.write(JSON.stringify(result));
} finally {
	await browser.close();
}
