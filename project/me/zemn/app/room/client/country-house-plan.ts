import { flue, doorCentre, masonryDepth, shell, studyWidth, studyWindows, wingWidth } from './room-dimensions.js';

// Adapted from Lawrence Weaver, Lutyens Houses and Gardens, fig. 50, p.71.
// The west wing retains our original 6 × 7.4 m study. The drum over the
// garden bay and the access through the roof are additions to the historical composition.
// Plan east is +Z in the house survey, plan north is +X. In the engraving these
// are left and down respectively. The upper floors adapt the later sale survey.
export { studyWidth, wingWidth };
export type HearthRoom='Drawing room'|'Dining room'|'Library'|'Hall'|'Study';
export const hallWidth = 36;
export const hallDepth = 16;
export const gableFront = hallDepth+shell.west-shell.east+2*masonryDepth;
export const houseOrigin = {x:shell.east-masonryDepth-hallDepth,z:shell.south-masonryDepth};
export const storey = 3.18;
// The survey stays registered to the grounds. The interactive library has
// its own coordinates, with +X looking west and -Z looking south.
export const studyDepth=wingWidth;
export const studySite=libraryPoint(studyWidth/2,masonryDepth-shell.south);
export const westStack={east:-0.26,north:studySite.x+flue.z-houseOrigin.x};
// Position in the west wing survey, shared by the joinery and its light bake.
export const drawingTeaTable={east:wingWidth/2+.76,north:westStack.north-.29,width:.57,depth:.79};
export const studyYaw=Math.PI/2;
export function fromStudy(x:number,z:number) {
	return {x:studySite.x+z,z:studySite.z-x};
}
export function toStudy(x:number,z:number) {
	return {x:studySite.z-z,z:x-studySite.x};
}
export function placeAroundStudy(object:import('three').Object3D) {
	const {x,z}=toStudy(object.position.x,object.position.z);
	object.position.set(x,object.position.y-storey,z);
	object.rotateY(-studyYaw);
}
// Procedural masonry, weathering and lamps use the same fixed survey
// coordinates as the building, even when rendered from the study.
export function surveyGLSL(point:string) {
	return `(vec3(${studySite.x},${storey},${studySite.z})+vec3(${point}.z,${point}.y,-${point}.x))`;
}
// Both storeys share the window axes. East on the plan is left in the study.
export const drawingRoomWindows={
	south:studyWidth/2-studyWindows[0].x,
	west:studySite.x-houseOrigin.x+studyWindows[1].z,
};
export const studyDoor=studyWidth/2-doorCentre;
export const axis = hallWidth/2;
// The sale survey (p. 12, plotted in architecture/attic-survey.svg) has
// a WC over the entrance and a family bath one storey higher. Our enlarged
// first-floor washroom also has a roll-top bath.
export const porch={west:axis-2.5,east:axis+2.5,north:hallDepth+3};

export const eastWing = hallWidth-wingWidth;
export const serviceEnd = 64;
export const courtLevel=-0.745;
// Fig. 50 marks a descent against the scullery. Its underground plan
// is not shown. End the flight at the boiler-room door.
export const cellarStair={west:36.48,east:40.72,south:19,north:20.48,landing:1.18,steps:12,drop:2.16};
export const yardGate={ south:26.12, north:27.52 };
export const yardStores=[
	['Fuel',36,28,42,31],['Boots',42,28,47,31],['Yard WC',47,28,49,31],['Coal',49,28,54,31],
] as const;
export function yardStore(name:string) {
	return yardStores.some(([room])=>room===name);
}
export function openCourt(name:string) {
	return name==='Paved court' || name==='Cartway';
}
export const backStair={west:51,east:54,south:13.4,north:20,upperNorth:18,loft:2.78,steps:15,going:0.244};
export const gardenFront = 4.6;
// Offset east and north of the hall axis at the south elevation.
// Effective aperture of the five-sided bay for the room lighting.
export type HouseWindow = readonly [east:number,y:number,north:number,area:number,width:number,alongX:number,sign:number];
export const hallAperture:HouseWindow=[axis,3.13,gardenFront-2.45,23,5.2,1,-1];
export const hallBay=[[-3,0],[-2.6,-1.8],[-1.2,-3],[1.2,-3],[2.6,-1.8],[3,0]] as const;
export const hallBayGlazingInset=0.112;
export const hallBayArch={springLine:2.85,intrados:2.68,extrados:2.94,orielFace:gardenFront+.06,depth:.43};
// Unit inward normals and glazing planes in survey coordinates. A point
// inside the oriel lies on the hall side of every pane.
export const hallBayPlanes=hallBay.slice(1).map(([x,z],i)=>{
	const [a,b]=hallBay[i]!;
	const length=Math.hypot(x-a,z-b);
	const east=(b-z)/length, north=(x-a)/length;
	return {east,north,offset:east*(axis+a)+north*(gardenFront+b)+hallBayGlazingInset};
});

