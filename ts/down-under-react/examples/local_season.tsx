import { useIsNorthernHemisphere, useSeason } from '#root/ts/down-under-react/index.js';

const seasonNames = ['winter', 'spring', 'summer', 'autumn'] as const;

export function LocalSeason() {
	const northern = useIsNorthernHemisphere();
	const season = useSeason();
	if (northern === undefined || season === undefined) return null;

	return <p>{seasonNames[season]} in the {northern ? 'northern' : 'southern'} hemisphere</p>;
}
