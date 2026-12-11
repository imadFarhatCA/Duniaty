// Whish Pay — online payments on Whish's own hosted page.
// API reference: https://developers.whish.money/apis/whish-pay/ (v2.0.0)
//
// This file only ever runs on the server. The credentials come from
// environment variables (the local .env file, or the Cloudflare dashboard for
// the live site) and are never sent to the customer's browser:
//
//   WHISH_CHANNEL, WHISH_SECRET, WHISH_WEBSITE_URL   issued by Whish
//   WHISH_API_BASE       sandbox or production address (sandbox if left empty)
//   WHISH_CONTACT_EMAIL  optional, added to the User-Agent Whish asks for
//   WHISH_PUBLIC_URL     optional, only for testing on this computer: the
//                        public address Whish sends the customer back to
import { env } from '$env/dynamic/private';
import { products } from '$lib/data/products.js';
import { DELIVERY_FEE, SITE_URL, getDiscountedPrice } from '$lib/data/constants.js';

const SANDBOX_BASE = 'https://partner.api.sbx.whish.money/itel-service/api';
const TIMEOUT_MS = 15000;
const LIVE_HOST = new URL(SITE_URL).hostname;

function apiBase() {
	return (env.WHISH_API_BASE || SANDBOX_BASE).replace(/\/+$/, '');
}

/** True while the site talks to Whish's test system (no real money moves). */
export function whishIsSandbox() {
	return /sbx|sandbox/i.test(apiBase());
}

function configured() {
	return Boolean(env.WHISH_CHANNEL && env.WHISH_SECRET && env.WHISH_WEBSITE_URL);
}

/**
 * Can customers visiting `hostname` pay online with Whish?
 * Test credentials are refused on the real shop: a sandbox payment page has a
 * "Simulate Success" button, so a real customer could "pay" without paying.
 */
export function whishAvailable(hostname) {
	if (!configured()) return false;
	if (whishIsSandbox() && (hostname === LIVE_HOST || hostname === `www.${LIVE_HOST}`)) return false;
	return true;
}

/** Address Whish uses to send customers (and its own signals) back to us. */
export function publicSiteUrl(url) {
	return (env.WHISH_PUBLIC_URL || url.origin).replace(/\/+$/, '');
}

