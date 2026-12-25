/**
 * Navigation helpers every screen can use. expo-router loads lazily so
 * components that only link somewhere (settings, budgets, the screen header)
 * can render in Jest without pulling in the navigator.
 */
type Router = typeof import('expo-router').router;

function withRouter(run: (router: Router) => void): void {
  import('expo-router').then((m) => run(m.router)).catch(() => {});
}

export function goTo(path: string): void {
  withRouter((r) => r.push(path as never));
}

/** Switches to a tab, or opens the screen when it is not one. */
export function goToScreen(path: string): void {
  withRouter((r) => r.navigate(path as never));
}

export function goReplace(path: string): void {
  withRouter((r) => r.replace(path as never));
}

export function goBack(fallback: string): void {
  withRouter((r) => (r.canGoBack() ? r.back() : r.replace(fallback as never)));
}
