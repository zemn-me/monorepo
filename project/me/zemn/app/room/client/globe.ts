import { batchRigidParts } from './rigid-parts.js';
import type { SceneWorkshop } from './scene-workshop.js';
import type { Climate } from './weather.js';
import * as T from 'three';

const rad = Math.PI / 180;
const radius = 0.245;
const sphereHeight = 0.32;

export type Land = {
	features: { geometry: { coordinates: [number, number][][] } }[];
};

function cartography(
	land: Land,
	surface: SceneWorkshop['surface'],
	text: SceneWorkshop['text']
) {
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
				c.fillStyle = ocean ? '#264c50' : '#423020';
				c.font = ocean ? 'italic bold 41px Georgia' : 'bold 44px Georgia';
				c.lineWidth = 2.2;
				c.strokeStyle = ocean ? '#b5cbc1' : '#eadab2';
				c.strokeText(name, 0, 0);
				c.fillText(name, 0, 0);
				c.restore();
			}
			label(text('NORTH AMERICA'), -104, 47);
			label(text('SOUTH AMERICA'), -60, -14);
			label(text('EUROPE'), 28, 54);
			label(text('AFRICA'), 19, 4);
			label(text('ASIA'), 90, 48);
			label(text('AUSTRALIA'), 134, -25);
			label(text('INDIAN OCEAN'), 78, -21, true);
			label(text('PACIFIC OCEAN'), -133, -5, true);
			label(text('ATLANTIC OCEAN'), -33, 16, true);
		}
	).texture;
}

export function buildTerrestrialGlobe({
	scene,
	timber,
	brass,
	surface,
	text,
	land,
	climate,
}: Pick<SceneWorkshop, 'scene' | 'timber' | 'brass' | 'surface' | 'text'> & {
	land: Land;
	climate: Pick<Climate, 'latitude' | 'longitude'>;
}) {
	const stand = new T.Group();
	stand.name = 'Terrestrial globe';
	stand.position.set(-0.82, 0.8685, -0.83);
	stand.scale.setScalar(0.66);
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
	// A weighted foot and short turned neck carry the meridian at its lower pivot.
	turning([
		[0, 0],
		[0.155, 0],
		[0.16, 0.008],
		[0.156, 0.022],
		[0.13, 0.032],
		[0.08, 0.036],
		[0.055, 0.044],
		[0.035, 0.048],
		[0.032, 0.054],
	]);
	for (let i = 0; i < 3; i++) {
		const path = new T.CatmullRomCurve3([
			new T.Vector3(0.06, 0.035, 0),
			new T.Vector3(0.14, 0.08, 0),
			new T.Vector3(0.244, 0.19, 0),
			new T.Vector3(0.284, sphereHeight - 0.014, 0),
		]);
		const arm = new T.Mesh(
			new T.TubeGeometry(path, 22, 0.011, 10, false),
			brass
		);
		arm.rotation.y = (i * 2 * Math.PI) / 3;
		stand.add(arm);
	}
	// A horizon ring with an inset printed degree scale sits under the meridian bearings.
	turning([
		[0.269, sphereHeight - 0.021],
		[0.295, sphereHeight - 0.021],
		[0.3, sphereHeight - 0.016],
		[0.3, sphereHeight],
		[0.296, sphereHeight + 0.004],
		[0.269, sphereHeight + 0.004],
		[0.269, sphereHeight - 0.021],
	]);
	const scale = surface(512, 512, (c, w, h) => {
		c.fillStyle = '#d1bb88';
		c.fillRect(0, 0, w, h);
		c.translate(w / 2, h / 2);
		c.strokeStyle = '#554736';
		c.fillStyle = '#473e31';
		c.textAlign = 'center';
		c.font = 'bold 12px Georgia';
		for (let deg = 0; deg < 360; deg += 2) {
			c.save();
			c.rotate(deg * rad);
			c.fillRect(-0.65, -253, 1.3, deg % 10 === 0 ? 8 : 4);
			if (deg % 30 === 0) c.fillText(String(deg), 0, -236);
			c.restore();
		}
	}).texture;
	const horizon = new T.Mesh(
		new T.RingGeometry(0.27, 0.296, 96),
		new T.MeshStandardMaterial({ map: scale, roughness: 0.78 })
	);
	horizon.rotation.x = -Math.PI / 2;
	horizon.position.y = sphereHeight + 0.0045;
	stand.add(horizon);
	// The frame and horizon are fixed; the meridian and its bearings follow latitude.
	batchRigidParts(stand);
	const atlas = new T.Group();
	atlas.position.y = sphereHeight;
	stand.add(atlas);
	const texture = cartography(land, surface, text);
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
			[0.025, 0.053],
			[0.022, 0.061],
			[0.013, 0.064],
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
	let manualAngle = 0,
		returnAngle = 0;
	function orient(progress: number) {
		earth.rotation.y = manualAngle + returnAngle * (1 - progress);
		if (progress === 1) returnAngle = 0;
	}
	let lastLatitude: number, lastLongitude: number;
	function setLocation(latitude: number, longitude: number) {
		if (latitude === lastLatitude && longitude === lastLongitude) return;
		lastLatitude = latitude;
		lastLongitude = longitude;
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
		recenter() {
			returnAngle =
				T.MathUtils.euclideanModulo(
					earth.rotation.y + Math.PI,
					2 * Math.PI
				) - Math.PI;
			manualAngle = 0;
		},
		orient,
		spin(angle: number) {
			manualAngle += angle;
			earth.rotation.y += angle;
		},
	};
}
