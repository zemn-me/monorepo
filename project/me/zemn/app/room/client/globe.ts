import type { SceneWorkshop } from './scene-workshop.js';
import type { Climate } from './weather.js';
import * as T from 'three';

const rad = Math.PI / 180;
const radius = 0.245;
const sphereHeight = 1.04;

export type Land = {
	features: { geometry: { coordinates: [number, number][][] } }[];
};

function cartography(land: Land, surface: SceneWorkshop['surface']) {
	return surface(
		2048,
		1024,
		(c: CanvasRenderingContext2D, w: number, h: number) => {
			const x = (longitude: number) => ((longitude + 180) * w) / 360;
			const y = (latitude: number) => ((90 - latitude) * h) / 180;
			c.fillStyle = '#adc1b3';
			c.fillRect(0, 0, w, h);
			c.lineJoin = 'round';
			c.lineWidth = 1.2;
			c.strokeStyle = '#746d53';
			c.fillStyle = '#e4d3a5';
			for (const feature of land.features) {
				c.beginPath();
				for (const ring of feature.geometry.coordinates) {
					ring.forEach(([lon, lat], i) => {
						if (i === 0) c.moveTo(x(lon), y(lat));
						else c.lineTo(x(lon), y(lat));
					});
					c.closePath();
				}
				c.fill('evenodd');
				c.stroke();
			}
			// Thin engraved graticule over the printed paper gores.
			c.lineWidth = 0.8;
			c.strokeStyle = 'rgba(78,77,55,0.47)';
			c.beginPath();
			for (let lon = -180; lon <= 180; lon += 15) {
				c.moveTo(x(lon), 0);
				c.lineTo(x(lon), h);
			}
			for (let lat = -75; lat <= 75; lat += 15) {
				c.moveTo(0, y(lat));
				c.lineTo(w, y(lat));
			}
			c.stroke();
			c.strokeStyle = '#9a7058';
			c.beginPath();
			c.moveTo(0, y(0));
			c.lineTo(w, y(0));
			c.stroke();
			c.setLineDash([5, 3]);
			for (const lat of [-66.56, -23.44, 23.44, 66.56]) {
				c.beginPath();
				c.moveTo(0, y(lat));
				c.lineTo(w, y(lat));
				c.stroke();
			}
			c.setLineDash([]);
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			// Correct the lettering's east–west compression at higher latitudes.
			function label(
				name: string,
				lon: number,
				lat: number,
				ocean = false
			) {
				c.save();
				c.translate(x(lon), y(lat));
				c.scale(1 / Math.cos(lat * rad), 1);
				c.fillStyle = ocean ? '#516c69' : '#61513d';
				c.font = ocean ? 'italic 19px Georgia' : '16px Georgia';
				c.fillText(name, 0, 0);
				c.restore();
			}
			label('NORTH AMERICA', -104, 47);
			label('SOUTH AMERICA', -60, -14);
			label('EUROPE', 28, 54);
			label('AFRICA', 19, 4);
			label('ASIA', 90, 48);
			label('AUSTRALIA', 134, -25);
			label('INDIAN OCEAN', 78, -21, true);
			label('PACIFIC OCEAN', -133, -5, true);
			label('ATLANTIC OCEAN', -33, 16, true);
		}
	).texture;
}