async function call(method, path, body) {
	const contact = env.WHISH_CONTACT_EMAIL ? `; ${env.WHISH_CONTACT_EMAIL}` : '';
	let res;
	try {
		res = await fetch(apiBase() + path, {
			method,
			headers: {
				'Content-Type': 'application/json',
				channel: env.WHISH_CHANNEL,
				secret: env.WHISH_SECRET,
				websiteUrl: env.WHISH_WEBSITE_URL,
				'User-Agent': `Duniaty/1.0 (${SITE_URL}${contact})`
			},
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch {
		// Timeout or network trouble: the outcome is unknown, not failed.
		return { status: false, code: '500', noAnswer: true };
	}
	try {
		return await res.json();
	} catch {
		// Whish answers in JSON; anything else (e.g. an HTML 403 page) is a refusal.
		return { status: false, code: `http_${res.status}` };
	}
}

/**
 * Asks Whish a harmless question (the account balance) to learn whether the
 * saved credentials are accepted. The balance itself is never returned.
 * Returns { ok: true } or { ok: false, code } where code is:
 *   not_configured  a setting is missing
 *   no_answer       the request could not be completed (wrong address in
 *                   WHISH_API_BASE, or a stray space/line break in a value)
 *   anything else   Whish's own error code, e.g. auth.session_not_exist when
 *                   the Channel or Secret is wrong
 */
let lastCheck = { at: 0, result: null };
export async function checkCredentials() {
	if (!configured()) return { ok: false, code: 'not_configured' };
	// Reuse a recent answer so this cannot be used to flood Whish with requests.
	if (lastCheck.result && Date.now() - lastCheck.at < 30000) return lastCheck.result;
	const out = await call('GET', '/payment/account/balance?currency=USD');
	const result =
		out.status === true
			? { ok: true }
			: { ok: false, code: out.noAnswer ? 'no_answer' : String(out.code ?? 'unknown') };
	lastCheck = { at: Date.now(), result };
	return result;
}

/**
 * Describes the *shape* of each saved setting — never its content — so whoever
 * manages the hosting can see which one to fix without anyone reading a secret.
 */
export function describeSettings() {
	const channel = env.WHISH_CHANNEL ?? '';
	const secret = env.WHISH_SECRET ?? '';
	const site = env.WHISH_WEBSITE_URL ?? '';
	const base = env.WHISH_API_BASE ?? '';
	// Spaces, quotes, and hidden or non-English characters picked up when copying.
	const stray = /[\s"'`]|[^\x21-\x7e]/;

	return {
		WHISH_CHANNEL: !channel
			? 'missing'
			: /^\d+$/.test(channel)
				? 'looks fine'
				: 'not a plain number: it must hold only the digits of the Channel',
		WHISH_SECRET: !secret
			? 'missing'
			: stray.test(secret)
				? 'contains a space, a quote or a hidden character'
				: /^[0-9a-f]{32}$/i.test(secret)
					? 'looks fine'
					: 'not the usual shape of a Whish Secret (32 letters and digits)',
		WHISH_WEBSITE_URL: !site
			? 'missing'
			: site.toLowerCase() === LIVE_HOST
				? 'looks fine'
				: `different from ${LIVE_HOST}: it must be exactly what Whish issued`,
		WHISH_API_BASE: !base
			? 'not set, so the test address is used'
			: !isWhishUrl(base)
				? 'not a Whish address'
				: whishIsSandbox()
					? 'test address'
					: 'live address'
	};
}

/**
 * Ask Whish for a payment page. Returns { ok: true, collectUrl } or { ok: false, code }.
 * `amount` is in US dollars. A successful answer means the page exists — not
 * that it was paid.
 */
export async function createPayment({ externalId, amount, invoice, urls }) {
	const body = { amount: amount.toFixed(2), currency: 'USD', invoice, externalId, ...urls };
	let out = await call('POST', '/payment/whish', body);
	// "500" means "no answer yet". Whish never runs the same externalId twice,
	// so sending the identical request once more is safe.
	if (out.status !== true && String(out.code) === '500') {
		out = await call('POST', '/payment/whish', body);
	}
	const collectUrl = out.status === true ? out.data?.collectUrl : null;
	if (collectUrl && isWhishUrl(collectUrl)) return { ok: true, collectUrl };
	return { ok: false, code: out.noAnswer ? 'no_answer' : String(out.code ?? 'no_link') };
}

function isWhishUrl(value) {
	try {
		const { protocol, hostname } = new URL(value);
		return protocol === 'https:' && (hostname === 'whish.money' || hostname.endsWith('.whish.money'));
	} catch {
		return false;
	}
}

/**
 * The real state of a payment, straight from Whish.
 * status is one of: pending | success | failed | refunded | unknown
 */
export async function getPaymentStatus(externalId) {
	const out = await call('POST', '/payment/collect/status', { currency: 'USD', externalId });
	if (out.status === true && out.data?.collectStatus) {
		return { ok: true, status: out.data.collectStatus };
	}
	return { ok: false, code: String(out.code ?? 'unknown') };
}

// ---- Payment references -------------------------------------------------
// The site has no database, so the reference we give Whish carries what we
// need to know later: "<order number>-<amount in cents>-<random>". A signature
// made with the Whish secret travels next to it in our links, so nobody can
// invent or alter a reference.

export function newReference(orderNo, total) {
	const random = [...crypto.getRandomValues(new Uint8Array(4))]
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
	return `${orderNo}-${Math.round(total * 100)}-${random}`;
}

export function parseReference(externalId) {
	const m = /^(DN-\d{8})-(\d{3,7})-[0-9a-f]{8}$/.exec(externalId ?? '');
	return m ? { orderNo: m[1], amount: Number(m[2]) / 100 } : null;
}

export async function signReference(externalId) {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		enc.encode(env.WHISH_SECRET),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`duniaty-order:${externalId}`));
	return [...new Uint8Array(sig)]
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('')
		.slice(0, 32);
}

/** Checks a reference + signature pair from a link. Returns the order info or null. */
export async function readSignedReference(externalId, token) {
	const ref = parseReference(externalId);
	if (!ref || !token || !configured()) return null;
	const expected = await signReference(externalId);
	if (expected.length !== token.length) return null;
	let diff = 0;
	for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
	return diff === 0 ? ref : null;
}

// ---- Pricing ------------------------------------------------------------

/**
 * Works out what an order costs from our own price list, so the amount
 * charged never depends on numbers sent by the browser.
 * `items` is [{ id, size, qty }]. Returns { subtotal, total } or null if
 * anything in the cart is not a real product/size.
 */
export function priceOrder(items) {
	if (!Array.isArray(items) || items.length === 0 || items.length > 60) return null;
	let subtotal = 0;
	for (const item of items) {
		const product = products.find((p) => p.id === item?.id);
		const qty = item?.qty;
		if (!product || !Number.isInteger(qty) || qty < 1 || qty > 99) return null;
		const size = product.sizes?.find((s) => s.size === item.size);
		if (size) {
			subtotal += size.price * qty;
		} else if (item.size === product.denomination) {
			subtotal += (getDiscountedPrice(product.price, product.offer) || product.price) * qty;
		} else {
			return null;
		}
	}
	return { subtotal, total: subtotal + DELIVERY_FEE };
}
