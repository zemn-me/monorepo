export const surfaces = [
	'orchard-grass','orchard-path','orchard-brick','bank-stone','barn-slate',
	'gate-sandstone','barn-boards','weathered-shed-wood','walnut-veneer','plotting-oak','hide',
] as const;
export type MaterialName = typeof surfaces[number];

// Periodic relief and colour fields sampled in canonical tile coordinates.
type Pigment = readonly [number, number, number];
interface SurfaceSample {
	colour: Pigment;
	height: number;
	roughness?: number;
}
const tau = 2 * Math.PI;
const smooth = (x: number) => x * x * (3 - 2 * x);
const fract = (x: number) => x - Math.floor(x);
const wrap = (x: number, period: number) => ((x % period) + period) % period;
const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;

function hash(x: number, y: number, seed: number) {
	let value = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(y, 0x5bd1e995) ^ seed;
	value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
	return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function noise(u: number, v: number, nx: number, ny: number, seed: number) {
	const x = Math.floor(u * nx), y = Math.floor(v * ny);
	const a = smooth(fract(u * nx)), b = smooth(fract(v * ny));
	const left = wrap(x, nx), right = wrap(x + 1, nx);
	const top = wrap(y, ny), bottom = wrap(y + 1, ny);
	return mix(mix(hash(left, top, seed), hash(right, top, seed), a),
		mix(hash(left, bottom, seed), hash(right, bottom, seed), a), b);
}

function pigment(base: Pigment, shade: number): Pigment {
	return [base[0] + shade, base[1] + shade, base[2] + shade];
}

type Wood = {base: Pigment; figure: number; weather: number; vertical: boolean};
const timbers = {
	'walnut-veneer': {base: [138, 105, 81], figure: 1.2, weather: 0, vertical: true},
	'barn-boards': {base: [206, 201, 181], figure: 0.4, weather: 0.45, vertical: true},
	'weathered-shed-wood': {base: [96, 75, 57], figure: 0.6, weather: 1, vertical: false},
} satisfies Record<string, Wood>;

function timber(u: number, v: number, wood: Wood): SurfaceSample {
	// The store models the joints between planks. Each sawn face carries continuous grain.
	const cut = v + wood.figure * (0.06 * Math.sin(tau * u) * Math.cos(tau * v) +
		0.018 * noise(u, v, 3, 5, 19));
	const rings = 0.5 + 0.5 * Math.sin(tau * (49 * cut + 1.2 * noise(u, v, 4, 9, 7)));
	const pores = Math.pow(noise(u, cut, 95, 480, 331), 7);
	const fibre = noise(u, cut, 11, 350, 73) - 0.5;
	const ray = Math.max(0, noise(u, cut, 48, 130, 22) - 0.62);
	const bleach = wood.weather * (noise(u, v, 5, 70, 32) - 0.5);
	const shade = 12 * (rings*rings - 0.375) + 22 * fibre - 66 * pores +
		42 * ray + 37 * bleach;
	return {colour: pigment(wood.base, shade), height: 0.1 * fibre - pores};
}

// Open earlywood vessels collect darker stain in interrupted bands. Between
// them the denser latewood takes a smoother wax finish. The broad oak rays
// are much less frequent than the fibres running along the length of a board.
function waxedOak(across: number, along: number): SurfaceSample {
	const cut = across + 0.043 * Math.cos(tau * along) * Math.sin(tau * across)
		+ 0.017 * noise(across, along, 8, 3, 219);
	const phase = fract(33 * cut + 1.6 * noise(across, along, 7, 2, 67));
	const earlywood = Math.exp(-((phase - 0.27) ** 2) / 0.017);
	const vessels = noise(cut, along, 340, 42, 232) ** 3;
	const fibre = noise(cut, along, 228, 16, 406) - 0.5;
	const ray = Math.max(0, noise(across + 0.13 * Math.sin(tau * along), along, 48, 101, 91) - 0.73);
	const shade = 19 * fibre - earlywood * (5 + 63 * vessels) + 53 * ray;
	return {colour: pigment([161, 126, 88], shade), height: 0.13 * fibre - earlywood * vessels};
}

function masonry(u: number, v: number, material: string): SurfaceSample {
	const brick = material === 'orchard-brick';
	const nx = brick ? 12 : 33, ny = brick ? 34 : 24;
	const displaced = v + (brick ? 0.002 : 0.012) * (noise(u, v, 16, 15, 41) - 0.5);
	const row = Math.floor(displaced * ny);
	const x = u * nx + (row & 1) * 0.5 + (brick ? 0.09 : 0.27) * (noise(u, 0, 7, 1, wrap(row,ny)+11)-0.5);
	const col = Math.floor(x);
	const width = fract(x), height = fract(displaced * ny);
	const boundary = Math.min(Math.min(width, 1-width) / nx, Math.min(height, 1-height) / ny);
	const grit = noise(u, v, 290, 290, 75) - 0.5;
	const jointWidth = brick ? 0.0019 : 0.0015;
	const face = smooth(Math.min(1, Math.max(0, (boundary + grit * 0.0015)/jointWidth)));
	const stone = hash(wrap(col,nx),wrap(row,ny),387);
	const fissure = noise(u,v,23,38,42) - 0.5;
	const weather = noise(u, v, 29, 31, 463);
	const lichen = Math.max(0,(weather+.38*noise(u,v,118,133,14)-.83)*44);
	const grain = 51*grit + 31*fissure + lichen;
	let base: Pigment, mortar: Pigment;
	if (brick) {
		const firing = hash(wrap(col,nx),wrap(row,ny),94);
		base = [144+65*stone, 77+50*stone+15*firing, 45+46*stone+19*firing];
		mortar = [176,157,131];
	} else {
		base = [115+48*stone,108+45*stone,97+40*stone];
		mortar = [76,71,63];
	}
	return {colour: [mix(mortar[0],base[0],face)+grain,mix(mortar[1],base[1],face)+grain,mix(mortar[2],base[2],face)+grain],
		height: face * (1.2+0.8*stone) + grit*0.28 + fissure*0.34};
}

// Rubble facing has broad, rounded stones at uneven heights, with packed earth
// between them. A perturbed cellular partition keeps neighbouring edges paired.
function rubble(u:number,v:number):SurfaceSample {
	const x=8*u+.18*noise(u,v,19,17,13), y=16*v+.22*noise(u,v,11,27,63);
	const ix=Math.floor(x),iy=Math.floor(y);
	let nearest=Infinity, second=Infinity, mineral=0;
	for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) {
		const a=wrap(ix+i,8), b=wrap(iy+j,16);
		const dx=Math.abs(x-(ix+i+.5+.60*(hash(a,b,541)-.5)));
		const dy=Math.abs(y-(iy+j+.5+.46*(hash(a,b,39)-.5)));
		// Flattened fieldstone with softened corners.
		const d=Math.max(dx,dy)+.24*Math.min(dx,dy);
		if(d<nearest) {second=nearest;nearest=d;mineral=hash(a,b,87);}
		else if(d<second) second=d;
	}
	const edge=Math.min(1,Math.max(0,(second-nearest-.10)/.25));
	const face=smooth(edge), moss=noise(u,v,39,32,91);
	const grit=(noise(u,v,335,338,19)-.5)*22;
	const light=(70+40*mineral)*face;
	return {colour: [41+light+grit-11*moss,37+.86*light+grit+6*moss,24+.76*light+grit-4*moss],
		height:face*(1.3+mineral)+grit*.008};
}

