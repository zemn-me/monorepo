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

function* makeSheet(id: string, back: boolean) {
	const sheet = document.createElement('canvas');
	sheet.width = 1536;
	sheet.height = 864;
	const paper = sheet.getContext('2d')!;
	const { technique, inks } = endpaperDesign(id);
	const random = seededRandom(id + (back ? '/back' : '/front'));
	paper.fillStyle = inks[0];
	paper.fillRect(0, 0, sheet.width, sheet.height);
	// Cut the matching ends from different parts of the same stock.
	if (back) {
		paper.translate(sheet.width, sheet.height);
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
	let work: ReturnType<typeof makeSheet> | undefined;
	let back = false;
	return {
		prepare(id: string) {
			if (binding === id) return;
			binding = id;
			sheets.clear();
			back = false;
			work = makeSheet(id, false);
		},
		advance() {
			if (!work || binding === undefined) return;
			const deadline = performance.now() + 1.5;
			do {
				const step = work.next();
				if (step.done) {
					sheets.set(back, step.value);
					const completed = back;
					work = back ? undefined : makeSheet(binding, true);
					back = true;
					return completed;
				}
			} while (performance.now() < deadline);
		},
		draw(c: CanvasRenderingContext2D, id: string, back: boolean) {
			const sheet = sheets.get(back);
			if (sheet && id === binding) c.drawImage(sheet, 0, 0);
			else {
				c.fillStyle = endpaperDesign(id).inks[0];
				c.fillRect(0, 0, 1536, 864);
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