export function buildTerrestrialGlobe({
	scene,
	timber,
	brass,
	surface,
	land,
	climate,
}: Pick<SceneWorkshop, 'scene' | 'timber' | 'brass' | 'surface'> & {
	land: Land;
	climate: Climate;
}) {
	const stand = new T.Group();
	stand.name = 'Terrestrial globe';
	stand.position.set(-2.57, 0, -1.95);
	stand.rotation.y = 0.24;
	scene.add(stand);
	const turning = (
		profile: number[][],
		parent = stand,
		material = timber
	) => {
		const section = profile.map(([r, h]) => new T.Vector2(r, h));
		const mesh = new T.Mesh(new T.LatheGeometry(section, 56), material);
		parent.add(mesh);
		return mesh;
	};
	// Tripod with a turned stretcher and three splayed, shaped hardwood legs.
	turning([
		[0.025, 0.17],
		[0.048, 0.19],
		[0.048, 0.205],
		[0.034, 0.22],
		[0.024, 0.28],
		[0.032, 0.36],
		[0.048, 0.39],
		[0.052, 0.41],
		[0.044, 0.43],
		[0.027, 0.455],
		[0.023, 0.64],
		[0.036, 0.7],
		[0.057, 0.72],
		[0.057, 0.748],
		[0.03, 0.755],
	]);
	for (let leg = 0; leg < 3; leg++) {
		const bracket = new T.Group();
		bracket.rotation.y = (leg * Math.PI * 2) / 3 + 0.3;
		stand.add(bracket);
		const shape = new T.Shape();
		shape.moveTo(0.018, 0.39);
		shape.bezierCurveTo(0.08, 0.38, 0.13, 0.31, 0.14, 0.25);
		shape.bezierCurveTo(0.17, 0.14, 0.23, 0.065, 0.29, 0.05);
		shape.lineTo(0.293, 0.014);
		shape.quadraticCurveTo(0.285, 0.004, 0.258, 0.011);
		shape.bezierCurveTo(0.19, 0.046, 0.12, 0.135, 0.094, 0.216);
		shape.bezierCurveTo(0.073, 0.263, 0.048, 0.278, 0.018, 0.282);
		shape.closePath();
		const foot = new T.Mesh(
			new T.ExtrudeGeometry(shape, {
				depth: 0.031,
				bevelEnabled: true,
				bevelSegments: 2,
				bevelSize: 0.003,
				bevelThickness: 0.003,
			}),
			timber
		);
		foot.position.z = -0.0155;
		bracket.add(foot);
		const path = new T.CatmullRomCurve3(
			[
				[0.03, 0.715],
				[0.14, 0.755],
				[0.237, 0.866],
				[0.285, 1.026],
			].map(([x, y]) => new T.Vector3(x, y, 0))
		);
		bracket.add(
			new T.Mesh(new T.TubeGeometry(path, 22, 0.013, 10, false), timber)
		);
	}
	// A horizon ring with an inset printed degree scale sits under the meridian bearings.
	turning([
		[0.269, 1.019],
		[0.295, 1.019],
		[0.3, 1.024],
		[0.3, 1.04],
		[0.296, 1.044],
		[0.269, 1.044],
		[0.269, 1.019],
	]);
	const scale = surface(512, 512, (c, w, h) => {
		c.fillStyle = '#d1bb88';
		c.fillRect(0, 0, w, h);
		c.translate(w / 2, h / 2);
		c.strokeStyle = '#554736';
		c.fillStyle = '#473e31';
		c.textAlign = 'center';
		c.font = '10px Georgia';
		for (let deg = 0; deg < 360; deg += 2) {
			c.save();
			c.rotate(deg * rad);
			c.fillRect(-0.65, -253, 1.3, deg % 10 === 0 ? 8 : 4);
			if (deg % 30 === 0) c.fillText(String(deg), 0, -235);
			c.restore();
		}
	}).texture;
	const horizon = new T.Mesh(
		new T.RingGeometry(0.27, 0.296, 96),
		new T.MeshStandardMaterial({ map: scale, roughness: 0.78 })
	);
	horizon.rotation.x = -Math.PI / 2;
	horizon.position.y = 1.0445;
	stand.add(horizon);
	const atlas = new T.Group();
	atlas.position.y = sphereHeight;
	stand.add(atlas);
	const texture = cartography(land, surface);
	texture.wrapS = T.RepeatWrapping;
	const earth = new T.Mesh(
		new T.SphereGeometry(radius, 80, 48),
		new T.MeshStandardMaterial({ map: texture, roughness: 0.79 })
	);
	earth.name = 'Printed terrestrial sphere';
	atlas.add(earth);
	const pin = new T.Group();
	earth.add(pin);
	const stem = new T.Mesh(
		new T.CylinderGeometry(0.0011, 0.0011, 0.016, 8),
		brass
	);
	stem.position.y = 0.008;
	pin.add(stem);
	const enamel = new T.Mesh(
		new T.SphereGeometry(0.008, 16, 12),
		new T.MeshStandardMaterial({ color: 0xb1261a, roughness: 0.24 })
	);
	enamel.name = 'Red time-zone pin';
	enamel.position.y = 0.016;
	pin.add(enamel);
	const north = new T.Vector3(0, 1, 0);
	const meridian = new T.Mesh(
		new T.TorusGeometry(0.258, 0.0045, 12, 96),
		brass
	);
	meridian.position.y = sphereHeight;
	stand.add(meridian);
	turning(
		[
			[0.025, 0.752],
			[0.022, 0.773],
			[0.013, 0.783],
		],
		stand,
		brass
	);
	const bearings = [-1, 1].map(sign => {
		const bearing = new T.Mesh(
			new T.BoxGeometry(0.024, 0.014, 0.016),
			brass
		);
		const trunnion = new T.Mesh(
			new T.CylinderGeometry(0.003, 0.004, 0.014, 16),
			brass
		);
		stand.add(bearing, trunnion);
		return { sign, bearing, trunnion };
	});
	let lastLatitude: number, lastLongitude: number;
	function setLocation(latitude: number, longitude: number) {
		if (latitude === lastLatitude && longitude === lastLongitude) return;
		lastLatitude = latitude;
		lastLongitude = longitude;
		earth.rotation.y = 0;
		const lat = latitude * rad,
			lon = longitude * rad;
		// SphereGeometry maps lon 0 to +X and east to -Z for a west-to-east texture.
		const location = new T.Vector3(
			Math.cos(lat) * Math.cos(lon),
			Math.sin(lat),
			-Math.cos(lat) * Math.sin(lon)
		);
		pin.position.copy(location).multiplyScalar(radius - 0.0005);
		pin.quaternion.setFromUnitVectors(north, location);
		const elevation = 30 * rad;
		const outward = new T.Vector3(
			0,
			Math.sin(elevation),
			Math.cos(elevation)
		);
		const turn = new T.Quaternion().setFromAxisAngle(
			north,
			-lon - Math.PI / 2
		);
		const tilt = new T.Quaternion().setFromAxisAngle(
			new T.Vector3(1, 0, 0),
			lat - elevation
		);
		// The meridian can slide through its slots in the horizon ring to set latitude.
		atlas.quaternion
			.setFromAxisAngle(outward, -0.81)
			.multiply(tilt)
			.multiply(turn);
		const axle = north.clone().applyQuaternion(atlas.quaternion);
		const normal = new T.Vector3(axle.z, 0, -axle.x).normalize();
		meridian.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
		const horizontal = new T.Vector3(-normal.z, 0, normal.x);
		for (const { sign, bearing, trunnion } of bearings) {
			bearing.quaternion.setFromUnitVectors(
				new T.Vector3(1, 0, 0),
				horizontal
			);
			bearing.position.copy(horizontal).multiplyScalar(sign * 0.266);
			bearing.position.y = sphereHeight;
			trunnion.quaternion.setFromUnitVectors(north, axle);
			trunnion.position
				.copy(axle)
				.multiplyScalar(sign * (radius + 0.0065));
			trunnion.position.y += sphereHeight;
		}
	}
	setLocation(climate.latitude, climate.longitude);
	stand.traverse(o => {
		if (o instanceof T.Mesh) {
			o.castShadow = true;
			o.receiveShadow = true;
		}
	});
	return {
		stand,
		earth,
		pin,
		setLocation,
		spin: (angle: number) => earth.rotateY(angle),
	};
}
