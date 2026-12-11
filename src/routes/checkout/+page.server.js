import { whishAvailable, whishIsSandbox } from '$lib/server/whish.js';

export function load({ url }) {
	const whishPay = whishAvailable(url.hostname);
	return {
		// Online Whish payment is offered only when credentials are set up;
		// otherwise the checkout keeps the manual Whish transfer.
		whishPay,
		whishTestMode: whishPay && whishIsSandbox(),
		// True when the customer is coming back from Whish's payment page.
		returning: url.searchParams.has('whish')
	};
}
