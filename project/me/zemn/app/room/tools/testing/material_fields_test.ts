import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { expect, test } from '@jest/globals';
import { sampleMaterial } from '../material-fields.js';

test('grain across a fruit-store plank has no painted joint down its length', () => {
	// The first return-wall course spans U=0.477..0.529. Average along its
	// length so individual pores and growth rings can remain dark.
	function meanRed(u: number) {
		let sum = 0;
		for (let i = 0; i < 128; i++)
			sum += sampleMaterial('barn-boards', u, i / 128).colour[0];
		return sum / 128;
	}
	const adjacent = (meanRed(0.495) + meanRed(0.505)) / 2;
	expect(meanRed(0.5)).toBeGreaterThan(adjacent - 12);
	const grain = Array.from({ length: 128 }, (_, i) =>
		sampleMaterial('barn-boards', 0.5, i / 128).colour[0]);
	expect(Math.max(...grain) - Math.min(...grain)).toBeGreaterThan(10);
});

test('the dressed gate cap has continuous mineral grain across its face', () => {
	// Inspect adjacent texels across the part of the old tile where a mortar
	// course crossed the cap. Fine grains can vary without a sharp joint.
	let strongestEdge = 0;
	for (let x = 250; x < 410; x++) {
		let previous = sampleMaterial('gate-sandstone', x / 1024, 480 / 1024).colour[0];
		for (let y = 481; y <= 625; y++) {
			const red = sampleMaterial('gate-sandstone', x / 1024, y / 1024).colour[0];
			strongestEdge = Math.max(strongestEdge, Math.abs(red - previous));
			previous = red;
		}
	}
	expect(strongestEdge).toBeGreaterThan(3);
	expect(strongestEdge).toBeLessThan(20);
});

test('the exported brick normals lean away from the raised face on both texture axes', async () => {
	const path = fileURLToPath(new URL('../../generated/orchard-brick-normal.avif', import.meta.url));
	const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
	expect([info.width, info.height]).toEqual([1024, 1024]);
	const height = (x: number, y: number) =>
		sampleMaterial('orchard-brick', x / info.width, y / info.height).height;

	// Compare opposite sides of a vertical and a horizontal mortar joint.
	// Image rows increase towards negative V. Compression can perturb neutral
	// channels, so check the direction and a substantial tilt at each edge.
	for (const [x, y] of [[84, 11], [87, 14], [11, 27], [21, 30]] as const) {
		const normalX = height(x - 1, y) - height(x + 1, y);
		const normalY = height(x, y + 1) - height(x, y - 1);
		const offset = (y * info.width + x) * info.channels;
		const red = data[offset]! - 127.5, green = data[offset + 1]! - 127.5;
		const agreement = (red * normalX + green * normalY) /
			(Math.hypot(red, green) * Math.hypot(normalX, normalY));
		expect(agreement).toBeGreaterThan(0.95);
		expect(Math.hypot(red, green)).toBeGreaterThan(45);
		expect(data[offset + 2]).toBeGreaterThan(127);
	}
});

test('the Farway field sheets cover their inner survey and show the July hay cut', async () => {
	async function fieldSheet(name:string) {
		const path=fileURLToPath(new URL('../../terrain/'+name,import.meta.url));
		const {data,info}=await sharp(path).removeAlpha().raw().toBuffer({resolveWithObject:true});
		return (x:number,z:number)=>{
			const i=Math.floor((0.5-x/1800)*info.width), j=Math.floor((0.5-z/1800)*info.height);
			return data[3*(i+j*info.width)]!;
		};
	}
	const spring=await fieldSheet('farway-fieldwork.webp'), summer=await fieldSheet('farway-haycut.webp');
	// At the centre of the view the cut field above the fold has warmed,
	// while the neighbouring pasture retains its much darker sward.
	expect(summer(250,15)).toBeGreaterThan(spring(250,15)+35);
	expect(summer(250,15)).toBeGreaterThan(summer(345,-50)+45);
	for(let x=-899;x<=899;x+=31) for(let z=-899;z<=899;z+=31) {
		if(!summer(x,z) || !spring(x,z)) throw Error('Unpainted parcel inside the registered survey');
	}
});
