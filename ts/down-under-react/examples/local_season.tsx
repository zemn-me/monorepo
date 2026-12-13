import { useIsNorthernHemisphere, useSeason } from '#root/ts/down-under-react/index.js';

export function LocalSeason() {
	const northern = useIsNorthernHemisphere();
	const season = useSeason();
	if (northern === undefined || season === undefined) return null;

	return <p>{season('winter', 'spring', 'summer', 'autumn')} in the {northern ? 'northern' : 'southern'} hemisphere</p>;
}