// Keep the balcony approach west of the new attic stair and its flue clear of the roof walk.
export const hallChimney = {east:axis+3.4,north:11.8};
export const terraceWindow = 22.7;
export const passage = 12;
// The downstairs library faces the forecourt. Its reading copies stand
// against the south wall, independently of the study above the drawing room.
export const libraryScreen=hallDepth-passage;
export const libraryPartition={halfPassage:1.14,height:1.09,thickness:0.145};
export const displayRack={span:2.18,offset:2.48,depth:0.37,bottom:1.14};
export const readingTable=libraryScreen+(gableFront-hallDepth)*0.53;
export const annualCases = [
	{ east: 3.38, north: passage, yaw: 0, levels: 2 },
	{ east: 4.32, north: passage, yaw: 0, levels: 2 },
	{ east: wingWidth, north: hallDepth + 1.55, yaw: Math.PI / 2, levels: 3 },
	{ east: wingWidth, north: hallDepth + 2.49, yaw: Math.PI / 2, levels: 3 },
];
export const annualRun = { count: 12, first: 1907, width: 0.683 };
export const libraryCase={east:2.12,north:passage+0.58,sill:0.88,clearWidth:1.04,pitch:0.37,levels:2};
// Trueplan, Little Thakeham, 11 March 2013, p.11, 1400 px wide:
// 6 m = 124 px. The court stack axes are 464 px apart, the clear
// courtyard 346 px. On the cover (1480 px wide, crop at 132,60) these
// spans are 1094 and 578 px. Vertical lines are effectively parallel.
// Interpolate inverse magnification with depth, not pixels per metre.
// https://alto2-live.s3.amazonaws.com/QZkLw1QRY2LG5uiqCI1OcDEE5vc/Qobpx8yeLNKb-KOweQVaMl7CGjM/Brochure/%5B0%5D/HlAvlQVnwE-nUR-JU93woQ.pdf
function courtRoof() {
	const planScale=124/6;
	const near=1094*planScale/464, far=578*planScale/346;
	// Corresponding eaves are on rows 453 and 506. Use their common
	// elevation to remove camera height, retaining the virtual wall plate.
	const horizon=506+(506-453)*far/(near-far);
	const eaves=(horizon-506)/far;
	function rise(row:number,depth:number) {
		// Plan rows 746 (shaft), 607 (court wall), 504 (mid-span ridge).
		const metresPerPixel=1/near+(1/far-1/near)*depth/(746-607);
		return Math.round(10*((horizon-row)*metresPerPixel-eaves))/10;
	}
	return {
		wing:rise(246,0), cap:rise(46,0),
		// The porch has its own scale, 154 photo pixels to 75 plan pixels.
		porch:Math.round(10*((horizon-295)*75/(154*planScale)-eaves))/10,
		porchPitch:(402-295)/(667-575),
		hall:rise(369,746-504),
		// The inner shafts stand above the hall fireplaces, the outer
		// groups on the projecting breasts of the two garden rooms.
		hallStack:rise(316,746-521),
		sideStack:rise(325,746-431),
		shaftSpacing:Math.round(100*61/near)/100,
		// Garden photograph p.4, width 2700, crop at 150,135:
		// left gable edge (119,299) to (314,32), in the same plane.
		gardenPitch:(299-32)/(314-119),
	};
}
export const roofProfile=courtRoof();
// The inner garden peaks clear the main ridge in the photograph.
// Half a metre of clearance is a design allowance, not a surveyed height.
export const gardenPeakRise=roofProfile.hall+0.5;
export const wallPlate=2*storey-0.2;
export const hallPitch=2*roofProfile.hall/(hallDepth-gardenFront);
const drumRadius=2.7;
// Maintain clearance where the back of the new drum meets the tiles.
const deck=Math.ceil(10*(wallPlate+drumRadius*hallPitch+0.18))/10;
export const tower = {east:axis,north:gardenFront,radius:drumRadius,slit:0.21,deck};

