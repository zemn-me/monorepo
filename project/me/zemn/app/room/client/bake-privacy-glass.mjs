// One period of rolled glass, in metres. Light enters a flat exterior
// face and leaves through the fluted interior surface.
const pitch=.012, relief=.00048, thickness=.004, index=1.52;
const bearings=13, elevations=7, ranges=33, maxDistance=1.6;
const tau=2*Math.PI;
function transmission(n1,n2,a,b) {
	const s=(n1*a-n2*b)/(n1*a+n2*b), p=(n2*a-n1*b)/(n2*a+n1*b);
	return 1-(s*s+p*p)/2;
}
const coefficients=[];
for(let j=0;j<elevations;j++) for(let i=0;i<bearings;i++) {
	const bearing=i/(bearings-1)*Math.PI*.49, elevation=j/(elevations-1)*Math.PI*.49;
	const x=Math.sin(bearing)*Math.cos(elevation), y=Math.sin(elevation), z=Math.cos(bearing)*Math.cos(elevation);
	const gx=x/index, gy=y/index, gz=Math.sqrt(1-gx*gx-gy*gy);
	const entry=transmission(1,index,z,gz);
	const rays=[];
	for(let k=0;k<512;k++) {
		const phase=(k+.5)/512, slope=-tau*relief/pitch*Math.sin(tau*phase);
		const nz=1/Math.hypot(1,slope), nx=-slope*nz;
		const cos=gx*nx+gz*nz, discriminant=1-index*index*(1-cos*cos);
		if(cos<=0 || discriminant<=0) continue;
		const exit=Math.sqrt(discriminant), bend=exit-index*cos;
		const dz=index*gz+bend*nz;
		if(dz<=0) continue;
		// Sample uniformly on the exit profile. Its projected area as seen
		// from the incoming glass ray gives the intercepted incident flux.
		const flux=entry*transmission(index,1,cos,exit)*Math.max(0,1-gx/gz*slope)/512;
		const depth=thickness+relief*Math.cos(tau*phase);
		rays.push({origin:phase*pitch-depth*x/z,deflection:(index*gx+bend*nx)/dz-x/z,flux});
	}
	const power=rays.reduce((sum,ray)=>sum+ray.flux,0);
	// Horizontal RMS spread sets the footprint of the refracted bundle at
	// jambs and mullions. Near-grazing rays leave the finite room entirely.
	const spread=Math.sqrt(rays.reduce((sum,ray)=>sum+ray.flux*Math.min(4,ray.deflection**2),0)/(power||1));
	for(let r=0;r<ranges;r++) {
		const d=maxDistance*(r/(ranges-1))**2;
		let mean=0, c=0, s=0;
		// First spatial harmonic of the ray footprint. Low-pass the solar
		// disc to suppress fine bands once its penumbra spans a reed.
		const sigma=.00233*d/(z*pitch);
		const blur=Math.exp(-.5*(tau*sigma)**2);
		for(const ray of rays) {
			const angle=tau*(ray.origin+ray.deflection*d)/pitch;
			mean+=ray.flux;
			c+=2*ray.flux*Math.cos(angle)*blur;
			s+=2*ray.flux*Math.sin(angle)*blur;
		}
		// Keep a band-limited reconstruction nonnegative and conserve the mean.
		const scale=Math.min(1,mean/(Math.hypot(c,s)||1));
		coefficients.push(mean,c*scale,s*scale,spread);
	}
}
console.log('export const reed='+JSON.stringify({pitch,relief,thickness,index,bearings,elevations,ranges,maxDistance})+';');
console.log('export const caustics=['+coefficients.map(v=>Number(v.toFixed(5))).join(',')+'];');
