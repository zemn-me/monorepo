import { seededRandomFromString } from '#root/ts/math/random/seeded.js';

// SI units throughout. English oak averages 675 kg/m³ at 12% moisture
// (https://www.wood-database.com/english-oak/). Panel area is the sum
// of the recessed fields, which are thinner than the rails and stiles.
export function oakLeafMass(width:number,height:number,thickness:number,panelArea=0,panelThickness=thickness) {
	return 675*(width*height*thickness-panelArea*(thickness-panelThickness));
}

export function doorMechanics(width:number,mass:number) {
	// Approximate the hung leaf as a uniform plate about its vertical edge.
	const inertia=mass*width**2/3;
	return {
		mass, inertia, width,
		// Equal angular driving stiffness: natural frequency scales as sqrt(k/I).
		frequencyRatio:Math.sqrt((45*.9**2/3)/inertia),
		impactEnergy:(angularSpeed:number)=>.5*inertia*angularSpeed**2,
	};
}

export type HingeLeaf = 'door' | 'cupboard' | 'window';

export type HingeMaterial = 'timber' | 'glazed' | 'iron';

// Relative power coupled from the pin into, and radiated by, the leaf.
// These are voicing estimates for structure-borne sound, not measurements
// of airborne transmission loss through a closed door.
const hingeTransmission = {
	timber: {body: .64, treble: .30},
	glazed: {body: .54, treble: .76},
	iron: {body: .80, treble: .88},
};
export function hingeRadiation(material:HingeMaterial) {
	const {body,treble}=hingeTransmission[material];
	return {amplitude:Math.sqrt(body), highShelfDb:10*Math.log10(treble/body)};
}

// A tonal approximation of the hinge and its mounting. A light iron
// casement transmits more of the upper squeal than a heavy timber panel.
export function hingePitch(leaf:HingeLeaf,mass:number,speed:number,opening:boolean,material:HingeMaterial=leaf==='window' ? 'glazed' : 'timber') {
	const mounting=material==='glazed' ? 1.32 : material==='iron' ? 1.14 : 1;
	const loading=Math.max(.92,Math.min(1.24,(45/mass)**.12));
	const friction=opening ? .96+.08*Math.min(1,speed/8) : .76+.32*Math.min(1.5,speed/8);
	return mounting*loading*friction;
}

// The low rubbing sound follows the whole leaf's load. Pin squeal
// depends on bearing pressure, so a small furniture hinge can sing
// under a light load. Approximate a 1 kg nominal cabinet leaf, with
// diminishing returns as larger leaves also need larger pins.
export function hingeGains(leaf:HingeLeaf,mass:number,speed:number,profile:{amplitude:number;squeakGain:number}) {
	const response=(load:number)=>profile.amplitude*Math.min(2,Math.sqrt(load*speed/8));
	const friction=response(mass/45);
	const pin=leaf==='cupboard' ? response(2*mass/(1+mass)) : friction;
	return {friction,squeak:pin*profile.squeakGain};
}

// The installed hinge pin is stationary as the leaf swings. Quantizing its
// world position to millimetres also makes the two leaves of a pair distinct.
export function hingeProfile(leaf:HingeLeaf,pivot:{x:number;y:number;z:number}) {
	const id=[leaf,...[pivot.x,pivot.y,pivot.z].map(m=>Math.round(1000*m))].join('/');
	const random=seededRandomFromString(id);
	const wear=random();
	return {squeakGain:wear**2, pitch:.90+.20*random()};
}
