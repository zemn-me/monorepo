import { ZEMN_ME_API_BASE } from '#root/project/me/zemn/constants/constants.js';

export async function fetchCalendarICal(email: string, signal?: AbortSignal) {
	const url = new URL('/calendar/ical/' + encodeURIComponent(email), ZEMN_ME_API_BASE);
	const response = await fetch(url, signal ? { signal } : {});
	if (!response.ok) throw new Error('Calendar returned ' + response.status);
	return response.text();
}
