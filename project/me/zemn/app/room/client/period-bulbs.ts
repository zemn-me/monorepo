// Domestic carbon lamps were specified by horizontal candlepower. The 3.5 W/cp
// Ediswan series gives the nominal input powers below. Catalogue pp. 19–20:
// https://www.lamptech.co.uk/Documents/Catalogues/Ediswan%20-%20Catalogue%20-%201896%20UK.pdf
// Domestic lamp sizes: https://en.wikisource.org/wiki/Page:EB1911_-_Volume_09.djvu/210
export const carbonBulbs = {
	small: { watts: 28, candlepower: 8 },
	standard: { watts: 56, candlepower: 16 },
	large: { watts: 112, candlepower: 32 },
} as const;

export const intensityPerCandlepower = 0.085;

function fitting(bulb: keyof typeof carbonBulbs, transmission: number) {
	return { bulb, transmission, intensity: carbonBulbs[bulb].candlepower * transmission * intensityPerCandlepower };
}

// Shade transmission and the division between emitted and reflected light
// are modelling estimates. A portable lamp's spill comes from the same bulb.
export const electricFittings = {
	desk: fitting('standard', 0.65),
	opal: fitting('standard', 0.52),
	largeOpal: fitting('large', 0.52),
	floor: fitting('standard', 0.74),
	floorSpill: fitting('standard', 0.17),
	bureau: fitting('standard', 0.80),
	bureauSpill: fitting('standard', 0.10),
	picture: fitting('standard', 0.55),
	instrument: fitting('standard', 0.80),
	basin: fitting('small', 0.72),
	ruby: fitting('small', 0.16),
	hall: fitting('large', 0.65),
	bracket: fitting('standard', 0.52),
	table: fitting('standard', 0.54),
	lanternBulb: fitting('small', 0.52),
	lantern: fitting('large', 0.65),
};