// The hall below remains double height. A new flight along the landing
// reaches a boarded run within the roof and a ladder under the hatch.
export const attic = {
	north: passage+1.65, width: 1.2, going: 0.28, rises: 18,
	floor: wallPlate+0.16, headroom: 2.1,
};

// Extend south under the ridge to meet the attic walk. The side walls
// are inset under the two slopes of the porch roof.
export const bath = {west:axis-1.3,east:axis+1.3,south:hallDepth-0.42,north:porch.north-0.32};

export function libraryPoint(east:number,north:number) {
	return {x:houseOrigin.x+north,z:houseOrigin.z+east};
}

export type Chamber = readonly [name: string, west: number, south: number, east: number, north: number];
export type Passage = readonly [east: number, north: number];
export interface FloorPlan {
	rooms: readonly Chamber[];
	doors: readonly Passage[];
	stairWell?: Chamber;
}

// The stair screen dies into the west jamb of the bay arch (Weaver fig. 52).
const stairScreen=axis+hallBay[0]![0]+.14;
const stair: Chamber = ['Stair',wingWidth,gardenFront,stairScreen,passage];
export const stairLanding=2.2;
// Weaver fig. 50 shows the foot beside the drawing room, climbing north
// and turning east. The first-floor survey (p. 12) shows two parallel
// flights returning west from the hall balcony, one on each side of the well.
export const mainStair={
	west:wingWidth+0.1, width:1.12, foot:6.64, turn:8.9, balconyEast:stairScreen, balconyWest:stairScreen-2,
	returnHead:stairScreen-3.5, returnWidth:1.78, screenDoor:5.97, gardenDoor:11.78,
	drawingDoor:5.87, lower:8, middle:6, upper:4,
};
export const stairRise=storey/(mainStair.lower+mainStair.middle+mainStair.upper);
export const stairCrossHead=mainStair.west+mainStair.width+(mainStair.middle-1)*.33;
export const stairBalconyHeight=(mainStair.lower+mainStair.middle)*stairRise;
// Stone slab and its plaster soffit, measured down from the walking surface.
export const landingThickness=.166, soffitThickness=.042;
export const stairApproach=(mainStair.balconyWest+mainStair.balconyEast)/2;
export const balconyRunner={east:stairApproach,north:8.24,width:.96,length:3.28,thickness:.012};
export const stairUpperDoor=(mainStair.west+mainStair.returnHead)/2;
// The door beyond the lavatory screens the pantry and service passage from the entrance hall.
export const pantryScreen=30;
export const groundFloor: FloorPlan = {
	rooms: [
		['Drawing room',0,0,wingWidth,passage],
		stair,
		['Hall',stairScreen,gardenFront,eastWing,passage],
		['Dining room',eastWing,0,hallWidth,passage],
		['Corridor',wingWidth,passage,pantryScreen,hallDepth],
		['Pantry lobby',pantryScreen,passage,hallWidth,hallDepth],
		['Library',0,passage,wingWidth,gableFront],
		['Cloakroom',wingWidth,hallDepth,wingWidth+2.4,20],
		['Porch',porch.west,hallDepth,porch.east,porch.north],
		['Lavatory',eastWing,hallDepth,30,hallDepth+3],
		['WC',eastWing,hallDepth+3,30,gableFront],
		['Pantry',30,hallDepth,hallWidth,gableFront],
		['Passage',hallWidth,11.2,serviceEnd,13.4],
		['Scullery',hallWidth,13.4,41,19],
		['Kitchen',41,13.4,51,20],
		['Back stair',backStair.west,backStair.south,backStair.east,backStair.north],
		['Store',54,13.4,59,18],
		['Servants’ hall',59,13.4,serviceEnd,18],
		['Larders',50,20,54,26],
		['Paved court',hallWidth,20,50,28],
		['Cartway',50,26,54,28],
		...yardStores,
	],
	doors: [[wingWidth,(passage+hallDepth)/2],[wingWidth,mainStair.drawingDoor],[stairApproach,passage],[stairScreen,mainStair.screenDoor],[stairScreen,10],[eastWing,6],[31,passage],
		[9.5,hallDepth],[18,hallDepth],[29,hallDepth],[29,19],[pantryScreen,(passage+hallDepth)/2],[33,hallDepth],
		[hallWidth,12.7],[39,13.4],[41,16.29],[46,13.4],[52,13.4],[backStair.west,19.23],[52,backStair.north],[56,13.4],[61,13.4],
		[45,20],[50,22],[50,27],...yardStores.map(([,w,s,e]):Passage=>[(w+e)/2,s])],
};

