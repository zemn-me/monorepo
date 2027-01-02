import { libraryPlacement } from './country-house-plan.js';
import { studyWindows } from './room-dimensions.js';
import { layCabinetCable } from './cabinet-circuit.js';
import { wastepaperBasket } from './stationery.js';
import { furnishWritingDesk } from './correspondence.js';
import { placeSideTable } from './keepsake.js';
import { buildSashWindow } from './sash-window.js';
import { buildTerrestrialGlobe } from './globe.js';
import { buildChartBureau } from './bureau.js';
import { placeParlourPlants } from './parlour-plants.js';
import { buildHeatPump } from './heat-pump.js';
import { hangWallArt } from './wall-art.js';
import { hangCurtains } from './curtains.js';
import { layCarpet } from './carpet.js';
import { placeChairs } from './chairs.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildBookcase } from './bookcase.js';
import { buildWritingTable } from './writing-table.js';
import { buildInstrumentPanel } from './instrument-panel.js';
import { buildClock } from './clock.js';
import { placeBiography } from './biography-book.js';

// Shared by the intersection audit and light transport. Text and images
// need dimensions here, but no canvas pixels or live browser event handlers.
export function furnishOfflineStudy(study, texture, targets, catalogue, glaze) {
	const archive=catalogue?.entries ?? [];
	const profile = catalogue?.profile ?? {
		author: 'Author',
		host: 'localhost',
		role: '',
		skills: '',
		email: 'test@example.com',
		biography: [],
		links: [],
	};
	const access = { visitor: () => undefined };
	const measure = { measureText: text => ({ width: text.length * 18 }) };
	for (const opening of studyWindows) {
		const sash=buildSashWindow(study, targets, opening);
		if(glaze) sash.lights.forEach(glaze);
	}
	hangWallArt(study, texture.image, texture, texture);
	placeSideTable(study);
	furnishWritingDesk(study, targets);
	const pump = buildHeatPump(study);
	buildTerrestrialGlobe({ ...study, land: { features: [] }, climate: { latitude: 51, longitude: -3 } });
	layCarpet(study);
	buildWritingDesk(study, texture, profile, archive.map(entry=>entry.year), targets, pump, access, texture);
	const basket = wastepaperBasket(study);
	basket.position.set(-0.71, 0.011, 0.29);
	study.scene.add(basket);
	placeParlourPlants(study, pump.position);
	placeChairs(study, targets, texture);
	hangCurtains(study, targets);
	buildWritingTable(study, texture, targets, texture);
	layCabinetCable(study);
	globalThis.window = new EventTarget();
	globalThis.document = { createElement: () => ({ getContext: () => measure }) };
	try {
		buildInstrumentPanel(study, targets).setWeather({ temp: 12, sunriseMinute: 360, sunsetMinute: 1080, daylightHours: 12 });
		placeBiography(study, profile, targets);
	} finally {
		delete globalThis.window;
		delete globalThis.document;
	}
	buildClock(study, texture.image, texture);
	buildChartBureau({ ...study, oak: texture, targets });
	const books=buildBookcase(study, archive, profile, targets, {}, measure, access, texture);
	if(catalogue) {
		const placement=libraryPlacement();
		while(!books.showLibrary(true,placement)) { /* finish incremental binding */ }
	}
}
