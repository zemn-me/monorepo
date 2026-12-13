import { useHemisphere, useSeason } from '#root/ts/down-under-react/index.js';

export function LocalSeason() {
	const hemisphere = useHemisphere();
	const season = useSeason();
	if (hemisphere === undefined || season === undefined) return null;

	return <p>{season} in the {hemisphere}ern hemisphere</p>;
}
