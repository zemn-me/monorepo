import { useEffect } from 'react';
import { useNavigate } from 'react-router';

export function Eeg() {
	const navigate = useNavigate();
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
