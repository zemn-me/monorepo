import { sessionClaims } from '#root/project/me/zemn/hook/session_claims.js';
import { useZemnMeAuth } from '#root/project/me/zemn/hook/useZemnMeAuth.js';

export function useIsLoggedIn(): boolean {
	const [token] = useZemnMeAuth();
	return sessionClaims(token) !== undefined;
}
