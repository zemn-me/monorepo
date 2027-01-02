import { birdPath, choosePerches, routeBirdCall } from './bird-propagation.js';
import { ChamberPartitions } from './chamber-visibility.js';
import { chamberAt, bakeChamberDecays, chamberDecay } from './house-acoustics.js';
import { houseOrigin,studySite,gardenFront,storey } from './country-house-plan.js';
import { estateToStudy } from './estate-site.js';
import { diffuseResponse } from './diffuse-response.js';
import { driverCircumference, exhaustsPerTurn, passDuration, railHeight, railPosition, railwayScale, trainDistance, trainSpeed, trainTime } from './train-motion.js';
import { atmosphericLoss, diffractionLoss, sashTransmission, speedOfSound, surveyPoint, terrainEdge } from './train-propagation.js';
import { trainSeconds } from './railway.js';
import { emissionGain, heardTrain, lastTrainArrival } from './train-sound.js';
import { expect, test } from '@jest/globals';
import { centralRug, deskRug, studyWindows } from './room-dimensions.js';
import { createRoomAcoustics, firstReflections, positionAcousticPath } from './room-acoustics.js';
test('a floor reflection travels the mirrored path and is damped where it crosses the carpet', () => {
	const overFloor = (x: number) =>
		firstReflections({ x, y: 1, z: 0 }, { x, y: 1, z: 1 }).find(
			r => r.image.y < 0
		)!;
	const carpet = overFloor(0),
		wood = overFloor(((centralRug.x + centralRug.width / 2) + (deskRug.x - deskRug.width / 2)) / 2);
	expect(carpet.delay).toBeCloseTo((Math.sqrt(5) - 1) / 343, 6);
	expect(overFloor(deskRug.x).cutoff).toBe(carpet.cutoff);
	expect(overFloor(centralRug.x).cutoff).toBe(carpet.cutoff);
	expect(wood.delay).toBe(carpet.delay);
	expect(carpet.cutoff).toBeLessThan(wood.cutoff);
	expect(carpet.gain).toBeLessThan(wood.gain);
});

test('a footfall retains its source distance and changes sides when the listener turns', () => {
	const ear = {x: 0, y: 1.61, z: 0};
	const shoe = {x: 0.085, y: 0.012, z: 0};
	let x = 0, z = 0;
	const pan = {setPosition(lateral: number, _y: number, median: number) { x = lateral; z = median; }};
	for (const sign of [-1, 1]) {
		positionAcousticPath(pan, shoe, ear, {x: sign, y: 0, z: 0});
		expect(x).toBeCloseTo(sign * 0.085);
		expect(z).toBeCloseTo(-1.598);
		expect(Math.atan2(x, -z) * 180 / Math.PI).toBeCloseTo(sign * 3.045, 2);
	}
	positionAcousticPath(pan, {x: 1, y: ear.y, z: 0}, ear, {x: 1, y: 0, z: 0});
	expect(x).toBe(1);
	expect(z).toBeCloseTo(0);
});

test('the engine accelerates along track chainage and its four exhaust strokes follow each axle turn', () => {
	const speedAt = (t: number) => {
		const a = railPosition(trainDistance(t-0.1)), b = railPosition(trainDistance(t+0.1));
		return Math.hypot(b.x-a.x,b.z-a.z)/(0.2*railwayScale);
	};
	expect(speedAt(18)).toBeCloseTo(trainSpeed(18),1);
	expect(speedAt(55)).toBeCloseTo(trainSpeed(55),1);
	expect(trainSpeed(0)/0.44704).toBeCloseTo(18,5);
	expect(trainSpeed(passDuration)/0.44704).toBeCloseTo(25,5);
	expect(passDuration).toBeCloseTo(63.6,1);
	const turn = trainTime(trainDistance(35)+driverCircumference)-35;
	expect(exhaustsPerTurn/turn).toBeCloseTo(8.0,1);
	expect(trainTime(trainDistance(35))).toBeCloseTo(35,8);
});