// Lay down the leaves of a close-cut sward in a periodic tile. Each shoot
// carries three leaves, each with its own bearing, tapered tip and midrib.
// A few older leaves dry to straw among the living ones.
const turfCells=88;
const turfShoots=Array.from({length:turfCells*turfCells},(_,i)=>{
	// Mix shuffled cell indices before deriving bearings and colours. Adjacent
	// roots may share a moisture patch, but do not comb in one direction.
	let state=Math.imul(i+1,0x9e3779b1);
	function unit() {
		state=(state+0x6d2b79f5)|0;
		let v=Math.imul(state^(state>>>15),1|state);
		v^=v+Math.imul(v^(v>>>7),61|v);
		return ((v^(v>>>14))>>>0)/4294967296;
	}
	const x=unit(), y=unit(), azimuth=tau*unit();
	const leaves=Array.from({length:3},(_,j)=>{
		const angle=azimuth+j*2.40+0.64*(unit()-0.5);
		return {dx:Math.cos(angle),dy:Math.sin(angle),length:0.48+0.49*unit(),
			width:0.047+0.068*unit(),straw:unit()<0.16,light:0.77+0.38*unit()};
	});
	return {x,y,leaves};
});

function shortTurf(u:number,v:number):SurfaceSample {
	const x=u*turfCells, y=v*turfCells, ix=Math.floor(x), iy=Math.floor(y);
	const felt=noise(u,v,192,195,64)-0.5;
	const moss=noise(u,v,25,27,291)-0.5;
	const base=15*felt+11*moss;
	let red=68+base,green=76+base,blue=40+base, height=0;
	for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) {
		const shoot=turfShoots[wrap(iy+j,turfCells)*turfCells+wrap(ix+i,turfCells)]!;
		const dx=x-(ix+i+shoot.x),dy=y-(iy+j+shoot.y);
		for(const leaf of shoot.leaves) {
			const along=(dx*leaf.dx+dy*leaf.dy)/leaf.length;
			if(along<0 || along>1) continue;
			const width=(1-along*along)*leaf.width;
			const across=Math.abs(dx*leaf.dy-dy*leaf.dx);
			if(across>=width) continue;
			const ridge=1-across/width;
			const tip=along*(2-along);
			const lift=(0.20+0.65*tip+0.15*ridge)*leaf.light;
			if(lift<=height) continue;
			height=lift;
			const edge=Math.min(1,(width-across)*20);
			const tint=0.68+0.33*lift+0.08*ridge;
			red=mix(68+base,(leaf.straw?163:106)*tint,edge);
			green=mix(76+base,(leaf.straw?145:122)*tint,edge);
			blue=mix(40+base,(leaf.straw?91:63)*tint,edge);
		}
	}
	return {colour:[red,green,blue],height:height*0.56+0.12*felt};
}

