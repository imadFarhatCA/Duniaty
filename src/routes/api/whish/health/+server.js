import { json } from '@sveltejs/kit';
import { whishAvailable, whishIsSandbox, checkCredentials } from '$lib/server/whish.js';

// "Is Whish Pay set up correctly?" — open /api/whish/health in a browser.
// It asks Whish whether the saved credentials are accepted. It never shows
// the credentials or the account balance.
//
//   ok          true when Whish accepts the Channel, Secret and website URL
//   problem     why not, when ok is false (see checkCredentials in whish.js)
//   mode        "test" (no real money) or "live"
//   offeredHere true when customers on this address get the Whish Pay button
export async function GET({ url }) {
	const check = await checkCredentials();
	const body = { ok: check.ok };
	if (!check.ok) body.problem = check.code;
	if (check.code !== 'not_configured') body.mode = whishIsSandbox() ? 'test' : 'live';
	body.offeredHere = whishAvailable(url.hostname);

	return json(body, { headers: { 'Cache-Control': 'no-store' } });
}
