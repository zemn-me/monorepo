// Convert the pinned Coly Valley elevation and land-cover sources to a small offline survey.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

type Point = [number,number];
const latitude = 50.7425, longitude = -3.1912;
const earth = 6378137, radians = Math.PI/180;
const metresLat = earth*radians, metresLon = metresLat*Math.cos(latitude*radians);
const halfWidth = 0.044*metresLon, halfHeight = 0.028*metresLat;
const fieldworkHalfSpan=900;

// Bisect adjacent RPA parcel centres to estimate boundaries. The open data
// supplies centres only. Clip the cells to a local working extent.
type Parcel = { x:number; z:number; polygon:Point[] };
function parcelSurvey(centres:Point[]) {
	const parcels:Parcel[]=[];
	const lines = new Map<string,number[]>();
	for (const [x,z] of centres) {
		if (Math.hypot(x,z)>1300) continue;
		let polygon:Point[] = [[x-360,z-360],[x+360,z-360],[x+360,z+360],[x-360,z+360]];
		for (const [u,v] of centres) {
			const dx=u-x, dz=v-z, separation=dx*dx+dz*dz;
			if (!separation || separation>720**2) continue;
			const cut:Point[] = [];
			for (let i=0;i<polygon.length;i++) {
				const a=polygon[i]!, b=polygon[(i+1)%polygon.length]!;
				const fa=(a[0]-x)*dx+(a[1]-z)*dz-separation/2;
				const fb=(b[0]-x)*dx+(b[1]-z)*dz-separation/2;
				if (fa<=0) cut.push(a);
				if ((fa<0)!==(fb<0)) {
					const t=fa/(fa-fb);
					cut.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
				}
			}
			polygon=cut;
		}
		parcels.push({x,z,polygon});
		for(let i=0;i<polygon.length;i++) {
			const [a,b]=polygon[i]!, [c,d]=polygon[(i+1)%polygon.length]!;
			if (Math.hypot(a-c,b-d)<12 || Math.hypot((a+c)/2,(b+d)/2)>=1250) continue;
			// A neighbour beyond the centre cutoff may never emit the reverse edge.
			const x1=Math.round(a), z1=Math.round(b), x2=Math.round(c), z2=Math.round(d);
			const edge = x1<x2 || (x1===x2 && z1<z2) ? [x1,z1,x2,z2] : [x2,z2,x1,z1];
			lines.set(edge.join(','), edge);
		}
	}
	return {lines:[...lines.values()],parcels};
}

