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

// A tonal approximation of the hinge and its mounting. A light iron
// casement transmits more of the upper squeal than a heavy timber panel.
export function hingePitch(leaf:HingeLeaf,mass:number,speed:number,opening:boolean) {
	const mounting=leaf==='window' ? 1.32 : 1;
	const loading=Math.max(.92,Math.min(1.24,(45/mass)**.12));
	const friction=opening ? .96+.08*Math.min(1,speed/8) : .76+.32*Math.min(1.5,speed/8);
	return mounting*loading*friction;
}
