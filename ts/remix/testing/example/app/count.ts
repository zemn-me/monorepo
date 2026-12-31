// Keep the state transition in a standalone module so the browser test
// exercises the production Closure boundary as well as route hydration.
export const increment = (count: number) => count + 1;
