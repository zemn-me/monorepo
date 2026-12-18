import * as T from 'three';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

// The stocking hangs in front of the oak jamb, clear of the grate and its hot opening.
export function knitMantelStocking(w: SceneWorkshop, initials: string, x: number, y: number, z: number) {
	const mount = new T.Group();
	mount.name = 'Christmas stocking';
	mount.position.set(x, y, z);
	mount.rotation.y = Math.PI;
	const stocking = new T.Shape();
	stocking.moveTo(-0.052, -0.034);
	stocking.lineTo(0.047, -0.034);
	stocking.quadraticCurveTo(0.040, -0.16, 0.057, -0.225);
	stocking.bezierCurveTo(0.079, -0.256, 0.123, -0.252, 0.132, -0.275);
	stocking.bezierCurveTo(0.150, -0.319, 0.109, -0.334, 0.071, -0.322);
	stocking.lineTo(-0.035, -0.286);
	stocking.quadraticCurveTo(-0.071, -0.277, -0.056, -0.226);
	stocking.quadraticCurveTo(-0.047, -0.146, -0.052, -0.034);
	const leg = new T.ExtrudeGeometry(stocking, { depth: 0.016, bevelThickness: 0.009,
		bevelSize: 0.006, bevelSegments: 3, curveSegments: 10 });
	const cuff = w.surface(420, 210, (c, width, height) => {
		c.fillStyle = '#dfcb9b';
		c.fillRect(0, 0, width, height);
		for (let rib = 2; rib < width; rib += 7) {
			c.fillStyle = '#bca982';
			c.fillRect(rib, 0, 1.5, height);
		}
		c.fillStyle = '#695039';
		for (const border of [18, height - 21]) c.fillRect(0, border, width, 3);
		c.font = 'bold italic 97px Georgia';
		c.textAlign = 'center';
		c.fillText(initials, width / 2, 137, width * 0.87);
	});
	const cuffFace = soundsLike(w.mat(0xffffff, { map: cuff.texture, roughness: 1 }), 'fabric');
	const cuffEdge = soundsLike(w.mat(0xd1bc93, { roughness: 1 }), 'fabric');
	const yarn = soundsLike(w.mat(0x882a32, { roughness: 1 }), 'fabric');
	const pin = new T.Mesh(w.sphere, w.brass);
	pin.position.set(-0.56, 0, 0);
	pin.scale.set(0.008, 0.008, 0.016);
	mount.add(pin);
	const sock = new T.Group();
	sock.position.copy(pin.position);
	sock.rotation.z = -0.055;
	mount.add(sock);
	const loop = new T.Mesh(new T.TorusGeometry(0.014, 0.0025, 6, 18), yarn);
	loop.position.set(-0.002, -0.019, 0.006);
	loop.scale.y = 1.7;
	sock.add(loop);
	const body = new T.Mesh(leg, yarn);
	body.position.x = 0.03;
	sock.add(body);
	const welt = new T.Mesh(new T.BoxGeometry(0.116, 0.058, 0.034),
		[cuffEdge, cuffEdge, cuffEdge, cuffEdge, cuffFace, cuffEdge]);
	welt.position.set(0.029, -0.066, 0.009);
	sock.add(welt);
	w.scene.add(mount);
	return mount;
}
