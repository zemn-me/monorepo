import { storey, studyYaw } from './country-house-plan.js';
import { estateToStudy, siteYaw } from './estate-site.js';
import type { createRoomAcoustics, Point } from './room-acoustics.js';
import { shell } from './room-dimensions.js';
import { driverCircumference, exhaustsPerTurn, passDuration, railHeight, railPosition,
	referenceExhaustHz, trainDistance, trainSpeed, whistleAt } from './train-motion.js';
import { soundLevels, sourceGain } from './sound-levels.js';
import { speedOfSound, surveyPoint, terrainEdge, trainPropagation, type TerrainHeight, type TrainWeather } from './train-propagation.js';
import { audioBuffer } from './sound-renderer.js';
import { sampleRate } from './synthesis.js';

export function trainBuffers(ctx: BaseAudioContext, channels: Float32Array[]) {
	return {
		exhaust: audioBuffer(ctx, [channels[0]!], sampleRate),
		whistle: audioBuffer(ctx, [channels[1]!], sampleRate),
		impulses: channels.slice(2).map(channel => audioBuffer(ctx, [channel], ctx.sampleRate)),
	};
}

const still = {x:0,y:0,z:0};
function chimneyAt(emission: number) {
	const rail = railPosition(trainDistance(emission)+2.9);
	return {...estateToStudy(rail.x,rail.z),y:railHeight+0.54-storey,heading:rail.heading+siteYaw-studyYaw};
}
const finalChimney = surveyPoint(chimneyAt(passDuration));
export function lastTrainArrival(ear: Point, celsius: number) {
	const listener = surveyPoint(ear);
	return passDuration+Math.hypot(finalChimney.x-listener.x,finalChimney.y-listener.y,
		finalChimney.z-listener.z)/speedOfSound(celsius);
}
export function emissionGain(emitted: number) {
	return Math.max(0,Math.min(1,emitted/0.10,(passDuration-emitted)/0.10));
}
export function heardTrain(t: number, ear: Point, velocity: Point = still, celsius = 20) {
	const listener = surveyPoint(ear), soundSpeed = speedOfSound(celsius);
	// Solve arrival = emission + range(emission)/c. This accounts for the
	// whole acoustic flight even when the visitor arrives in mid-whistle.
	let emitted = t;
	function chimney(s: number) {
		const scene = chimneyAt(s);
		const position = surveyPoint(scene);
		const dx = position.x-listener.x, dy = position.y-listener.y, dz = position.z-listener.z;
		const range = Math.hypot(dx,dy,dz);
		return {scene,range,heading:scene.heading,dx,dy,dz};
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
	return {emitted,speed,doppler,range:source.range,chimney:source.scene,
		position:{x:ear.x+source.dx,y:ear.y+source.dy,z:ear.z+source.dz}};
}

export function soundTrain(ctx: BaseAudioContext, acoustics: ReturnType<typeof createRoomAcoustics>,
	seconds: number, ear: Point, buffers: ReturnType<typeof trainBuffers>, celsius: number) {
	const volume = ctx.createGain(), exhaustGain = ctx.createGain();
	const propagation = trainPropagation(ctx,volume,buffers.impulses);
	exhaustGain.connect(propagation.input);
	volume.gain.value = 0;
	const arrival = heardTrain(seconds,ear,still,celsius);
	const path = acoustics.movingDirect(volume,arrival.position);
	const started = ctx.currentTime;
	const voices = new Set<{source: AudioBufferSourceNode; fade: GainNode}>();
	function voice(buffer: AudioBuffer, destination: AudioNode, offset: number, delay: number, rate: number, loop: boolean) {
		const source = ctx.createBufferSource(), fade = ctx.createGain(), when = ctx.currentTime+delay;
		source.buffer = buffer;
		source.loop = loop;
		source.playbackRate.value = rate;
		fade.gain.value = 0;
		fade.gain.setTargetAtTime(1,when,0.003);
		source.connect(fade).connect(destination);
		source.start(when,loop ? ((offset%buffer.duration)+buffer.duration)%buffer.duration : offset);
		const active = {source,fade};
		voices.add(active);
		source.onended = () => { source.disconnect(); fade.disconnect(); voices.delete(active); };
		return active;
	}
	function retire(active: ReturnType<typeof voice>) {
		const now = ctx.currentTime;
		active.fade.gain.cancelScheduledValues(now);
		active.fade.gain.setTargetAtTime(0,now,0.003);
		active.source.stop(now+0.022);
	}
	const secondsPerMetre = exhaustsPerTurn/(driverCircumference*referenceExhaustHz);
	function running(heard: ReturnType<typeof heardTrain>) {
		return voice(buffers.exhaust,exhaustGain,trainDistance(heard.emitted)*secondsPerMetre,0,
			heard.speed*secondsPerMetre*heard.doppler,true);
	}
	let exhaust = running(arrival), whistle: ReturnType<typeof voice> | undefined;
	let previousTime = seconds, previousEmission = arrival.emitted, previousRate = arrival.doppler;
	let nextTerrain = -Infinity;
	const previousEar = {...ear}, previousSurveyEar = surveyPoint(ear), velocity = {...still};
	return {
		startSeconds: seconds,
		started,
		update(t: number, eye: Point, openArea: number, weather: TrainWeather, terrain: TerrainHeight) {
			const dt = t-previousTime;
			const distance = Math.hypot(eye.x-previousEar.x,eye.y-previousEar.y,eye.z-previousEar.z);
			const inverseDt = dt>0 && dt<=0.5 && distance<6*dt ? 1/dt : 0;
			const survey = surveyPoint(eye);
			velocity.x = (survey.x-previousSurveyEar.x)*inverseDt;
			velocity.y = (survey.y-previousSurveyEar.y)*inverseDt;
			velocity.z = (survey.z-previousSurveyEar.z)*inverseDt;
			const heard = heardTrain(t,eye,velocity,weather.temp);
			const jumped = (distance>0.1 && !inverseDt) || dt>0.5 ||
				Math.abs(heard.emitted-previousEmission-dt*previousRate)>0.025;
			if (jumped) {
				// A teleport crosses wavefronts instead of playing through them.
				// Replace both voices at the new emission time, even mid-whistle.
				retire(exhaust);
				if (whistle) retire(whistle);
				exhaust = running(heard);
				whistle = undefined;
				nextTerrain = -Infinity;
			}
			Object.assign(previousSurveyEar,survey);
			Object.assign(previousEar,eye);
			previousTime = t;
			previousEmission = heard.emitted;
			previousRate = heard.doppler;
			const now = ctx.currentTime;
			path.move(heard.position);
			exhaust.source.playbackRate.setTargetAtTime(heard.speed*secondsPerMetre*heard.doppler,now,0.016);
			const load = Math.max(0,Math.min(1,(heard.speed-trainSpeed(0))/(trainSpeed(passDuration)-trainSpeed(0))));
			exhaustGain.gain.setTargetAtTime(10**((-5+10*load)/20),now,0.035);
			const sinceWhistle = heard.emitted-whistleAt;
			if (!whistle && sinceWhistle >= -0.12 && sinceWhistle < buffers.whistle.duration)
				whistle = voice(buffers.whistle,propagation.input,Math.max(0,sinceWhistle),
					Math.max(0,-sinceWhistle/heard.doppler),heard.doppler,false);
			whistle?.source.playbackRate.setTargetAtTime(heard.doppler,now,0.016);
			if (t>=nextTerrain) {
				const indoors = eye.x>shell.east && eye.x<shell.west && eye.z>shell.south && eye.z<shell.north;
				propagation.update(heard.range,terrainEdge(eye,heard.chimney,terrain),weather,indoors ? openArea : Infinity);
				nextTerrain = t+0.085;
			}
			volume.gain.setTargetAtTime(sourceGain(soundLevels.train)*emissionGain(heard.emitted),now,0.012);
		},
		close() {
			for (const {source,fade} of voices) { source.stop(); source.disconnect(); fade.disconnect(); }
			voices.clear();
			exhaustGain.disconnect();
			propagation.close();
			volume.disconnect();
			path.disconnect();
		},
	};
}
