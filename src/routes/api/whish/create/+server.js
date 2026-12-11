import { json } from '@sveltejs/kit';
import {
	whishAvailable,
	publicSiteUrl,
	priceOrder,
	newReference,
	signReference,
	createPayment
} from '$lib/server/whish.js';

// The checkout calls this when a customer chooses to pay online with Whish.
// It asks Whish for a payment page and returns its address.
export async function POST({ request, url }) {
	if (!whishAvailable(url.hostname)) {
		return json({ ok: false, reason: 'unavailable' }, { status: 503 });
	}

	let body;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, reason: 'bad_request' }, { status: 400 });
	}

	const orderNo = body?.orderNo;
	if (typeof orderNo !== 'string' || !/^DN-\d{8}$/.test(orderNo)) {
		return json({ ok: false, reason: 'bad_request' }, { status: 400 });
	}

	const priced = priceOrder(body.items);
	if (!priced) return json({ ok: false, reason: 'bad_cart' }, { status: 400 });

	// The customer must be charged exactly what the checkout page showed them.
	if (Math.abs(priced.total - Number(body.total)) > 0.005) {
		return json({ ok: false, reason: 'total_changed' }, { status: 409 });
	}

	const externalId = newReference(orderNo, priced.total);
	const token = await signReference(externalId);
	const site = publicSiteUrl(url);
	const signed = `${encodeURIComponent(externalId)}&t=${token}`;
	const statusUrl = `${site}/checkout?whish=${signed}`;

	const result = await createPayment({
		externalId,
		amount: priced.total,
		invoice: `Duniaty order ${orderNo}`,
		urls: {
			successCallbackUrl: `${site}/api/whish/callback?id=${signed}&r=success`,
			failureCallbackUrl: `${site}/api/whish/callback?id=${signed}&r=failure`,
			successRedirectUrl: statusUrl,
			failureRedirectUrl: `${statusUrl}&r=failed`
		}
	});

	if (!result.ok) {
		console.error(`[whish] could not create a payment for ${orderNo}: ${result.code}`);
		// `code` is Whish's own error code (never a credential); it tells whoever
		// manages the hosting what to fix.
		return json({ ok: false, reason: 'gateway', code: result.code }, { status: 502 });
	}

	return json({ ok: true, collectUrl: result.collectUrl, externalId, token, statusUrl });
}
