import { shell } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';

export const sofaTable = { x: shell.east + 0.64, z: -1.86, halfX: 0.24, halfZ: 0.24 };

export function placeSideTable(w: SceneWorkshop) {
	const { x, z } = sofaTable;
	const top = 0.61;
	w.disc(w.dark, x, top - 0.018, z, 0.24, 0.036);
	w.disc(w.trim, x, top - 0.045, z, 0.211, 0.018);
	for (let leg = 0; leg < 3; leg++) {
		const angle = (leg * 2 * Math.PI) / 3;
		const lx = x + 0.16 * Math.cos(angle),
			lz = z + 0.16 * Math.sin(angle);
		w.disc(w.dark, lx, 0.28, lz, 0.018, 0.56);
		w.ball(w.trim, lx, 0.52, lz, 0.028, 0.046, 0.028);
		w.ball(w.dark, lx, 0.027, lz, 0.023, 0.025, 0.023);
	}
}