// Sentinel resolves the colour of a field but several tractor passes fall
// inside one source pixel. Lay the finer fieldwork inside the inferred RPA
// parcels, preserving the observed season and the wooded valley floor.
async function paintFields(source:string,out:string,parcels:Parcel[],summer:boolean) {
	const photo=await sharp(source).resize(2560,2560,{kernel:'cubic'}).removeAlpha().raw().toBuffer({resolveWithObject:true});
	const span=2*fieldworkHalfSpan, size=1536, step=span/size;
	const rgb=Buffer.alloc(size*size*3);
	const sourceAt=(x:number,z:number)=>{
		const u=Math.round((0.5-x/(2*halfWidth))*(photo.info.width-1));
		const v=Math.round((0.5-z/(2*halfHeight))*(photo.info.height-1));
		return (v*photo.info.width+u)*photo.info.channels;
	};
	// Beyond the last registered centre the original observation carries
	// through, including any texels used when filtering the edge mip.
	for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
		const k=sourceAt((size*0.5-i-0.5)*step,(size*0.5-j-0.5)*step);
		const out=3*(j*size+i);
		rgb[out]=photo.data[k]!; rgb[out+1]=photo.data[k+1]!; rgb[out+2]=photo.data[k+2]!;
	}
	const coord=(v:number)=>(0.5-v/span)*size;
	// Each cell is convex. Rasterize one span on each scanline. Distances
	// to its sides give a headland around which the machinery can turn.
	for(const {x,z,polygon} of parcels) {
		const sides=polygon.map(([a,b],i)=>{
			const [c,d]=polygon[(i+1)%polygon.length]!;
			const dx=c-a,dz=d-b,len=Math.hypot(dx,dz);
			return {a,b,c,d,dx,dz,len};
		}).filter(e=>e.len>0.1);
		if(sides.length<3) continue;
		const longest=sides.reduce((a,b)=>a.len>b.len?a:b);
		const vx=longest.dx/longest.len,vz=longest.dz/longest.len;
		const mean=[0,0,0];
		for(const [a,b] of polygon) {
			const k=sourceAt(x+(a-x)*0.42,z+(b-z)*0.42);
			for(let c=0;c<3;c++) mean[c]!+=photo.data[k+c]!/polygon.length;
		}
		const dry=summer ? Math.min(1,Math.max(0,(mean[0]!-mean[1]!+8)/22)) : 0;
		const phase=Math.sin(x*0.109+z*0.247), pitch=3.8+0.68*phase;
		const harvested=dry>0.30 && mean[0]!>66;
		const min=Math.max(0,Math.floor(coord(Math.max(...polygon.map(p=>p[1])))));
		const end=Math.min(size,Math.ceil(coord(Math.min(...polygon.map(p=>p[1])))));
		for(let j=min;j<end;j++) {
			const zz=(size*0.5-j-0.5)*step;
			const crossings=sides.filter(e=>(e.b>zz)!==(e.d>zz)).map(e=>coord(e.a+e.dx*(zz-e.b)/e.dz));
			if(crossings.length<2) continue;
			const first=Math.max(0,Math.ceil(Math.min(...crossings)-0.5));
			const last=Math.min(size,Math.ceil(Math.max(...crossings)-0.5));
			for(let i=first;i<last;i++) {
				const xx=(size*0.5-i-0.5)*step;
				let margin=Infinity;
				for(const e of sides) margin=Math.min(margin,Math.abs(e.dx*(zz-e.b)-e.dz*(xx-e.a))/e.len);
				const along=(xx-x)*vx+(zz-z)*vz;
				const across=-(xx-x)*vz+(zz-z)*vx;
				const course=across+0.0014*along*along+1.14*Math.sin(along*0.038+phase);
				const rows=0.5+0.5*Math.cos(2*Math.PI*course/pitch);
				const head=Math.min(1,Math.max(0,(margin-3)/8));
				const clover=Math.sin(0.23*across+0.06*along)*Math.cos(0.17*along+phase);
				const grain=Math.sin(i*73.376+j*91.361)*9321.3;
				const speckle=grain-Math.floor(grain)-0.5;
				const rough=harvested ? head*(14*rows**3-3)+3*clover : 4.1*clover+2*Math.sin(0.55*across+0.11*along);
				const k=sourceAt(xx,zz), offset=3*(i+j*size);
				// The uncut grass verge and hedge grow narrower on exposed
				// shoulders. Their continuous course survives oblique mip filtering.
				const bank=Math.max(0,1-margin/(2.3+0.72*Math.sin(0.16*along+phase)));
				for(let c=0;c<3;c++) {
					const observed=photo.data[k+c]!;
					const signal=mean[c]!+0.33*(observed-mean[c]!)+rough+2.7*speckle;
					rgb[offset+c]=Math.max(0,Math.min(255,signal*(1-0.44*bank)+(c===1 ? 2.4*(1-head) : 0)));
				}
			}
		}
	}
	await sharp(rgb,{raw:{width:size,height:size,channels:3}}).webp({quality:90}).toFile(out);
}

