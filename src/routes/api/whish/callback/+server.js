import { readSignedReference, getPaymentStatus } from '$lib/server/whish.js';

// Whish calls this address (a plain GET) right after each payment attempt.
// It is only a signal, so we confirm the real state with Whish before
// believing it. The site keeps no order database: the order email already
// reached the shop, and the checkout page and the "check payment" link in that
// email both read the payment state live from Whish. Here we acknowledge the
// signal and record the confirmed state in the server log.
export async function GET({ url }) {
	const id = url.searchParams.get('id');
	const ref = await readSignedReference(id, url.searchParams.get('t'));
	if (!ref) return new Response('Not found', { status: 404 });

	const result = await getPaymentStatus(id);
	console.log(
		`[whish] signal for ${ref.orderNo} ($${ref.amount.toFixed(2)}): ` +
			(result.ok ? result.status : `could not confirm (${result.code})`)
	);

	return new Response('OK', { status: 200 });
}
