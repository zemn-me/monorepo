import * as T from 'three';

// A small, repeating patch of grit breaks up the path at walking distance.
// Mipmaps blend it into the colour of the aggregate further down the garden.
export function gravelSurface(random: () => number) {
	const size = 128,
		data = new Uint8Array(size * size * 4);
	for (let i = 0; i < size * size; i++) {
		const v = 150 + Math.floor(70 * random());
		data.set([v, v, v, 255], i * 4);
	}
	for (let i = 0; i < 1200; i++) {
		const x = Math.floor(random() * (size - 3)),
			y = Math.floor(random() * (size - 3));
		const v = 140 + Math.floor(100 * random());
		for (const [dx, dy, k] of [
			[0, 0, 1],
			[1, 0, 0.93],
			[0, 1, 0.85],
			[1, 1, 0.77],
		] as const)
			data.set(
				[v * k, v * k, v * k, 255],
				4 * ((y + dy) * size + x + dx)
			);
	}
	const tex = new T.DataTexture(data, size, size);
	tex.wrapS = tex.wrapT = T.RepeatWrapping;
	tex.generateMipmaps = true;
	tex.minFilter = T.LinearMipmapLinearFilter;
	tex.magFilter = T.LinearFilter;
	tex.needsUpdate = true;
	return tex;
}

export function gardenGate(garden: T.Group, x: number, z: number) {
	const stone = new T.MeshLambertMaterial({ color: 0xb4a78d });
	const iron = new T.MeshLambertMaterial({ color: 0x38423a });
	function block(
		parent: T.Object3D,
		mat: T.Material,
		px: number,
		py: number,
		pz: number,
		w: number,
		h: number,
		d: number
	) {
		const part = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
		part.position.set(px, py, pz);
		part.castShadow = part.receiveShadow = true;
		parent.add(part);
		return part;
	}
	for (const side of [-1, 1]) {
		const px = x + 1.22 * side;
		block(garden, stone, px, -0.33, z, 0.45, 1.2, 0.45);
		block(garden, stone, px, 0.28, z, 0.53, 0.1, 0.53);
		block(garden, stone, px, 0.355, z, 0.42, 0.06, 0.42);
		const gate = new T.Group();
		gate.position.set(px - 0.225 * side, -0.64, z);
		gate.rotation.y = side * 1.1;
		garden.add(gate);
		for (const y of [0.1, 0.66])
			block(gate, iron, -side * 0.49, y, 0, 0.98, 0.036, 0.025);
		for (let j = 0; j <= 8; j++) {
			const h = 0.88 - 0.11 * Math.sin((j * Math.PI) / 8),
				offset = -side * (0.018 + j * 0.118);
			block(gate, iron, offset, h / 2, 0, 0.015, h, 0.018);
			const finial = new T.Mesh(new T.OctahedronGeometry(0.029), iron);
			finial.scale.y = 1.9;
			finial.position.set(offset, h + 0.032, 0);
			gate.add(finial);
		}
	}
}