test('arrival phase and Doppler agree for approach, recession and a walking listener', () => {
	const ear = {x:0,y:1.64,z:0.5};
	const approaching = heardTrain(24,ear), receding = heardTrain(57,ear);
	expect(approaching.doppler).toBeGreaterThan(1);
	expect(receding.doppler).toBeLessThan(1);
	expect(approaching.emitted+approaching.range/speedOfSound(20)).toBeCloseTo(24,5);
	expect(receding.emitted+receding.range/speedOfSound(20)).toBeCloseTo(57,5);
	const besideTrack = railPosition(trainDistance(40)+2.9);
	const nearby = heardTrain(40,{...estateToStudy(besideTrack.x+1,besideTrack.z),y:6.73-storey});
	expect(nearby.range).toBeLessThan(8);
	const walking = {x:1.4,y:0,z:0}, dt = 0.01;
	const a = heardTrain(24,ear,walking);
	const b = heardTrain(24+dt,{...ear,x:ear.x+walking.x*dt},walking);
	expect(a.doppler).toBeGreaterThan(approaching.doppler);
	expect((b.emitted-a.emitted)/dt).toBeCloseTo(a.doppler,3);
	// An engine already under way has covered the same number of axle turns
	// whether the listener joined this frame or heard the preceding frame.
	const beats = (trainDistance(b.emitted)-trainDistance(a.emitted))*exhaustsPerTurn/driverCircumference;
	expect(beats/dt).toBeCloseTo(a.speed*exhaustsPerTurn/driverCircumference*a.doppler,2);
});

test('air absorption matches the 1 kHz ISO table and cooler air delays the whistle', () => {
	const weather = {temp:-20,cloud:0,wet:0,mist:0};
	const loss = atmosphericLoss(weather);
	expect(loss[3]! * 1000).toBeCloseTo(9.14,2);
	expect(loss[6]!).toBeGreaterThan(loss[0]!);
	const eye = {x:0,y:1.64,z:0.5};
	expect(heardTrain(25,eye,undefined,-20).emitted).toBeLessThan(heardTrain(25,eye,undefined,20).emitted);
});

test('window transmission combines glass, joint leakage and actual opening area as energy', () => {
	const wallOpening = 2.72*(2.40-0.92);
	const openLights = 5*(2.72/5-0.064-0.006)*(2.40-0.92-0.066)*(1-Math.cos(0.485*Math.PI));
	for (const [band,loss] of [17,20,26,32,33,26].entries()) {
		const shut = 0.004+0.996*10**(-loss/10);
		for (const area of [0,0.04,openLights,wallOpening]) {
			const opening = area/wallOpening;
			expect(sashTransmission(band,area)**2).toBeCloseTo(opening+(1-opening)*shut,6);
		}
	}
});

test('terrain diffraction follows the highest intervening ridge and its Fresnel clearance', () => {
	const eye = {x:-5,y:2,z:0}, engine = {x:5,y:2,z:0};
	const loss = (h: number,hz: number) => diffractionLoss(terrainEdge(eye,engine,()=>h),hz,343);
	expect(loss(-2,125)).toBe(0);
	expect(loss(2,1000)).toBeCloseTo(6.03,1);
	expect(loss(3,4000)).toBeGreaterThan(loss(3,125));
});

test('the first and last exhaust wavefronts reach two listeners at their respective flight times', () => {
	const rail = railPosition(trainDistance(passDuration)+2.9);
	for (const ear of [{x:0,y:1.64,z:0.5},{...estateToStudy(rail.x+1,rail.z),y:6.73-storey}]) {
		const at = (t: number) => emissionGain(heardTrain(t,ear,undefined,15).emitted);
		const chimney = railPosition(2.9);
		const a = surveyPoint({...estateToStudy(chimney.x,chimney.z),y:railHeight+0.54-storey}), b = surveyPoint(ear);
		const first = Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)/speedOfSound(15);
		const last = lastTrainArrival(ear,15);
		expect(at(first-0.01)).toBe(0);
		expect(at(first+0.05)).toBeGreaterThan(0);
		expect(at(last-0.01)).toBeGreaterThan(0);
		expect(at(last+0.01)).toBe(0);
		const schedule = (t: number) => trainSeconds(12,16,1000*(t-60),s=>s<last);
		expect(schedule((passDuration+last)/2)).toBeCloseTo((passDuration+last)/2);
		expect(schedule(last+0.01)).toBeUndefined();
	}
});

