import { marblePaper } from './marbled-paper.js';
import { printedPaper } from './printed-paper.js';

// Ground, body colour, second ink, accent and pale vein.
const palettes = [
	['#d7c59e', '#374b4b', '#84938a', '#9c5741', '#e7d7b3'],
	['#decca9', '#70453f', '#a67760', '#525c50', '#ebd8b2'],
	['#dbccab', '#405342', '#84916c', '#b18a4d', '#ecdfbc'],
	['#d8c8aa', '#354f63', '#799292', '#ad8552', '#e8dbbc'],
	['#dbc5a6', '#614651', '#95766e', '#767e69', '#ecdcbb'],
] as const;

function seededRandom(id: string) {
	let state = 2166136261;
	for (let i = 0; i < id.length; i++)
		state = Math.imul(state ^ id.charCodeAt(i), 16777619);
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let bits = Math.imul(state ^ (state >>> 15), state | 1);
		bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
		return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
	};
}

export function endpaperDesign(id: string) {
	const random = seededRandom(id);
	const techniques = ['stone', 'combed', 'sprig', 'paste'] as const;
	return {
		technique: techniques[Math.floor(random() * techniques.length)]!,
		inks: palettes[Math.floor(random() * palettes.length)]!,
	};
}

const logicalWidth = 1536, logicalHeight = 864;

function* makeSheet(id: string, back: boolean, width: number, height: number) {
	const sheet = document.createElement('canvas');
	sheet.width = width;
	sheet.height = height;
	const paper = sheet.getContext('2d')!;
	paper.scale(width / logicalWidth, height / logicalHeight);
	const { technique, inks } = endpaperDesign(id);
	const random = seededRandom(id + (back ? '/back' : '/front'));
	paper.fillStyle = inks[0];
	paper.fillRect(0, 0, logicalWidth, logicalHeight);
	// Cut the matching ends from different parts of the same stock.
	if (back) {
		paper.translate(logicalWidth, logicalHeight);
		paper.rotate(Math.PI);
	}
	paper.translate(-random() * 90, -random() * 50);
	paper.scale(1.06, 1.06);
	const pattern = seededRandom(id + '/stock');
	if (technique === 'stone' || technique === 'combed')
		yield* marblePaper(paper, pattern, inks, technique === 'combed');
	else yield* printedPaper(paper, pattern, inks, technique === 'paste');
	paper.fillStyle = '#674f36';
	for (let i = 0; i < 9000; i++) {
		if (i % 128 === 0) yield;
		paper.globalAlpha = 0.035 + random() * 0.07;
		paper.fillRect(random() * 1536, random() * 864, 1 + random() * 4, 0.6);
	}
	return sheet;
}

export function createEndpaperPrinter() {
	let binding: string | undefined;
	const sheets = new Map<boolean, HTMLCanvasElement>();
	function job(id: string, back: boolean, width: number, height: number) {
		return {back, width, height, strokes: makeSheet(id, back, width, height)};
	}
	let pending: ReturnType<typeof job>[] = [];
	return {
		prepare(id: string | undefined) {
			if (binding === id) return;
			binding = id;
			sheets.clear();
			pending = id === undefined ? [] : [false, true].map(back => job(id, back, logicalWidth, logicalHeight));
		},
		advance() {
			const next = pending[0];
			if (!next) return;
			const deadline = performance.now() + 1.5;
			do {
				const step = next.strokes.next();
				if (step.done) {
					sheets.set(next.back, step.value);
					pending.shift();
					return next.back;
				}
			} while (performance.now() < deadline);
		},
		draw(c: CanvasRenderingContext2D, id: string, back: boolean) {
			const sheet = sheets.get(back);
			if (binding === id) {
				const scale = c.getTransform();
				const width = Math.ceil(logicalWidth * Math.hypot(scale.a, scale.b));
				const height = Math.ceil(logicalHeight * Math.hypot(scale.c, scale.d));
				const current = pending.find(task => task.back === back) ?? sheet;
				if (!current || width > current.width || height > current.height) {
					pending = pending.filter(task => task.back !== back);
					pending.unshift(job(id, back, Math.max(width, current?.width ?? 0), Math.max(height, current?.height ?? 0)));
				}
			}
			if (sheet && id === binding) c.drawImage(sheet, 0, 0, logicalWidth, logicalHeight);
			else {
				c.fillStyle = endpaperDesign(id).inks[0];
				c.fillRect(0, 0, logicalWidth, logicalHeight);
			}
			c.strokeStyle = '#685443';
			c.lineWidth = 10;
			c.strokeRect(back ? 773 : 5, 5, 758, 854);
			const fold = c.createLinearGradient(742, 0, 784, 0);
			fold.addColorStop(0, 'transparent');
			fold.addColorStop(0.58, '#483c2e55');
			fold.addColorStop(1, 'transparent');
			c.fillStyle = fold;
			c.fillRect(742, 0, 42, 864);
		},
	};
}
