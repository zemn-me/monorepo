import { faBars, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import style from '#root/project/me/zemn/components/Glade/menu.module.css';
import { InlineLogin } from '#root/project/me/zemn/components/InlineLogin/inline_login.js';
import Link from '#root/project/me/zemn/components/Link/index.js';
import { useGetMeScopes } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import { useZemnMeAuth } from '#root/project/me/zemn/hook/useZemnMeAuth.js';
import { navSections } from '#root/project/me/zemn/navigation/navigation.js';

export function GladeMenu() {
	const pathname = useLocation().pathname;
	const detailsRef = useRef<HTMLDetailsElement | null>(null);
	const [fut_idToken] = useZemnMeAuth();
	const fut_scopes = useGetMeScopes(fut_idToken);
	const isLoggedIn = fut_idToken(
		() => true,
		() => false,
		() => false
	);

	useEffect(() => {
		if (detailsRef.current) detailsRef.current.open = false;
	}, [pathname]);

	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			const details = detailsRef.current;
			if (!(event.target instanceof Node) || !details?.open) {
				return;
			}

			if (!details.contains(event.target)) {
				details.open = false;
			}
		};

		document.addEventListener('pointerdown', onPointerDown);
		return () => document.removeEventListener('pointerdown', onPointerDown);
	}, []);

	const isLinkVisible = (requiredScope?: string) =>
		requiredScope === undefined ||
		fut_scopes(
			scopes => scopes.includes(requiredScope),
			() => false,
			() => false
		);

	const visibleSections = navSections
		.map(section => ({
			...section,
			links: section.links.filter(
				link =>
					(!link.requiresAuthentication || isLoggedIn) &&
					isLinkVisible(link.requiredScope)
			),
		}))
		.filter(section => section.links.length > 0);

	const currentPath = pathname.replace(/\/+$/, '') || '/';
	const activeHref = visibleSections
		.flatMap(section => section.links)
		.map(link => link.href)
		.filter(
			href =>
				currentPath === href ||
				(href !== '/' && currentPath.startsWith(`${href}/`))
		)
		.sort((a, b) => b.length - a.length)[0];

	const activeKind = currentPath === activeHref ? 'page' : 'location';

	return (
		<nav aria-label="Site navigation" className={style.hamburgerNav}>
			<details
				className={style.hamburgerDetails}
				ref={detailsRef}
				onKeyDown={event => {
					if (event.key !== 'Escape' || !event.currentTarget.open)
						return;
					event.preventDefault();
					event.currentTarget.open = false;
					event.currentTarget.querySelector('summary')?.focus();
				}}
			>
				<summary
					aria-label="Navigation menu"
					className={style.hamburgerButton}
				>
					<span className={style.hamburgerGlyph}>
						<span className={style.hamburgerIconClosed}>
							<FontAwesomeIcon icon={faBars} />
						</span>
						<span className={style.hamburgerIconOpen}>
							<FontAwesomeIcon icon={faXmark} />
						</span>
					</span>
					<span>Menu</span>
				</summary>
				<div className={style.hamburgerMenu}>
					{visibleSections.map(section => (
						<section
							aria-label={section.label}
							className={style.hamburgerSection}
							key={section.label}
						>
							<h2 className={style.hamburgerSectionLabel}>
								{section.label}
							</h2>
							<div className={style.hamburgerLinks}>
								{section.links.map(link => (
									<Link
										aria-current={
											link.href === activeHref
												? activeKind
												: undefined
										}
										className={style.hamburgerLink}
										styleless
										href={link.href}
										key={link.href}
									>
										{link.label}
									</Link>
								))}
							</div>
						</section>
					))}
					<div className={style.inlineLoginCopy}>
						<InlineLogin />
					</div>
				</div>
			</details>
		</nav>
	);
}
