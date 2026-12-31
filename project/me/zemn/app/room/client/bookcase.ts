import { astronomicalAnnual } from './astronomical-annual.js';
import { fitWritingCase } from './writing-case.js';
import type { HingeSound } from './house-door.js';
import type { DrawerMotion } from './drawer-runners.js';
import { closedCase, letterFrontBoard } from './book-binding.js';
import { journalVolumes, sameJournalContents, type JournalVolume } from './journal-volume.js';
import { allocateCupboards } from './cupboard-layout.js';
import { fitRegisterCabinet, type RegisterAccess } from './register-cabinet.js';
import { furnitureCatalogue } from './furniture-catalogue.js';
import { annualVolumes, titleLeaf } from './book-matter.js';
import { buildCampaignStacks, campaignBay, reachableBays } from './bookcase-joinery.js';
import { contactMaterial, soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { CatalogueEntry, RoomProfile } from './entry.js';
import { wrap, edition, paginate, minSpine, spineMargin } from './book-layout.js';

export function buildBookcase(
	workshop: SceneWorkshop,
	archive: CatalogueEntry[],
	profile: RoomProfile,
	targets: T.Object3D[],
	renderer: T.WebGLRenderer,
	measure: CanvasRenderingContext2D,
	access: RegisterAccess,
	cabinetWood = workshop.timber.map,
	keyboardHost?: HTMLElement,
	readingBook: () => boolean = () => false
) {
	const {
		cloth,
		bindingColours: bindings,
		mat,
		timber,
		trim,
		paper,
		brass,
		cube,
		surface,
	} = workshop;
	const { author } = profile;
	const finishBookcase = workshop.furniture.begin('bookcase');
	const books = [
		...annualVolumes(archive, measure, author, workshop.text, workshop.languages),
		...archive.flatMap(({ id, year, title, manuscript }) => {
			if (!manuscript) return [];
			const printed = paginate(measure, title, manuscript.paragraphs);
			if (!printed.length) return [];
			return [
				{
					...edition(
						id,
						manuscript.letter
							? printed
							: [titleLeaf(title, author), ...printed],
						'pamphlet'
					),
					year,
					title,
					letter: manuscript.letter,
				},
			];
		}),
	];
	const catalogue=furnitureCatalogue(workshop.furniture.subjects, measure, renderer, workshop.languages);
	books.unshift(catalogue.volume);
	// Oversize hardbacks lie spine-out in piles. Reserve the actual width of each
	// pile and fill it vertically before taking another length of shelf.
	const rows: { bookIndex: number; offset: number; lift: number; flat: boolean }[][] = [[]];
	// Keep folios together so a single low pile can hold several years.
	books.sort((a, b) => Number(b.height > campaignBay.height) - Number(a.height > campaignBay.height));
	let used = 0, pileHeight = 0, pileWidth = 0, offset = 0;
	for (const [bookIndex, ed] of books.entries()) {
		const flat = ed.height > campaignBay.height;
		const width = flat ? ed.height : ed.depth < minSpine ? ed.width : ed.depth;
		const stack = flat && pileHeight > 0 && width <= pileWidth && pileHeight + ed.depth <= campaignBay.height;
		if (!stack) {
			const footprint = width + (ed.depth < minSpine ? 0.014 : 0.007);
			if (used + footprint > campaignBay.width - 0.012) {
				rows.push([]);
				used = 0;
			}
			pileHeight = 0;
			pileWidth = width;
			offset = used;
			used += footprint;
		}
		const row = rows[rows.length - 1]!;
		row.push({ bookIndex, offset, lift: pileHeight, flat });
		pileHeight = flat ? pileHeight + ed.depth : 0;
	}
	let inventory = access.journal;
	function cabinetRows() {
		return allocateCupboards(inventory ? journalVolumes(inventory) : [], campaignBay.width);
	}
	let cupboards = cabinetRows();
	const { bays, bookcaseBounds, writingCase, advanceDrawers } = buildCampaignStacks(workshop,
		Math.min(reachableBays, rows.length + 2), targets, cabinetWood);
	const advanceCase = fitWritingCase(workshop, targets, profile, writingCase.x, writingCase.y, writingCase.z);
	bays.sort((a, b) => Math.abs(a.bottom - 1.15) - Math.abs(b.bottom - 1.15));
	function fitCabinet(bay: typeof bays[number]) {
		return fitRegisterCabinet(workshop, targets, access, bay.x, bay.bottom,
			bay.front - 0.016, campaignBay.width, campaignBay.height, []);
	}
	// Stack the two locked bays so the doors and projecting keys have
	// independent sweeps even when both cupboards are open.
	const registerBay = bays.shift()!;
	const registers = fitCabinet(registerBay);
	const reserved = bays.splice(bays.findIndex(bay => bay.x === registerBay.x), 1)[0]!;
	const cabinet = fitCabinet(reserved);
	// Photograph the fixed joinery before stocking or labelling the trays.
	finishBookcase();
	registers.restock(allocateCupboards(['Appointments', 'Key register', 'Diary wiki'], campaignBay.width)[0]!);

	// Pairs of brass index tabs on the shelf lips exchange the removable trays.
	const shelfControls = keyboardHost?.ownerDocument.createElement('div');
	if (shelfControls) {
		shelfControls.dataset.roomFittings = '';
		keyboardHost!.append(shelfControls);
	}
	function indexTabs(bay: typeof reserved, journal: boolean, select: (direction: number) => void) {
		const tabs = new T.Group();
		const buttons = shelfControls?.ownerDocument.createElement('span');
		if (buttons) shelfControls!.append(buttons);
		tabs.position.set(bay.x, bay.bottom - 0.01, bay.front + 0.006);
		workshop.scene.add(tabs);
		for (const direction of [-1, 1]) {
			const tab = new T.Mesh(cube, brass);
			tab.name = direction < 0 ? 'Previous shelf tray' : 'Next shelf tray';
			tab.position.x = direction * 0.023;
			tab.scale.set(0.043, 0.023, 0.009);
			tabs.add(tab);
			const mark = surface(100, 54, (ctx, w, h) => {
				ctx.fillStyle = '#ad9055';
				ctx.fillRect(0, 0, w, h);
				ctx.fillStyle = '#372817';
				ctx.textAlign = 'center';
				ctx.font = '40px serif';
				ctx.fillText(direction < 0 ? '◀' : '▶', w / 2, 42);
			});
			const face = new T.Mesh(new T.PlaneGeometry(), mat(0xffffff, {map: mark.texture}));
			face.position.z = 0.51;
			tab.add(face);
			const exchange = () => { if (!readingBook()) select(direction); };
			tab.userData.useFitting = exchange;
			targets.push(tab);
			if (buttons) {
				const button = buttons.ownerDocument.createElement('button');
				button.type = 'button';
				const label = journal ? (direction < 0 ? 'Previous journal tray' : 'Next journal tray')
					: (direction < 0 ? 'Previous shelf tray' : 'Next shelf tray');
				button.textContent = workshop.text(label);
				button.onclick = exchange;
				buttons.append(button);
			}
		}
		return (visible: boolean) => {
			tabs.visible = visible;
			if (buttons && buttons.hidden === visible) buttons.hidden = !visible;
		};
	}
	let cupboard = 0;
	let retained: JournalVolume | undefined;
	const canIndex = () => !!inventory && inventory.owner === access.visitor() && access.canReadJournal(inventory.owner);
	const showPrivateTabs = indexTabs(reserved, true, direction => {
		if (cupboards.length < 2 || !canIndex()) return;
		retained = undefined;
		cupboard = (cupboard + direction + cupboards.length) % cupboards.length;
		cabinet.restock(cupboards[cupboard]!);
	});
	showPrivateTabs(cupboards.length > 1 && canIndex());
	cabinet.restock(cupboards[0] ?? []);

	function stockRow(...args:Parameters<typeof stockVolumes>) {
		const row=stockVolumes(...args);
		while(!row.next().done) { /* The study must be complete on entry. */ }
	}
	function* stockVolumes(rowIndex: number, bay: typeof reserved, tray?: T.Group, row=rows[rowIndex]!) {
		function supportBlock(m: T.MeshStandardMaterial, x: number, y: number, z: number,
			width: number, height: number, depth: number, rx = 0, ry = 0, rz = 0) {
			if (!tray) {
				workshop.solid(cube, m, x, y, z, width, height, depth, rx, ry, rz);
				return;
			}
			const block = new T.Mesh(cube, m);
			block.position.set(x, y, z);
			block.scale.set(width, height, depth);
			block.rotation.set(rx, ry, rz);
			tray.add(block);
		}
		const base = bay.bottom;
		const left = bay.x - campaignBay.width / 2 + 0.006;
		for (const [index, { bookIndex, offset, lift, flat }] of row.entries()) {
			const ed = books[bookIndex]!;
			const faceOut = !flat && ed.depth < minSpine;
			const width = faceOut ? ed.width : ed.depth;
			const depth = faceOut ? ed.depth : ed.width;
			const x = left + offset + (flat ? ed.height : width) / 2;
			if (!faceOut && !flat) {
				const previous = row[index - 1],
					next = row[index + 1];
				if (!previous || books[previous.bookIndex]!.depth < minSpine)
					supportBlock(
						brass,
						x - width / 2 - 0.001,
						base + 0.08,
						bay.front - 0.09,
						0.002,
						0.16,
						0.14
					);
				if (!next || books[next.bookIndex]!.depth < minSpine)
					supportBlock(
						brass,
						x + width / 2 + 0.001,
						base + 0.08,
						bay.front - 0.09,
						0.002,
						0.16,
						0.14
					);
			}

			// Thin issues sit on individual inclined display easels. The toe
			// of each easel fits its issue, while its rear foot stays within the bay.
			const sample = Math.sin(bookIndex * 2.39 + rowIndex * 0.58);
			const tilt = faceOut ? -(0.16 + 0.29 * (0.5 + 0.5 * sample)) : 0;
			const yaw = faceOut ? 0.135 * Math.cos(bookIndex * 1.72) : 0;
			const frontZ = bay.front - (faceOut ? 0.026 + 0.060 * (0.5 - 0.5 * sample) : 0.014);
			const z = frontZ - (depth * Math.cos(tilt) - ed.height * Math.sin(tilt)) / 2;
			const y = flat ? base + lift + width / 2 :
				base + (ed.height * Math.cos(tilt) - depth * Math.sin(tilt)) / 2;
			const orientation = new T.Euler(tilt, yaw, flat ? Math.PI/2 : 0, 'YXZ');
			if (faceOut) {
				const center = new T.Vector3(x,y,z);
				const angles = new T.Euler().setFromQuaternion(new T.Quaternion().setFromEuler(orientation));
				const support = (m: T.MeshStandardMaterial, dx:number, dy:number, dz:number,
					w:number,h:number,d:number) => {
					const at = new T.Vector3(dx,dy,dz).applyEuler(orientation).add(center);
					supportBlock(m,at.x,at.y,at.z,w,h,d,angles.x,angles.y,angles.z);
				};
				for (const side of [-1,1]) {
					const dx = side * width * 0.32;
					support(timber,dx,0,-depth/2-0.005,0.014,ed.height*0.94,0.010);
					support(trim,dx,-ed.height/2+0.005,depth/2+0.003,0.031,0.010,0.005);
					const rear = new T.Vector3(dx,ed.height*0.20,-depth/2-0.012)
						.applyEuler(orientation).add(center);
					const h = rear.y - base;
					supportBlock(timber,rear.x,base+h/2,rear.z,0.012,h,0.012,0,yaw);
				}
				support(timber,0,-ed.height*0.32,-depth/2-0.011,width*0.71,0.019,0.008);
			}
			// Printed wrappers spring away from the fold at the head and fore
			// edge. Both covers and the leaves follow the same shallow curvature.
			const curl = (g:T.BufferGeometry) => {
				const pos = g.getAttribute('position');
				for (let i=0; i<pos.count; i++) {
					const u=pos.getX(i)+0.5, v=pos.getY(i)+0.5;
					const bow = u*u*(0.0018 + 0.0032*v*v) + 0.0015*Math.sin(Math.PI*u)*v;
					pos.setZ(i,pos.getZ(i)+bow/depth);
				}
				g.computeVertexNormals();
				return g;
			};
			const boardRatio = ed.board / depth;
			const frontGeometry = faceOut ? curl(new T.BoxGeometry(1,1,1,10,6,1)
				.scale(1,1,boardRatio).translate(0,0,(1-boardRatio)/2)) : closedCase(ed, true);
			const cover = cloth[bookIndex % cloth.length]!;
			const binding = new T.Mesh(frontGeometry, faceOut ? cover : [cover, paper]);
			binding.position.set(x, y, z);
			(tray ?? workshop.scene).add(binding);
			binding.rotation.copy(orientation);
			binding.scale.set(width, ed.height, depth);

			// Paint at a constant physical scale so a narrow spine never squeezes its type.
			const pixelsPerMetre = faceOut ? 1800 : 4096;
			const texture = surface(
				Math.ceil(width * pixelsPerMetre),
				Math.ceil(ed.height * pixelsPerMetre),
				(c, w, h) => {
					c.fillStyle = bindings[bookIndex % bindings.length]!;
					c.fillRect(0, 0, w, h);
					if (faceOut) {
						// The score and rubbed hinge catch light across the fold.
						const hinge = c.createLinearGradient(0,0,w*0.082,0);
						hinge.addColorStop(0,'rgba(53,37,24,.25)');
						hinge.addColorStop(0.30,'rgba(250,237,208,.14)');
						hinge.addColorStop(0.46,'rgba(60,43,27,.19)');
						hinge.addColorStop(1,'rgba(60,43,27,0)');
						c.fillStyle = hinge;
						c.fillRect(0,0,w*0.082,h);
						c.strokeStyle = 'rgba(222,195,129,.55)';
						c.lineWidth = 1.5;
						c.strokeRect(w*0.105,h*0.071,w*0.82,h*0.85);
					}
					c.fillStyle = '#e4cea0';
					c.translate(w / 2, h / 2);
					c.textAlign = 'center';
					c.textBaseline = 'middle';
					if (faceOut) {
						c.font = 'italic 34px Georgia';
						const lines = wrap(c, ed.title, w * 0.84);
						lines.forEach((line, j) =>
							c.fillText(
								line,
								0,
								(j - (lines.length - 1) / 2) * 40
							)
						);
						c.font = '19px Georgia';
						c.fillText(ed.year, 0, h * 0.32);
					} else {
						c.rotate(Math.PI / 2);
						c.font =
							'bold ' +
							Math.min(0.012, width - 2 * spineMargin) *
								pixelsPerMetre +
							'px Georgia';
						c.fillText(
							ed.title ||
								workshop.text('Annual record') +
									'  ·  ' +
									ed.year,
							0,
							0,
							h * 0.8
						);
					}
				}
			).texture;
			const label = new T.Mesh(
				faceOut ? curl(new T.PlaneGeometry(1,1,10,6)) : new T.PlaneGeometry(1, 1),
				soundsLike(
					mat(0xffffff, { map: texture }),
					contactMaterial(cover)
				)
			);
			label.position.z = 0.5 + 0.0001 / depth;
			binding.add(label);
			if (faceOut) {
				const rear = new T.Mesh(curl(new T.BoxGeometry(1,1,1,10,6,1)
					.scale(1,1,boardRatio).translate(0,0,(boardRatio-1)/2)),cover);
				const block = new T.Mesh(curl(new T.BoxGeometry(1,1,1,10,6,1)
					.scale(ed.trimWidth/ed.width,ed.trimHeight/ed.height,1-2*boardRatio)),paper);
				binding.add(rear,block);
			}
			Object.assign(binding.userData, {
				shelved: true,
				shelfFront: bay.front,
				year: ed.title ? undefined : ed.year,
				title: ed.title,
				letter: ed.letter,
				body: binding,
				spineOut: !faceOut,
				edition: ed,
			});
			if (!faceOut) binding.userData.coverMaterial = letterFrontBoard(workshop, binding,
				ed.title || workshop.text('Annual record') + ' · ' + ed.year, tray ? 0.25 : 1);
			targets.push(binding);
			yield;
		}
	}
	if (rows.length <= bays.length) {
		rows.forEach((_, i) => stockRow(i, bays[i]!));
	} else {
		// Build only the selected bank. Keep shared shelf timber and cloth when
		// exchanging trays, and release the departing covers and their lettering.
		const tray = new T.Group();
		workshop.scene.add(tray);
		const shared = new Set<T.Material>([...cloth, paper, brass, timber, trim]);
		const banks = Math.ceil(rows.length / bays.length);
		let bank = 0;
		function stockBank() {
			tray.traverse(part => {
				if (!(part instanceof T.Mesh)) return;
				if (part.userData.shelved) targets.splice(targets.indexOf(part), 1);
				if (part.geometry !== cube) part.geometry.dispose();
				for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
					if (shared.has(material)) continue;
					material.map?.dispose();
					material.dispose();
				}
			});
			tray.clear();
			bays.forEach((bay, i) => {
				const row = bank * bays.length + i;
				if (row < rows.length) stockRow(row, bay, tray);
			});
			tray.traverse(part => {
				if (part instanceof T.Mesh) part.castShadow = part.receiveShadow = true;
			});
		}
		indexTabs(bays[0]!, false, direction => {
			bank = (bank + direction + banks) % banks;
			stockBank();
		});
		stockBank();
	}
	// Only the public rows feed the downstairs lending case. Bind
	// these copies incrementally while the room is preparing.
	let lending:T.Group|undefined;
	let pending:Generator<void>|undefined;
	function showLibrary(open:boolean,casework:{onBound?:(group:T.Group)=>void;x:number;sill:number;front:number;clearWidth:number;levels:number;pitch:number;annuals?:{x:number;z:number;yaw:number;levels:number;count:number;first:number;width:number}[];display?:{x:number;z:number;span:number;offset:number;depth:number;bottom:number}},prepare=open) {
		if(prepare && !lending) pending=stockLibrary(casework);
		// Start binding while the reader is upstairs. Bound the work per
		// slice even if the visitor arrives directly on the lower floor.
		if(pending && (open || prepare)) {
			const start=performance.now();
			do {
				if(pending.next().done) {
					pending=undefined;
					if(lending) casework.onBound?.(lending);
					break;
				}
			} while(performance.now()-start<1.4);
		}
		if(lending) lending.visible=open;
		return !!lending && !pending;
	}
	function* stockLibrary(casework:Parameters<typeof showLibrary>[1]) {
		const {x,sill,front,clearWidth,levels,pitch}=casework;
		lending=new T.Group();
		lending.name='Library reading copies';
		workshop.scene.add(lending);
		const columns=Math.floor(clearWidth/campaignBay.width);
		// Fill the shelves nearest eye level first.
		for(let row=0;row<Math.min(rows.length,columns*levels);row++) {
			const bottom=sill+(levels-1-Math.floor(row/columns))*pitch;
			const centre=x+((row%columns)-(columns-1)/2)*campaignBay.width;
			yield* stockVolumes(row,{x:centre,bottom,front},lending);
		}
		let issued=0;
		for(const bay of casework.annuals ?? []) {
			const tray=new T.Group();
			tray.name='Observatory annuals';
			tray.position.set(bay.x,0,bay.z);
			tray.rotation.y=bay.yaw;
			lending.add(tray);
			for(let level=bay.levels-1;level>=0;level--) {
				let offset=-bay.width/2+0.01;
				const row=Array.from({length:bay.count},()=>{
					const volume=astronomicalAnnual(bay.first+issued++);
					const bookIndex=books.push(volume)-1;
					const place={bookIndex,offset,lift:0,flat:false};
					offset+=volume.depth+0.001;
					return place;
				});
				yield* stockVolumes(level,{x:campaignBay.width/2-0.006,bottom:sill+level*pitch,front:0.58},tray,row);
			}
		}
		const rack=casework.display;
		if(rack) {
			// Place a published essay at the entrance, using the same edition
			// and publication year as its reading copy on the library shelves.
			const essays=new Set(archive.filter(item=>item.manuscript && !item.manuscript.letter).map(item=>item.id));
			const feature=books.find(book=>essays.has(book.id) && book.depth<minSpine);
			const prints=catalogue.offprints();
			const capacity=Math.floor((rack.span-0.15)/0.25);
			const display=feature && prints.length<capacity*4 ? [feature,...prints] : prints;
			const count=Math.min(display.length,capacity*4);
			const start=books.length;
			books.push(...display.slice(0,count));
			for(let side=0;side<4 && side<count;side++) {
				const face=side<2 ? -1 : 1;
				const row=[];
				const size=Math.ceil((count-side)/4);
				for(let i=0;i<size;i++) {
					const bookIndex=start+side+i*4;
					const offset=(i-(size-1)/2)*0.25-books[bookIndex]!.width/2;
					row.push({bookIndex,offset,lift:0,flat:false});
				}
				const tray=new T.Group();
				tray.name='Illustrated offprints';
				tray.position.set(rack.x+(side%2 ? 1 : -1)*rack.offset,0,rack.z);
				tray.rotation.y=face<0 ? Math.PI : 0;
				lending.add(tray);
				yield* stockVolumes(side,{x:campaignBay.width/2-0.006,bottom:rack.bottom,front:rack.depth},tray,row);
			}
		}
	}
	return {
		showLibrary,
		disconnect: () => shelfControls?.remove(),
		bookcaseBounds,
		advance(dt: number, motion: DrawerMotion, hinge?:HingeSound) {
			if (shelfControls && shelfControls.inert !== readingBook()) shelfControls.inert = readingBook();
			if (access.journal !== inventory) {
				inventory = access.journal;
				const active = cabinet.activeJournal();
				const previous = active ?? cupboards[cupboard]?.[0]?.book;
				cupboards = cabinetRows();
				const at = previous ? cupboards.findIndex(row =>
					row.some(({ book }) => sameJournalContents(previous, book))) : -1;
				cupboard = Math.max(0, at);
				retained = at >= 0 ? active : undefined;
				cabinet.restock(cupboards[cupboard] ?? [], retained);
			} else if (retained && retained !== cabinet.activeJournal()) {
				retained = undefined;
				cabinet.restock(cupboards[cupboard] ?? []);
			}
			advanceCase(dt);
			advanceDrawers(dt, motion);
			showPrivateTabs(cupboards.length > 1 && canIndex());
			registers(dt,hinge);
			cabinet(dt,hinge);
		},
	};
}
