import type { Future } from '#root/ts/future/future.js';
import { watchOutParseIdToken } from '#root/ts/oidc/oidc.js';

export function sessionClaims<A, B>(token: Future<string, A, B>) {
	return token(
		value => {
			const parsed = watchOutParseIdToken.safeParse(value);
			return parsed.success ? parsed.data : undefined;
		},
		() => undefined,
		() => undefined
	);
}
