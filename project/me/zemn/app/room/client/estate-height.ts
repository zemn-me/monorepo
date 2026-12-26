import { MathUtils } from 'three';
import { fromEstate } from './estate-site.js';
import { railHeight, trackX } from './train-motion.js';
import { cellarStair, courtLevel, hallWidth, houseOrigin, serviceEnd } from './country-house-plan.js';
import { valleyHeight } from './coly-landscape.js';

export function estateHeight(x: number,z: number) {
	const site=fromEstate(x,z);
	// Retain the threshold levels. Grade away from the terrace and the
	// north drive before blending back into the surveyed valley.
	const apron=MathUtils.smoothstep(site.x,4,15)*(1-MathUtils.smoothstep(Math.abs(site.z),5,15));
	const fall=MathUtils.smoothstep(-site.z,4,12)*(1-MathUtils.smoothstep(Math.abs(site.x),4,12));
	let surveyed=valleyHeight(x,z,
	-0.74 - 1.25*apron - 0.82*fall +
	0.12 * Math.sin(x * 0.3 + z * 0.14) +
	0.07 * Math.cos(z * 0.47 - x * 0.23) +
	0.98 * MathUtils.smoothstep(-z, 13, 31) +
	Math.max(0, -z - 30) * (0.105 + 0.037 * Math.sin(x * 0.084 + z * 0.049)) +
	Math.max(0, x - 25) * (0.10 + 0.05 * Math.cos(z * 0.11 + x * 0.06)));
	// Grade the cutting beside the track down to the ballast, with a
	// shallow berm on the valley side and a rising bank behind the line.
	if(x>45 && z>-26 && z<34) {
		const bank=x-trackX(z);
		const ceiling=railHeight-0.13+0.57*Math.max(0,bank-0.45)+0.16*Math.min(0,bank+0.45);
		const weight=MathUtils.smoothstep(Math.min(z+26,34-z),0,4)*(1-MathUtils.smoothstep(Math.abs(bank),3,9));
		surveyed=MathUtils.lerp(surveyed,Math.min(surveyed,ceiling),weight);
	}
	// Cut a level bench into the east bank for the domestic offices.
	// Retain the valley profile beyond the garden and the library outlook.
	const east=site.z-houseOrigin.z, north=site.x-houseOrigin.x;
	const setback=Math.hypot(Math.max(0,hallWidth-east,east-serviceEnd),Math.max(0,11.2-north,north-31));
	// Feather the cartway into the yard, 15 mm below the flags.
	const entry=Math.max(Math.abs(north-27)-1.09,Math.abs(east-55)-1.6);
	const grade=MathUtils.lerp(-0.76,-0.84-0.004*(east-hallWidth),MathUtils.smoothstep(entry,0,1.6));
	// Drop all triangles beneath the external boiler stair, including
	// one diagonal of the pasture mesh hidden by the adjoining floors.
	if(east>cellarStair.west-1.8 && east<cellarStair.east+1.8 &&
		north>cellarStair.south-1.8 && north<cellarStair.north+1.8)
		return courtLevel-cellarStair.drop-0.2;
	return MathUtils.lerp(surveyed,grade,
		(1-MathUtils.smoothstep(setback,4,38))*MathUtils.smoothstep(east,hallWidth-6,hallWidth-1));
}