test('the diffuse field keeps its stereo energy and reflection onset at device sample rates', () => {
	for (const rate of [44100, 48000]) {
		const [left, right] = diffuseResponse(rate);
		expect(left!.length).toBe(right!.length);
		expect(left!.findIndex(sample => sample !== 0) / rate).toBeCloseTo(0.0176, 4);
		expect(right).not.toEqual(left);
		for (const ear of [left!, right!]) {
			const energy = ear.reduce((sum, sample) => sum + sample * sample, 0);
			expect(Math.sqrt(energy)).toBeCloseTo(0.15, 5);
		}
	}
});


function spatialFixture() {
	const pans: {panningModel: string; xyz: number[]}[] = [];
	const edges=new Map<object,object[]>();
	function node() {
		return {connect<T extends object>(target: T) { edges.set(this,[...(edges.get(this) ?? []),target]); return target; }, disconnect() {}};
	}
	const levels:number[]=[];
	const delays:{value:number}[]=[];
	const parameter = () => ({value:0, setTargetAtTime(value:number) {levels.push(value);}});
	const reverb=node();
	const context = {
		currentTime:0,sampleRate:48000,
		destination:node(),
		createConvolver:()=>reverb,
		createGain:() => ({...node(),gain:parameter()}),
		createDelay:() => {
			const delayTime={value:0, setTargetAtTime(value:number) { this.value=value; }};
			delays.push(delayTime);
			return {...node(),delayTime};
		},
		createBiquadFilter:() => ({...node(),Q:parameter(),frequency:parameter()}),
		createPanner() {
			const pan = {...node(),panningModel:'equalpower',xyz:[0,0,0],
				setPosition(x:number,y:number,z:number) { this.xyz=[x,y,z]; }};
			pans.push(pan);
			return pan;
		},
	};
	const room = createRoomAcoustics(context as unknown as BaseAudioContext);
	const ear = {x:1,y:1,z:1}, front = {x:0,y:0,z:-1}, up = {x:0,y:1,z:0};
	room.update(ear,front,up);
	return {room,pans,edges,reverb,ear,front,up,levels,delays,input:node() as unknown as AudioNode,context};
}

test('every path from the fan to the listener and reverb passes through distance attenuation',()=>{
	const {room,input,ear,front,up,edges,reverb,pans,context,levels}=spatialFixture();
	room.setWallLoss(()=>16);
	room.connect(input,ear);
	function reaches(node:object,goal:object,allowPanners:boolean):boolean {
		if(node===goal) return true;
		if(!allowPanners && pans.some(pan=>pan===node)) return false;
		return (edges.get(node) ?? []).some(next=>reaches(next,goal,allowPanners));
	}
	for(const goal of [reverb,context.destination]) {
		expect(reaches(input,goal,true)).toBe(true);
		expect(reaches(input,goal,false)).toBe(false);
	}
	room.update({...ear,x:30},front,up);
	expect(levels).toContain(10**(-16/20));
	room.close();
});

test('a door blocks the direct ray only while closed, and a solid floor blocks it on either side',()=>{
	const partitions=new ChamberPartitions();
	let closed=true;
	partitions.wall([],0,true,31,13,14,0,2,()=>closed);
	partitions.deck(30,12,32,15,storey);
	const world=(east:number,height:number)=>({x:studySite.z-houseOrigin.z-east,y:height-storey,z:13.5-studySite.x+houseOrigin.x});
	const loss=partitions.acousticLoss(),left=world(30.5,1),right=world(31.5,1);
	expect(loss(left,right)).toBeGreaterThan(0);
	closed=false;
	expect(loss(left,right)).toBe(0);
	expect(loss(left,world(30.5,4))).toBeGreaterThan(0);
});

