import { enteredRoomHeadsets } from '#root/project/me/zemn/navigation/room-headset.js';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';

type HeadsetAvailability = EventTarget & {
	isSessionSupported(mode: 'immersive-vr'): Promise<boolean>;
};


export function Eeg() {
	const navigate = useNavigate();
	useEffect(() => {
		if (window.location.hash === '#room') {
			void navigate('/room', { replace: true });
			return;
		}
		const xr = (navigator as Navigator & { xr?: HeadsetAvailability }).xr;
		if (!xr) return;
		const events = new AbortController();
		const options = { signal: events.signal };
		let generation = 0;
		function openOnHeadset() {
			if (!xr || events.signal.aborted) return;
			enteredRoomHeadsets.add(xr);
			void navigate('/room', { state: { fromHomepage: true } });
		}
		async function check() {
			const current = ++generation;
			const supported = await xr
				?.isSessionSupported('immersive-vr')
				.catch(() => false);
			if (!xr || events.signal.aborted || generation !== current) return;
			if (!supported) enteredRoomHeadsets.delete(xr);
			else if (!enteredRoomHeadsets.has(xr)) openOnHeadset();
		}
		xr.addEventListener('devicechange', check, options);
		xr.addEventListener('sessiongranted', openOnHeadset, options);
		void check();
		return () => events.abort();
	}, [navigate]);
	useEffect(() => {
		let keys = '';
		const onKey = (event: KeyboardEvent) => {
			if (
				event.ctrlKey ||
				event.altKey ||
				event.metaKey ||
				event.isComposing ||
				(event.target instanceof HTMLElement &&
					(event.target.isContentEditable ||
						event.target.closest(
							'input, textarea, select, dialog[open]'
						)))
			) {
				keys = '';
				return;
			}
			keys =
				event.key.length === 1
					? (keys + event.key.toLowerCase()).slice(-5)
					: '';
			if (keys.endsWith('room'))
				void navigate('/room', { state: { fromHomepage: true } });
			else if (keys.endsWith('goose'))
				window.open(
					'https://www.tiktok.com/@antonellamollica2.0/video/7308687953851632928?_r=1&_t=8jeNrsOARhR&social_sharing=1',
					'_blank'
				);
			else if (keys.endsWith('horse'))
				window.open('https://vm.tiktok.com/ZNd8cR2Mc', '_blank');
		};
		window.addEventListener('keyup', onKey);
		return () => window.removeEventListener('keyup', onKey);
	}, [navigate]);
	return null;
}
