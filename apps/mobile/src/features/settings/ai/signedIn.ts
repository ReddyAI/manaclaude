/** Where the browser brings you back to once it has handed a sign-in over (see `app/+native-intent.ts`). */
export const SIGNED_IN = 'passbook://signed-in';

/**
 * What the browser shows after ChatGPT's page. It goes back to the app by
 * itself where the phone lets it, and has a button for where it doesn't.
 */
export const LAST_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Passbook</title>
<style>
:root { color-scheme: light dark; font: 1.125rem/1.5 system-ui, sans-serif }
body { box-sizing: border-box; min-height: 100vh; margin: 0; padding: 2rem; display: grid; place-content: center; gap: 1.5rem; text-align: center }
p { margin: 0 }
a { padding: 0.875rem 1.5rem; border-radius: 99rem; background: CanvasText; color: Canvas; font-weight: 600; text-decoration: none }
</style>
<p>You're done on this page. The rest happens in Passbook.</p>
<a href="${SIGNED_IN}">Back to Passbook</a>
<script>location.replace('${SIGNED_IN}')</script>
`;