// Fig. 183, first-floor plan. The scale of the service range is adapted
// to the existing kitchen and stair below. Two ordinary risers are used
// at the corridor changes of level; the engraving gives no elevations.
export const passageRise=.32;
export const quartersHallSouth=16;
export const serviceBedrooms: Chamber[]=[
	['First service bedroom',38,11.2,42,quartersHallSouth],
	['Second service bedroom',42,11.2,45.8,quartersHallSouth],
	['Third service bedroom',45.8,11.2,49.7,quartersHallSouth],
	['Fourth service bedroom',55.5,11.2,59,quartersHallSouth],
	['End service bedroom',59,11.2,serviceEnd,18],
];
// Sale survey p.12, first floor: the bedroom spans the forecourt gable.
// Its private washroom occupies the court-facing return behind the bedroom.
// Register the survey proportions to the existing east-wing masonry.
export const eastBedroomSouth=gableFront-(gableFront-hallDepth)*.60;
const eastWashroomEnd=eastWing+wingWidth*.26;
export const dressingDoorNorth=18.4;
export const firstFloor: FloorPlan = {
	// The flight opens south onto the back landing. Its sides bound the
	// passages but the void itself must never acquire a floor or furnishings.
	stairWell: ['Back stair',backStair.west,backStair.south,backStair.east,backStair.upperNorth],
	rooms: [
		['Study',0,0,studyWidth,studyDepth],
		['Stair gallery',studyWidth,0,wingWidth,studyDepth],
		['Book passage',0,studyDepth,wingWidth,passage],
		stair,
		['Landing',0,passage,hallWidth,hallDepth],
		['Guest room',0,hallDepth,wingWidth,gableFront],
		['Dressing room',wingWidth,hallDepth,wingWidth+2.4,20],
		['Nursery',eastWing,0,hallWidth,7.2],
		['Night nursery',eastWing,7.2,hallWidth,passage],
		['Bedroom washroom',eastWing,hallDepth,eastWashroomEnd,eastBedroomSouth],
		['Bedroom lobby',eastWashroomEnd,hallDepth,hallWidth,eastBedroomSouth],
		['East bedroom',eastWing,eastBedroomSouth,hallWidth,gableFront],
		['Lavatory',porch.west,hallDepth,porch.east,porch.north],
		['Service lobby',hallWidth,11.2,38,18],
		['Servants’ passage',38,quartersHallSouth,51,18],
		['Stair lobby',49.7,11.2,51,quartersHallSouth],
		['Back landing',51,11.2,54,13.4],
		['Service bath and WC',46,18,49.9,20],
		['Airing cupboard',44,18,46,20],
		['East service lobby',54,11.2,55.5,quartersHallSouth],
		['East stair landing',54,quartersHallSouth,59,18],
		...serviceBedrooms,
	],
	doors: [[studyDoor,studyDepth],[(studyWidth+wingWidth)/2,studyDepth],
		[studyDoor,passage],[wingWidth,passage-stairLanding/2],[wingWidth,gardenFront+.14+mainStair.returnWidth/2],[wingWidth,dressingDoorNorth],[stairUpperDoor,passage],[31,passage],[5,hallDepth],[eastWashroomEnd+1,hallDepth],
		[(eastWing+eastWashroomEnd)/2,eastBedroomSouth],[eastWashroomEnd+1,eastBedroomSouth],[axis,hallDepth],[31,7.2],[hallWidth,14.75],[38,17],[50.33,16],[51,12.25],[54,12.25],[54.8,16],
		[45,18],[47.1,18],[40,16],[44,16],[48,16],[57,16],[59,17]],
};

// The lamp centres are shared by the porcelain fittings and the architectural light bake.
function planWashroom(full:boolean) {
	const [,west,south,east,north]=firstFloor.rooms.find(([name])=>name==='Lavatory')!;
	const plan=full ? bath : {west:west+0.32,south:south+0.08,east:east-0.32,north:north-0.32};
	const floorHeight=(full ? attic.floor : storey)+0.018;
	const height=full ? 2.44 : storey-0.26;
	const basin=0.165, side=(plan.west-plan.east)/2;
	const pendant=[0,height-0.429,0] as const;
	const brackets=[basin-0.49,basin+0.49].map(z=>[side+0.216,1.81,z] as const);
	const sill=full ? wallPlate+.51 : storey+.86;
	const window={width:1.22,sill,head:full ? sill+1.26 : storey+2.34};
	return {plan,floorHeight,height,basin,pendant,brackets,window};
}

