import type { createRoomAcoustics, Point } from './room-acoustics.js';
import { shell } from './room-dimensions.js';
import { driverCircumference, exhaustsPerTurn, passDuration, railHeight, railwayScale, railPosition,
	referenceExhaustHz, trainDistance, trainSpeed, whistleAt } from './train-motion.js';
import { soundLevels, sourceGain } from './sound-levels.js';
import { sampleRate } from './synthesis.js';

export function trainBuffers(ctx: BaseAudioContext, pcm: {exhaust: Float32Array; whistle: Float32Array}) {
	function buffer(samples: Float32Array) {
		const result = ctx.createBuffer(1,samples.length,sampleRate);
		result.getChannelData(0).set(samples);
		return result;
	}
	return {exhaust:buffer(pcm.exhaust),whistle:buffer(pcm.whistle)};
}

const soundSpeed = 343, still = {x:0,y:0,z:0};
function surveyEar(eye: Point) {
	// The house and working lawn retain their dimensions; the first relief
	// ring begins at 48 scene metres. A walker on the line shares its scale.
	const u = Math.max(0,Math.min(1,(Math.hypot(eye.x,eye.z)-16)/32));
	const scale = 1+(1/railwayScale-1)*u*u*(3-2*u);
	return {x:eye.x*scale,y:1.62+(eye.y-1.62)*scale,z:eye.z*scale};
}
export function heardTrain(t: number, ear: Point, velocity: Point = still) {
	const listener = surveyEar(ear);
	// Solve arrival = emission + range(emission)/c. This accounts for the
	// whole acoustic flight even when the visitor arrives in mid-whistle.
	let emitted = t;
	function chimney(s: number) {
		const rail = railPosition(trainDistance(s)+2.9);
		const position = {x:rail.x/railwayScale, y:1.62+(railHeight+0.54-1.62)/railwayScale, z:rail.z/railwayScale};
		const dx = position.x-listener.x, dy = position.y-listener.y, dz = position.z-listener.z;
		const range = Math.hypot(dx,dy,dz);
		return {range,heading:rail.heading,dx,dy,dz};
	}
	let source = chimney(emitted);
	for (let i=0; i<4; i++) {
		emitted = t-source.range/soundSpeed;
		source = chimney(emitted);
	}
	const speed = trainSpeed(emitted);
	const sourceRadial = speed*(source.dx*Math.sin(source.heading)+source.dz*Math.cos(source.heading))/(source.range || 1);
	const listenerRadial = (velocity.x*source.dx+velocity.y*source.dy+velocity.z*source.dz)/(source.range || 1);
	const doppler = (soundSpeed+listenerRadial)/(soundSpeed+sourceRadial);
	return {emitted,speed,doppler,range:source.range,
		position:{x:ear.x+source.dx,y:ear.y+source.dy,z:ear.z+source.dz}};
}

export function soundTrain(ctx: BaseAudioContext, acoustics: ReturnType<typeof createRoomAcoustics>,
	seconds: number, ear: Point, buffers: ReturnType<typeof trainBuffers>) {
	const filter = ctx.createBiquadFilter(), volume = ctx.createGain(), exhaustGain = ctx.createGain();
	filter.type = 'lowpass';
	filter.Q.value = Math.SQRT1_2;
	filter.connect(volume);
	exhaustGain.connect(filter);
	volume.gain.value = 0;
	const arrival = heardTrain(seconds,ear);
	const path = acoustics.movingDirect(volume,arrival.position);
	const started = ctx.currentTime;
	function voice(buffer: AudioBuffer, destination: AudioNode, offset: number, delay: number, rate: number, loop: boolean) {
		const source = ctx.createBufferSource();
		source.buffer = buffer;
		source.loop = loop;
		source.playbackRate.value = rate;
		source.connect(destination);
		source.start(ctx.currentTime+delay,loop ? ((offset%buffer.duration)+buffer.duration)%buffer.duration : offset);
		return source;
	}
	const secondsPerMetre = exhaustsPerTurn/(driverCircumference*referenceExhaustHz);
	const exhaust = voice(buffers.exhaust,exhaustGain,trainDistance(arrival.emitted)*secondsPerMetre,0,
		arrival.speed*secondsPerMetre*arrival.doppler,true);
	let whistle: AudioBufferSourceNode | undefined;
	let previousTime = seconds;
	const previousEar = {...ear}, previousSurveyEar = surveyEar(ear), velocity = {...still};
	return {
		startSeconds: seconds,
		started,
		update(t: number, eye: Point, openArea: number) {
			const dt = t-previousTime;
			// A teleport changes the listening position instantaneously. Only
			// continuous head and walking motion contributes a receiver velocity.
			const distance = Math.hypot(eye.x-previousEar.x,eye.y-previousEar.y,eye.z-previousEar.z);
			const inverseDt = dt>0 && dt<=0.5 && distance<6*dt ? 1/dt : 0;
			const survey = surveyEar(eye);
			velocity.x = (survey.x-previousSurveyEar.x)*inverseDt;
			velocity.y = (survey.y-previousSurveyEar.y)*inverseDt;
			velocity.z = (survey.z-previousSurveyEar.z)*inverseDt;
			Object.assign(previousSurveyEar,survey);
			Object.assign(previousEar,eye);
			previousTime = t;
			const heard = heardTrain(t,eye,velocity);
			const now = ctx.currentTime;
			path.move(heard.position);
			exhaust.playbackRate.setTargetAtTime(heard.speed*secondsPerMetre*heard.doppler,now,0.016);
			// Increasing admission under load drives harder exhausts as the
			// train accelerates. Whistle pressure remains independent of wheel RPM.
			const load = Math.max(0,Math.min(1,(heard.speed-trainSpeed(0))/(trainSpeed(passDuration)-trainSpeed(0))));
			exhaustGain.gain.setTargetAtTime(10**((-5+10*load)/20),now,0.035);
			const sinceWhistle = heard.emitted-whistleAt;
			if (!whistle && sinceWhistle >= -0.12 && sinceWhistle < buffers.whistle.duration)
				whistle = voice(buffers.whistle,filter,Math.max(0,sinceWhistle),Math.max(0,-sinceWhistle/heard.doppler),heard.doppler,false);
			whistle?.playbackRate.setTargetAtTime(heard.doppler,now,0.016);
			const indoors = eye.x > shell.east && eye.x < shell.west && eye.z > shell.south && eye.z < shell.north;
			const opening = indoors ? Math.min(1,openArea/0.48) : 1;
			const exposed = Math.sin(Math.PI*Math.max(0,Math.min(1,heard.emitted/passDuration)));
			volume.gain.setTargetAtTime(sourceGain(soundLevels.train)*exposed**1.6*(0.20+0.80*opening),now,0.05);
			filter.frequency.setTargetAtTime((720+3100*opening)/(1+heard.range/850),now,0.05);
		},
		close() {
			exhaust.stop();
			exhaust.disconnect();
			whistle?.stop();
			whistle?.disconnect();
			exhaustGain.disconnect();
			filter.disconnect();
			volume.disconnect();
			path.disconnect();
		},
	};
}