async function generate() {
	// The 3 km survey crosses both the east and the south edge of the origin tile.
	const tiles=await Promise.all(process.argv.slice(2,6).map(file=>
		sharp(file).removeAlpha().raw().toBuffer({resolveWithObject:true})));
	const size=tiles[0]!.info.width;
	function altitude(x:number,y:number) {
		let total=0;
		for(const i of [Math.floor(x),Math.floor(x)+1]) for(const j of [Math.floor(y),Math.floor(y)+1]) {
			if(i<0 || j<0 || i>=size*2 || j>=size*2) throw Error('Survey outside DEM mosaic');
			const {data,info}=tiles[Math.floor(j/size)*2+Math.floor(i/size)]!;
			const k=((j%size)*size+i%size)*info.channels;
			const h=256*data[k]!+data[k+1]!+data[k+2]!/256-32768;
			total+=h*(1-Math.abs(i-x))*(1-Math.abs(j-y));
		}
		return total;
	}
	const columns=2**11, lat=latitude*radians;
	const x=(((longitude+180)/360*columns)%1)*size-0.5;
	const y=(((1-Math.asinh(Math.tan(lat))/Math.PI)/2*columns)%1)*size-0.5;
	const pixelSize=2*Math.PI*earth*Math.cos(lat)/(size*columns);
	const eye=altitude(x,y)+1.62;
	const ranges=[140,275,425,650,900,1250,1750,2250,3000];
	const bearings=72;
	const relief=ranges.map(range => Array.from({length:bearings},(_,i)=>{
		const a=2*Math.PI*i/bearings;
		return Math.round(10/radians*Math.atan2(altitude(x-range*Math.sin(a)/pixelSize,y+range*Math.cos(a)/pixelSize)-eye,range));
	}));

	const collection=JSON.parse(readFileSync(process.argv[7]!, 'utf8')) as {features:{geometry:{coordinates:Point}}[]};
	const centres:Point[]=collection.features.map(({geometry:{coordinates:[lon,lat]}})=>
		[(longitude-lon)*metresLon,(lat-latitude)*metresLat]);
	const crop=await sharp(process.argv[6]!).removeAlpha().raw().toBuffer({resolveWithObject:true});
	// Average over the CROME hexagons. The published legend assigns (0,153,0)
	// to clusters of trees. Seven fractional levels resolve their margins.
	const width=128, cover=Buffer.alloc(width*width);
	for(let j=0;j<width;j++) for(let i=0;i<width;i++) {
		let wood=0, pixels=0;
		for(let v=Math.floor(j*crop.info.height/width);v<(j+1)*crop.info.height/width;v++)
			for(let u=Math.floor(i*crop.info.width/width);u<(i+1)*crop.info.width/width;u++) {
				const k=(u+v*crop.info.width)*crop.info.channels;
				const r=crop.data[k]!,g=crop.data[k+1]!,b=crop.data[k+2]!;
				if(g>r+38 && g>b+38 && r<120) wood++;
				pixels++;
			}
		cover[j*width+i]=Math.round(7*wood/pixels);
	}
	console.log('// Generated from the Coly Valley survey and RPA land-cover sources.');
	console.log('export const ranges = '+JSON.stringify(ranges)+';');
	console.log('export const relief = '+JSON.stringify(relief)+';');
	console.log('export const coverWidth = '+width+';');
	console.log('export const fieldworkHalfSpan = '+fieldworkHalfSpan+';');
	console.log('export const coverHalfSpan = '+JSON.stringify([halfWidth,halfHeight])+' as const;');
	console.log('export const coverData = '+JSON.stringify(cover.toString('base64'))+';');
	const {lines,parcels}=parcelSurvey(centres);
	console.log('export const banks: readonly (readonly [number,number,number,number])[] = '+JSON.stringify(lines)+';');
	const output = process.argv[10]!;
	const seasons = [
		{ source: process.argv[8]!, season: 'spring', sheet: 'fieldwork', cut: false },
		{ source: process.argv[9]!, season: 'summer', sheet: 'haycut', cut: true },
	];
	await Promise.all(seasons.flatMap(({ source, season, sheet, cut }) => [
		sharp(source)
			.avif({ quality: 94, effort: 4, chromaSubsampling: '4:4:4' })
			.toFile(join(output, 'farway-' + season + '.avif')),
		paintFields(source, join(output, 'farway-' + sheet + '.webp'), parcels, cut),
	]));
}
void generate();
