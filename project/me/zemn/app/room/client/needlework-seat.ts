import type { SceneWorkshop } from './scene-workshop.js';

// A tent-stitch chart after the fruit-tree seats at Bateman's, NT 760838.1.
export function needleworkSeat(workshop: SceneWorkshop) {
	return workshop.surface(512, 512, (ctx, width, height) => {
		const count = 80, sx = width / count, sy = height / count;
		const palette = ['#59442f', '#98794c', '#bd9d64', '#556340', '#76804c', '#984c35', '#654b35'];
		const chart = new Uint8Array(count * count).fill(1);
		function stitch(x: number, y: number, colour: number) {
			if (x >= 0 && x < count && y >= 0 && y < count) chart[y * count + x] = colour;
		}
		for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) {
			const edge = Math.min(x, y, count - 1 - x, count - 1 - y);
			if (edge === 5 || edge === 10) stitch(x,y,6);
			else if (edge > 5 && edge < 10) stitch(x,y,(x+y)%8 < 4 ? 3 : 2);
		}
		for (let y = 19; y <= 64; y++) {
			const trunk = 39 + Math.round(1.6 * Math.sin(y * 0.12));
			for (let dx = -1; dx <= 1; dx++) stitch(trunk+dx,y,6);
		}
		for (const [tier, reach] of [[29,8],[39,14],[50,20],[57,15]] as const) {
			for (const side of [-1,1]) for (let i = 1; i <= reach; i++) {
				const x = 40 + side*i, y = tier - Math.round(i*0.65);
				stitch(x,y,6);
				if (i % 5 === 2) {
					for (let leaf = 0; leaf < 4; leaf++) {
						stitch(x+side*leaf,y-1-leaf,3);
						stitch(x+side*leaf,y-2-leaf,4);
					}
					stitch(x,y+1,5); stitch(x+1,y+1,5); stitch(x,y+2,5);
				}
			}
		}
		ctx.fillStyle = palette[0]!;
		ctx.fillRect(0,0,width,height);
		ctx.lineCap = 'round'; ctx.lineWidth = 0.85 * sx;
		for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) {
			ctx.strokeStyle = palette[chart[y * count + x]!]!;
			ctx.beginPath();
			ctx.moveTo((x+0.14)*sx,(y+0.82)*sy);
			ctx.lineTo((x+0.84)*sx,(y+0.15)*sy);
			ctx.stroke();
		}
	}).texture;
}