export const washroomPlans={bathroom:planWashroom(true),lavatory:planWashroom(false)};
// Page 12 of the sale survey (architecture/attic-survey.svg). Preserve
// the three garden chambers, private east bath and cross-landing. The
// added observatory walk takes a strip out of the middle chamber.
// Stop the landing short of the two stacks on north 11.8.
export const loft = {
	west:9.25, east:26.75, south:7.55, landing:10.05, north:11.18,
	westPartition:13.75, bathWest:23.75, bathNorth:12.54, height:2.34,
	walkWest:axis-attic.width/2, walkEast:axis+attic.width/2,
};
export const secondFloor:FloorPlan={
	rooms:[
		['West attic bedroom',loft.west,loft.south,loft.westPartition,loft.landing],
		['Middle attic bedroom',loft.westPartition,loft.south,loft.walkWest,loft.landing],
		['East attic bedroom',loft.walkEast,loft.south,loft.east,loft.landing],
		['Attic en suite',loft.bathWest,loft.landing,loft.east,loft.bathNorth],
		['West attic landing',loft.west,loft.landing,loft.walkWest,loft.north],
		['East attic landing',loft.walkEast,loft.landing,loft.bathWest,loft.north],
	],
	doors:[[12.85,loft.landing],[16.54,loft.landing],[19.5,loft.landing],[24.65,loft.landing]],
};
export const occupiedFloors=[groundFloor,firstFloor,secondFloor] as const;
export function floorBase(level:number) { return level===2 ? attic.floor : level*storey; }

// Two stone gables flank the observatory. A smaller leaded dormer
// lights the displaced middle bedroom without cutting into the drum.
const gableCentre=(wingWidth+axis-3)/2;
export const loftLights=[
	{east:gableCentre,north:gardenFront,width:2.56,sill:.94},
	{east:15.32,north:6.18,width:.74,sill:1.54},
	{east:hallWidth-gableCentre,north:gardenFront,width:2.56,sill:.94},
];
export const loftHead=2.28;

// A partition belongs to a pair of adjoining rooms. Deriving the common
// run once avoids doubling the wall and makes a doorway serve both rooms.
export function partitions({rooms,doors,stairWell}: FloorPlan) {
	const neighbours=stairWell ? [...rooms,stairWell] : rooms;
	const runs = [];
	for (const [i,a] of rooms.entries()) for (const b of neighbours.slice(i+1)) {
		const vertical = a[3] === b[1] || b[3] === a[1];
		if (!vertical && b===stairWell) continue;
		if (!vertical && a[4] !== b[2] && b[4] !== a[2]) continue;
		const line = vertical ? Math.max(a[1],b[1]) : Math.max(a[2],b[2]);
		const low = vertical ? Math.max(a[2],b[2]) : Math.max(a[1],b[1]);
		const high = vertical ? Math.min(a[4],b[4]) : Math.min(a[3],b[3]);
		if (low >= high) continue;
		const openings = doors.filter(([x,z]) => vertical ? x===line && z>low && z<high : z===line && x>low && x<high);
		const centres=openings.map(point=>point[vertical ? 1 : 0]).sort((x,y)=>x-y);
		// Split a shared wall midway between consecutive openings.
		for(let j=0;j<Math.max(1,centres.length);j++) {
			runs.push({a:a[0],b:b[0],line,vertical,door:centres[j],
				low:j ? (centres[j-1]!+centres[j]!)/2 : low,
				high:j+1<centres.length ? (centres[j]!+centres[j+1]!)/2 : high});
		}
	}
	return runs;
}

export function roomAt(plan: FloorPlan, east: number, north: number) {
	return plan.rooms.find(([,w,s,e,n]) => east>w && east<e && north>s && north<n)?.[0];
}

export function libraryPlacement() {
	const librarySite=libraryPoint(libraryCase.east,libraryCase.north);
	const locationInStudy=toStudy(librarySite.x,librarySite.z);
	const screenSite=libraryPoint(wingWidth/2,passage+libraryScreen);
	const display={...displayRack,...toStudy(screenSite.x,screenSite.z),bottom:displayRack.bottom-storey};
	const annuals=annualCases.map(({east,north,yaw,levels})=>{
		const site=libraryPoint(east,north);
		return {...toStudy(site.x,site.z),yaw,levels,...annualRun};
	});
	return {...libraryCase,annuals,x:locationInStudy.x,front:locationInStudy.z,sill:libraryCase.sill-storey,display};
}
