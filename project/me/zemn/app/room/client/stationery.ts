import * as T from 'three';

// A tapered willow basket, with each horizontal ribbon crossing the uprights
// on alternating sides. Gather all the strips into one draw call.
export function wastepaperBasket() {
	const basket = new T.Group();
	basket.name = 'Willow wastepaper basket';
	const positions: number[] = [],
		indices: number[] = [],
		colours: number[] = [];
	const stakes = 32,
		rows = 26,
		height = 0.34;
	function vertex(angle: number, y: number, relief: number, colour: T.Color) {
		const radius = 0.12 + (0.05 * y) / height + relief;
		positions.push(
			radius * Math.cos(angle),
			y,
			0.85 * radius * Math.sin(angle)
		);
		colours.push(colour.r, colour.g, colour.b);
	}
	function ribbon(segments: number, addPair: (t: number) => void) {
		const first = positions.length / 3;
		for (let i = 0; i <= segments; i++) {
			addPair(i / segments);
			if (i === segments) break;
			const k = first + 2 * i;
			indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
		}
	}
	const willow = new T.Color(0xb18a5d);
	for (let row = 0; row < rows; row++) {
		const y = (height * (row + 0.5)) / rows;
		const colour = willow
			.clone()
			.multiplyScalar(0.84 + 0.16 * Math.cos(2.4 * row));
		ribbon(stakes * 4, t => {
			const a = t * Math.PI * 2;
			const relief = 0.0028 * Math.cos((a * stakes) / 2 + row * Math.PI);
			const sag = 0.0015 * Math.sin(a * 3 + row * 0.16);
			vertex(a, y - 0.006 + sag, relief, colour);
			vertex(a, y + 0.006 + sag, relief, colour);
		});
	}
	for (let i = 0; i < stakes; i++) {
		const a = (i * Math.PI * 2) / stakes;
		ribbon(rows, t => {
			vertex(a - 0.019, t * height, 0, willow);
			vertex(a + 0.019, t * height, 0, willow);
		});
	}
	const geometry = new T.BufferGeometry();
	geometry.setAttribute(
		'position',
		new T.Float32BufferAttribute(positions, 3)
	);
	geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	geometry.setIndex(indices);
	geometry.computeVertexNormals();
	basket.add(
		new T.Mesh(
			geometry,
			new T.MeshStandardMaterial({
				vertexColors: true,
				side: T.DoubleSide,
				roughness: 0.95,
			})
		)
	);
	const binding = new T.MeshStandardMaterial({
		color: 0x987143,
		roughness: 0.92,
	});
	for (const [y, radius] of [
		[0.008, 0.122],
		[height - 0.008, 0.169],
		[height, 0.17],
	] as const) {
		const rim = new T.Mesh(
			new T.TorusGeometry(radius, 0.005, 6, 64),
			binding
		);
		rim.position.y = y;
		rim.rotation.x = Math.PI / 2;
		rim.scale.y = 0.85;
		basket.add(rim);
	}
	const base = new T.Mesh(
		new T.CylinderGeometry(0.12, 0.117, 0.01, 40),
		binding
	);
	base.position.y = 0.006;
	base.scale.z = 0.85;
	basket.add(base);
	const paper = new T.MeshStandardMaterial({
		color: 0xeadfc4,
		side: T.DoubleSide,
		roughness: 1,
		flatShading: true,
	});
	// Angular, partly folded sheets with free edges, rather than solid balls.
	for (const [x, y, z, angle] of [
		[-0.052, 0.285, -0.035, 0.3],
		[0.028, 0.3, -0.052, 2.1],
		[-0.024, 0.31, 0.038, 1.2],
		[0.056, 0.29, 0.025, 4.2],
	] as const) {
		const sheet = new T.PlaneGeometry(0.18, 0.19, 5, 5);
		const points = sheet.getAttribute('position');
		for (let i = 0; i < points.count; i++) {
			const u = points.getX(i),
				v = points.getY(i);
			const wrinkle =
				0.012 * Math.sin(i * 1.82 + angle) + 0.008 * Math.cos(i * 2.57);
			points.setXYZ(
				i,
				u * 0.71 + wrinkle,
				0.52 * Math.abs(u - v) +
					wrinkle +
					0.028 * Math.sin(55 * u + angle),
				v * 0.68
			);
		}
		sheet.computeVertexNormals();
		const scrap = new T.Mesh(sheet, paper);
		scrap.position.set(x, y, z);
		scrap.rotation.y = angle;
		basket.add(scrap);
	}
	return basket;
}
