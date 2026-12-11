import { json } from '@sveltejs/kit';
import { readSignedReference, getPaymentStatus } from '$lib/server/whish.js';

// Tells the checkout page whether a payment really arrived, by asking Whish.
// Only links that carry our own signature are answered.
export async function GET({ url }) {
	const id = url.searchParams.get('id');
	const ref = await readSignedReference(id, url.searchParams.get('t'));
	if (!ref) return json({ ok: false, reason: 'not_found' }, { status: 404 });

	const result = await getPaymentStatus(id);
	if (!result.ok) return json({ ok: false, reason: 'gateway' }, { status: 502 });

	return json(
		{ ok: true, status: result.status, orderNo: ref.orderNo, amount: ref.amount },
		{ headers: { 'Cache-Control': 'no-store' } }
	);
}