function ground(u:number, v:number):SurfaceSample {
	const soil = noise(u,v,13,14,65)-0.5;
	const fine = noise(u,v,447,469,64)-0.5;
	// Jittered aggregate: each pebble has a single mineral tone and rounded crown.
	const count=135, x=u*count, y=v*count, ix=Math.floor(x), iy=Math.floor(y);
	let crown=0, tone=0;
	for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) {
		const a=wrap(ix+i,count), b=wrap(iy+j,count);
		const dx=x-(ix+i+.15+.70*hash(a,b,12)), dy=y-(iy+j+.15+.70*hash(a,b,97));
		const radius=.19+.49*hash(a,b,224);
		const h=1-(dx*dx+1.22*dy*dy)/(radius*radius);
		if(h>crown){crown=h;tone=hash(a,b,181);}
	}
	const shade=44*soil+27*fine+crown*(tone*76-10);
	return {colour:pigment([132,120,92],shade),height:crown+soil*.28+fine*.18};
}

function hide(u:number,v:number):SurfaceSample {
	// Voronoi borders form connected furrows between pebbles of tanned hide.
	const x=u*155, y=v*112, ix=Math.floor(x), iy=Math.floor(y);
	let near=Infinity, next=Infinity;
	for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) {
		const a=wrap(ix+i,155),b=wrap(iy+j,112);
		const dx=x-(ix+i+.5+.65*(hash(a,b,11)-.5));
		const dy=y-(iy+j+.5+.65*(hash(a,b,83)-.5));
		const d=dx*dx+dy*dy;
		if(d<near){next=near;near=d;} else if(d<next) next=d;
	}
	const hump=1-Math.exp(-5*(next-near));
	const pores=noise(u,v,480,480,71)-.5;
	return {colour:[0,0,0],height:.53*hump+.22*pores,
		roughness:Math.round(195-66*hump+23*pores+25*(noise(u,v,8,6,98)-.5))};
}

function sandstone(u: number, v: number): SurfaceSample {
	// The gate piers and entrance flags have modeled joints. The dressed
	// stone itself shows fine mineral grains over faint bands of bedding.
	const grains = noise(u, v, 290, 290, 75) - 0.5;
	const bed = noise(u, v, 11, 37, 42) - 0.5;
	return { colour: pigment([148, 134, 106], 34 * grains + 20 * bed), height: 0.28 * grains + 0.34 * bed };
}

export function sampleMaterial(name: MaterialName, u: number, v: number): SurfaceSample {
	switch (name) {
		case 'gate-sandstone': return sandstone(u, v);
		case 'bank-stone': return rubble(u, v);
		case 'hide': return hide(u, v);
		case 'plotting-oak': return waxedOak(u, v);
		case 'orchard-path': return ground(u, v);
		case 'orchard-grass': return shortTurf(u, v);
		case 'orchard-brick':
		case 'barn-slate': return masonry(u, v, name);
		case 'walnut-veneer':
		case 'weathered-shed-wood':
		case 'barn-boards': {
			const wood = timbers[name];
			return wood.vertical ? timber(v, u, wood) : timber(u, v, wood);
		}
	}
	throw new Error(`Unknown material: ${name satisfies never}`);
}
