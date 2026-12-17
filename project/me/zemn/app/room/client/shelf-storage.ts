import type { SceneWorkshop } from './scene-workshop.js';

// Correspondence and packing supplies for the study's writing and plotting tables.
export function furnishStorageBay(w: SceneWorkshop, slot: number, x: number, y: number, front: number) {
	const z = front - 0.145;
	const { box, solid, disc, cylinder, paper, leather, brass, dark, timber, trim } = w;

	function tiedPacket(dx: number, base: number, width: number) {
		const height = 0.031, depth = 0.157;
		for (let i = 0; i < 5; i++)
			box(paper, x + dx + 0.0015 * Math.sin(i), base + height * (i + 0.5) / 5,
				z, width, height / 5, depth - 0.002 * (i % 3), 0, 0.008 * Math.sin(i));
		for (const side of [-1, 1]) {
			const bandX = x + dx + side * width * 0.27;
			box(trim, bandX, base + height + 0.001, z, 0.0025, 0.002, depth + 0.002);
			box(trim, bandX, base + height / 2, z + depth / 2 + 0.001, 0.0025, height, 0.002);
		}
	}

	function mapRoll(dx: number, base: number, length: number, radius: number) {
		const centre = x + dx;
		for (const side of [-1, 1])
			box(timber, centre, base + radius * 0.15, z + side * radius * 0.85,
				length * 0.72, radius * 0.3, 0.014);
		solid(cylinder, paper, centre, base + radius, z, radius, length, radius, 0, 0, Math.PI / 2);
		for (const side of [-1, 1]) {
			solid(cylinder, leather, centre + side * length * 0.28, base + radius, z,
				radius + 0.001, 0.012, radius + 0.001, 0, 0, Math.PI / 2);
			solid(cylinder, dark, centre + side * (length / 2 + 0.0004), base + radius, z,
				radius * 0.52, 0.001, radius * 0.52, 0, 0, Math.PI / 2);
		}
	}

	function spool(dx: number, height: number, radius: number) {
		const centre = x + dx;
		disc(timber, centre, y + 0.005, z, radius, 0.010);
		solid(cylinder, w.cloth[2]!, centre, y + height / 2, z, radius * 0.77, height - 0.018, radius * 0.77);
		for (let i = 1; i < 16; i++)
			disc(w.cloth[2]!, centre, y + 0.009 + (height - 0.018) * i / 16, z, radius * 0.8, 0.003);
		disc(timber, centre, y + height - 0.005, z, radius, 0.010);
		disc(dark, centre, y + height + 0.0005, z, radius * 0.17, 0.001);
	}

	function dispatchCase(dx: number, width: number) {
		const centre = x + dx, depth = 0.215;
		box(leather, centre, y + 0.052, z, width, 0.104, depth);
		box(leather, centre, y + 0.117, z, width + 0.003, 0.026, depth + 0.003);
		for (const side of [-1, 1])
			box(brass, centre + side * width * 0.32, y + 0.102, z + depth / 2 + 0.002,
				0.022, 0.031, 0.004);
		// Folded leather carrying handle on two brass staples.
		for (const side of [-1, 1])
			box(brass, centre + side * 0.04, y + 0.134, z, 0.012, 0.008, 0.020);
		box(leather, centre, y + 0.138, z, 0.087, 0.005, 0.012);
	}

	switch (slot) {
		case 0: dispatchCase(-0.035, 0.34); break;
		case 1: tiedPacket(-0.087, y, 0.23); tiedPacket(-0.08, y + 0.033, 0.215); spool(0.113, 0.098, 0.046); break;
		case 2: spool(-0.11, 0.15, 0.06); spool(0.022, 0.112, 0.049); break;
		case 3: mapRoll(0.018, y, 0.375, 0.052); break;
		case 4: dispatchCase(0.058, 0.24); break;
		case 5: tiedPacket(-0.08, y, 0.22); spool(0.107, 0.13, 0.052); break;
	}
}
