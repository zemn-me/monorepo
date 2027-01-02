import * as T from 'three';
import { soundsLike } from './contact-material.js';
import { doorway } from './doorway.js';
import { hangFromRail } from './picture-rail.js';
import { batchRigidParts } from './rigid-parts.js';
import { shell } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';

const diameter = 0.30;

// Work in millimetres on the face of the dish. Each sixth of the knot
// joins the preceding bow at the edge of the central hexagon.
function transfer(c: CanvasRenderingContext2D, width: number, height: number) {
	c.fillStyle = '#fffdf7';
	c.fillRect(0, 0, width, height);
	c.translate(width / 2, height / 2);
	c.scale(width / 300, height / 300);
	c.fillStyle = c.strokeStyle = '#071948';
	c.lineWidth = 4.6;
	c.lineJoin = 'round';
	c.lineCap = 'round';
	c.save();
	for (let i = 0; i < 6; i++) {
		c.beginPath();
		c.moveTo(-11.2, 6.466);
		c.lineTo(-11.2, -19.4);
		c.lineTo(4.76, -28.615);
		c.bezierCurveTo(16.9, -35.63, 31.9, -24.12, 27.16, -10.18);
		c.stroke();
		c.rotate(Math.PI / 3);
	}
	c.restore();

	c.font = 'bold 7.3px Arial, sans-serif';
	c.textAlign = 'center';
	c.textBaseline = 'middle';
	function legend(text: string, radius: number, side: 1 | -1) {
		const advances = Array.from(text, letter => c.measureText(letter).width * 0.88 + 0.26);
		let start = -advances.reduce((sum, advance) => sum + advance, 0) / 2;
		for (const [i, advance] of advances.entries()) {
			c.save();
			c.rotate(side * (start + advance / 2) / radius);
			c.translate(0, -side * radius);
			c.scale(0.88, 1);
			c.fillText(text[i]!, 0, 0);
			c.restore();
			start += advance;
		}
	}
	legend('RESEARCH & DEPLOYMENT CO.', 122, 1);
	legend('10 YEARS OF RESEARCH', 122, -1);
}

// Section from the centre of the underside, around the foot ring and
// rolled edge, then back across the shallow well. Heights inferred from
// the side photograph, with the bearing face of the foot at zero.
function porcelain() {
	const profile = [
		[0, 4], [84, 4], [87, 3.4], [88, 0.8], [89, 0], [92, 0],
		[93, 0.9], [94, 3.9], [96, 4.6], [108, 5], [115, 6.2],
		[124, 8.7], [134, 12.7], [143, 16.4], [148, 18.3], [149.6, 19.9],
		[150, 21.6], [149.5, 23.2], [148.3, 24.3], [146.2, 24.8],
		[143, 24.5], [138, 23.2], [133, 21.3], [130, 19.7],
		[127, 17.1], [123, 15], [118, 13.4], [110, 11.7], [100, 10.7],
		[85, 10], [0, 10],
	] as const;
	const section = profile.map(([r, h]) => new T.Vector2(r / 1000, h / 1000));
	const segments = 128;
	const shape = new T.LatheGeometry(section, segments);
	shape.rotateX(Math.PI / 2);
	const uv = shape.getAttribute('uv'), p = shape.getAttribute('position');
	const edge = profile.findIndex(([r]) => r === 150);
	for (let i = 0; i < p.count; i++) {
		const ring = i % section.length;
		// The reverse samples only unprinted porcelain near the rim.
		if (ring < edge) {
			const angle = Math.PI * 2 * Math.floor(i / section.length) / segments;
			uv.setXY(i, 0.5 + 0.49 * Math.sin(angle), 0.5 - 0.49 * Math.cos(angle));
		} else {
			uv.setXY(i, 0.5 + p.getX(i) / diameter, 0.5 + p.getY(i) / diameter);
		}
	}
	return shape;
}

export function hangAnniversaryPlate(workshop: SceneWorkshop) {
	const mount = new T.Group();
	mount.position.set(doorway.x + doorway.casingWidth / 2 + 0.235, 1.62, shell.north - 0.011);
	mount.rotation.y = Math.PI;
	workshop.scene.add(mount);
	// Soft contact at the foot, fading outwards beneath the lifted rim.
	const shade = workshop.surface(128, 128, (ctx, size) => {
		const r = size / 2;
		const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
		gradient.addColorStop(0, 'rgba(0,0,0,0.6)');
		gradient.addColorStop(0.65, 'rgba(0,0,0,0.39)');
		gradient.addColorStop(0.8, 'rgba(0,0,0,0.18)');
		gradient.addColorStop(1, 'rgba(0,0,0,0)');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, size, size);
	});
	const contact = new T.Mesh(new T.PlaneGeometry(0.38, 0.38),
		new T.MeshBasicMaterial({map: shade.texture, transparent: true, depthWrite: false}));
	contact.position.set(0, -0.009, -0.010);
	contact.raycast = () => {};
	mount.add(contact);
	const hanger = new T.Group();
	hanger.rotation.x = 0.078;
	mount.add(hanger);
	const glaze = soundsLike(workshop.mat(0xffffff, {
		map: workshop.surface(1024, 1024, transfer).texture,
		roughness: 0.21,
	}), 'glass');
	glaze.userData.finish='ceramic';
	const dish = new T.Mesh(porcelain(), glaze);
	dish.name = 'OpenAI anniversary plate';
	dish.castShadow = dish.receiveShadow = true;
	hanger.add(dish);

	// Four sprung wire fingers wrap over the lip. The top pair meet
	// at the suspension eye, with two tie bars down to the lower pair.
	const eye = new T.Vector3(0, 0.104, -0.004);
	const wire = (points: T.Vector3[]) => {
		const geometry = new T.TubeGeometry(new T.CatmullRomCurve3(points), 40, 0.00094, 8);
		const clip = new T.Mesh(geometry, workshop.brass);
		clip.castShadow = true;
		hanger.add(clip);
	};
	for (const side of [-1, 1]) {
		const point = (r: number, depth: number, end: number) =>
			new T.Vector3(side * r * 0.34, end * r * Math.sqrt(1 - 0.34 ** 2), depth);
		for (const end of [-1, 1]) {
			const finger = [[105,-2],[127,7],[145,15],[151,18],[152,22],[150,26],[146,27],[140,25]] as const;
			wire(finger.map(([r,h]) => point(r / 1000, h / 1000, end)));
		}
		wire([point(0.105, -0.002, -1), new T.Vector3(side * 0.035, 0, -0.003),
			point(0.105, -0.002, 1), eye]);
	}
	batchRigidParts(hanger);
	hangFromRail(workshop, mount, 'north', [eye.applyEuler(hanger.rotation)]);
	return dish;
}
