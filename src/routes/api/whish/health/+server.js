import {
	whishAvailable,
	whishIsSandbox,
	checkCredentials,
	describeSettings
} from '$lib/server/whish.js';

// "Is Whish Pay set up correctly?" — open /api/whish/health in a browser.
// It asks Whish whether the saved credentials are accepted. It never shows
// the credentials or the account balance.
//
//   ok          true when Whish accepts the Channel, Secret and website URL
//   mode        "test" (no real money) or "live"
//   offeredHere true when customers on this address get the Whish Pay button
//
// and, only when ok is false:
//
//   problem     Whish's own error code (or not_configured / no_answer)
//   hint        what that means and what to fix
//   settings    the shape of each saved setting, never its content

const HINTS = {
	not_configured:
		'WHISH_CHANNEL, WHISH_SECRET and WHISH_WEBSITE_URL must all be saved, followed by a new deployment.',
	400: 'Whish says the Channel is not a number, or the Secret is empty. WHISH_CHANNEL must hold only the digits of the Channel.',
	'auth.session_not_exist':
		'Whish does not recognise these credentials. Copy the Channel and the Secret again exactly as Whish sent them, check WHISH_WEBSITE_URL, and make sure WHISH_API_BASE matches them: test credentials need the test address, live credentials the live address.',
	no_answer: 'Whish could not be reached. Check WHISH_API_BASE for a typing mistake.'
};

function hintFor(code) {
	if (HINTS[code]) return HINTS[code];
	if (code.startsWith('http_')) return 'WHISH_API_BASE is not the right address.';
	return 'Whish refused the request with this code. It is listed under "Error codes" in the Whish Pay documentation.';
}

export async function GET({ url }) {
	const check = await checkCredentials();
	const body = { ok: check.ok };

	if (!check.ok) {
		body.problem = check.code;
		body.hint = hintFor(check.code);
		body.settings = describeSettings();
	}
	if (check.code !== 'not_configured') body.mode = whishIsSandbox() ? 'test' : 'live';
	body.offeredHere = whishAvailable(url.hostname);

	// Indented so it reads easily when opened in a browser.
	return new Response(JSON.stringify(body, null, 2) + '\n', {
		headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
	});
}