test('the two storeys of the hall share one decay, and upholstery shortens it',()=>{
	const eye={x:studySite.z-houseOrigin.z-18,z:gardenFront+2-studySite.x+houseOrigin.x,y:-1};
	expect(chamberAt(eye)).toBe('0/Hall');
	expect(chamberAt({...eye,y:eye.y+storey})).toBe('0/Hall');
	const profiles=bakeChamberDecays();
	expect(profiles['0/Hall']!.rt60).toBeGreaterThan(profiles['1/Study']!.rt60);
	expect(chamberDecay(5,6,3,12,false).rt60).toBeLessThan(chamberDecay(5,6,3,0,false).rt60);
});

test('a nod changes direct elevation without turning the six reflection paths into HRTF filters', () => {
	const {room,pans,ear,input,up} = spatialFixture();
	const source = {x:2,y:2,z:3};
	room.connect(input,source);
	room.connect(input,source);
	expect(pans).toHaveLength(7);
	expect(pans[0]!.panningModel).toBe('HRTF');
	expect(pans[0]!.xyz).toEqual([1,1,2]);
	expect(pans.slice(1).every(p => p.panningModel==='equalpower')).toBe(true);
	room.update(ear,up,{x:0,y:0,z:1});
	expect(pans[0]!.xyz).toEqual([1,2,-1]);
	room.close();
});

test('direct sound retains spatial playback at capacity and releases HRTF slots', () => {
	const {room,pans,input,ear,front,up,context} = spatialFixture();
	room.connect(input,{...ear,diffuse:true});
	expect(pans.every(p => p.panningModel==='equalpower')).toBe(true);
	const release = room.connect(input,{x:2,y:1,z:1});
	for (let i=0;i<8;i++) room.connect(input,{x:i,y:0,z:2,openAir:true});
	expect(pans.filter(p => p.panningModel==='HRTF')).toHaveLength(8);
	expect(pans.at(-1)!.panningModel).toBe('equalpower');
	release();
	context.currentTime=0.2;
	room.update(ear,front,up);
	const train = room.movingDirect(input,ear);
	train.move({x:3,y:0,z:-5});
	expect(pans.at(-1)!.panningModel).toBe('HRTF');
	expect(pans.at(-1)!.xyz).toEqual([2,-1,-6]);
	train.disconnect();
	room.close();
});

test('each bird keeps a separate orchard fork and a distinct bearing through the same sash', () => {
	const ear = {x:0,y:1.6,z:0};
	const left = {x:-3,y:2.8,z:-15}, right = {x:3,y:1,z:-15};
	expect(choosePerches([right,left],[[-4,-14],[-2,-14]])).toEqual([left,right]);
	const route = (bird: typeof left, open = 4) => birdPath(bird,ear,studyWindows[0],open,5,0,343);
	expect(route(left).point.x).toBeLessThan(0);
	expect(route(right).point.x).toBeGreaterThan(0);
	expect(route(left).point.y).toBeGreaterThan(ear.y);
	expect(route(left).range).toBeCloseTo(Math.hypot(3,1.2,15));
	expect(route(left,0).gain).toBeLessThan(route(left).gain/5);
	const screened = birdPath(left,ear,studyWindows[1],4,5,0,343);
	expect(screened.range).toBeGreaterThan(route(left).range);
	expect(screened.gain).toBeLessThan(route(left).gain);
});

test('a single call follows the listener through both apertures and releases both sets of paths', () => {
	const {room,pans,ear,front,up,input,context} = spatialFixture();
	const call = routeBirdCall(context as unknown as BaseAudioContext,room,input,
		{x:-3,y:2,z:-18},ear,[{openArea:2},{openArea:1}],5,0,343);
	const direct = pans.filter(p=>p.panningModel==='HRTF');
	expect(direct).toHaveLength(2);
	const angle = () => direct[0]!.xyz[0]! / -direct[0]!.xyz[2]!;
	expect(angle()).toBeCloseTo(-4/19);
	ear.x = 0;
	room.update(ear,front,up);
	call.update();
	expect(angle()).toBeCloseTo(-3/19);
	room.update(ear,{x:0,y:0,z:1},up);
	expect(direct[0]!.xyz[0]).toBeGreaterThan(0);
	call.close();
	const last = [...direct[0]!.xyz];
	room.update(ear,front,up);
	expect(direct[0]!.xyz).toEqual(last);
});
