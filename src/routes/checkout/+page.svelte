<script>
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { cart } from '$lib/stores/cart.svelte.js';
	import { DELIVERY_FEE, WHISH_NUMBER, ORDER_EMAIL, WHATSAPP_NUMBER, WHISH_PAYMENT_LINK, CALLMEBOT_APIKEY } from '$lib/data/constants.js';

	// data.whishPay: online Whish payment is set up (otherwise Whish is a manual transfer)
	let { data } = $props();

	let form = $state({
		name: '',
		phone: '',
		email: '',
		city: '',
		address: '',
		mapsLink: '',
		notes: ''
	});
	let payment = $state('whish');
	let submitting = $state(false);
	let locating = $state(false);
	let errorMsg = $state('');
	let placedOrder = $state(null); // set after a successful order
	let copied = $state(''); // which value was just copied
	// Set when the customer comes back from Whish's payment page:
	// { phase: 'checking' | 'unpaid' | 'error', orderNo, amount, status, restorable }
	let payResult = $state(null);

	const PENDING_KEY = 'duniaty-pending-order';
	const SIGNATURE =
		`Duniaty by Dunia — Artisanal Lebanese Delicacies\n` +
		`duniatylb.com | WhatsApp +961 76 851 555 | Instagram @duniaty.lb`;

	async function copy(value, which) {
		let ok = false;
		try {
			await navigator.clipboard.writeText(value);
			ok = true;
		} catch {
			// fallback for older browsers / stricter contexts
			try {
				const ta = document.createElement('textarea');
				ta.value = value;
				ta.style.position = 'fixed';
				ta.style.opacity = '0';
				document.body.appendChild(ta);
				ta.select();
				ok = document.execCommand('copy');
				document.body.removeChild(ta);
			} catch {}
		}
		if (ok) {
			copied = which;
			setTimeout(() => { if (copied === which) copied = ''; }, 2500);
		}
	}

	function notifyOwner(orderNo, totalAmount, name, phone) {
		// Automatic WhatsApp alert to the owner's phone via CallMeBot (when configured).
		// Fire-and-forget: never blocks or fails the order.
		if (!CALLMEBOT_APIKEY) return;
		try {
			const text = `Duniaty: new order ${orderNo} — $${totalAmount.toFixed(2)} from ${name} (${phone}). Details in your email.`;
			fetch(`https://api.callmebot.com/whatsapp.php?phone=+${WHATSAPP_NUMBER}&apikey=${CALLMEBOT_APIKEY}&text=${encodeURIComponent(text)}`, { mode: 'no-cors', keepalive: true });
		} catch {}
	}

	function shareLocation() {
		if (!navigator.geolocation) {
			errorMsg = 'Your browser cannot share location — please paste a Google Maps link instead.';
			return;
		}
		locating = true;
		navigator.geolocation.getCurrentPosition(
			(pos) => {
				form.mapsLink = `https://www.google.com/maps?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
				locating = false;
			},
			() => {
				locating = false;
				errorMsg = 'Could not read your location. You can paste a Google Maps link instead (open Google Maps, press and hold your location, tap Share).';
			},
			{ enableHighAccuracy: true, timeout: 12000 }
		);
	}

	let subtotal = $derived(cart.total);
	let total = $derived(subtotal + (cart.items.length > 0 ? DELIVERY_FEE : 0));
	// The customer picked Whish and the online gateway is set up
	let payingOnline = $derived(payment === 'whish' && data.whishPay);

	function linesOf(items) {
		return items
			.map(i => `${i.qty} x ${i.name} (${i.size}) — $${(i.price * i.qty).toFixed(2)}`)
			.join('\n');
	}

	// Sends one email to the shop through FormSubmit (which also emails the customer).
	async function sendEmail(payload) {
		const res = await fetch(`https://formsubmit.co/ajax/${ORDER_EMAIL}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify(payload)
		});
		const out = await res.json();
		if (!res.ok || out.success === 'false' || out.success === false) {
			throw new Error(out.message || 'Could not send the order.');
		}
	}

	// `order` is { number, subtotal, total, items, form }.
	// `method` is 'whishpay' (online), 'whish' (manual transfer) or 'cod'.
	function orderEmail(order, method, statusUrl) {
		const amount = `$${order.total.toFixed(2)}`;
		const label = { whishpay: 'Whish Pay — AWAITING PAYMENT', whish: 'Whish', cod: 'Cash on Delivery' }[method];
		const payInstructions = {
			whishpay: `You chose to pay ${amount} online with Whish Pay. As soon as your payment is confirmed you will receive a second email and your order ships. If the payment did not go through, you can place the order again on duniatylb.com or contact us on WhatsApp.`,
			whish: `Please open the Whish Money app, choose Send Money, enter ${WHISH_NUMBER}, and send ${amount} with "${order.number}" in the note. Your order ships as soon as the transfer arrives.`,
			cod: `Cash on Delivery — please prepare ${amount} in cash for when your order arrives.`
		}[method];
		const methodLine = {
			whishpay: 'Whish Pay (online) — AWAITING PAYMENT. A second email arrives when it is paid.',
			whish: `Whish Money transfer to ${WHISH_NUMBER}`,
			cod: 'Cash on Delivery'
		}[method];
		const f = order.form;
		return {
			_subject: `New Duniaty order ${order.number} — ${amount} (${label})`,
			_template: 'box',
			_replyto: f.email,
			_autoresponse:
				`Thank you for your order from Duniaty! 🌿\n\n` +
				`ORDER ${order.number}\n` +
				`----------------------------------------\n` +
				`${linesOf(order.items)}\n` +
				`----------------------------------------\n` +
				`Subtotal: $${order.subtotal.toFixed(2)}\n` +
				`Delivery (all over Lebanon): $${DELIVERY_FEE.toFixed(2)}\n` +
				`TOTAL: ${amount}\n\n` +
				`PAYMENT\n${payInstructions}\n\n` +
				`DELIVERY\nWe will call you on ${f.phone} to confirm delivery to: ${f.city} — ${f.address}\n\n` +
				SIGNATURE,
			'Order number': order.number,
			'Payment method': methodLine,
			...(statusUrl ? { 'Check if it is paid': statusUrl } : {}),
			'Items': linesOf(order.items),
			'Subtotal': `$${order.subtotal.toFixed(2)}`,
			'Delivery': `$${DELIVERY_FEE.toFixed(2)}`,
			'Total': amount,
			'Customer name': f.name,
			'Customer phone': f.phone,
			'Customer email': f.email,
			'City / Area': f.city,
			'Full address': f.address,
			'Google Maps location': f.mapsLink || '— (not shared)',
			'Notes': f.notes || '—'
		};
	}

	// Second email, sent once Whish confirms the money arrived.
	function paidEmail(order) {
		const amount = `$${order.total.toFixed(2)}`;
		const f = order.form;
		return {
			_subject: `PAID ✅ Duniaty order ${order.number} — ${amount} received on Whish Pay`,
			_template: 'box',
			_replyto: f.email,
			_autoresponse:
				`We received your payment — thank you! 🌿\n\n` +
				`ORDER ${order.number}\n` +
				`Paid: ${amount} with Whish Pay\n\n` +
				`Your order is now being prepared. We will call you on ${f.phone} to confirm delivery to: ${f.city} — ${f.address}\n\n` +
				SIGNATURE,
			'Order number': order.number,
			'Payment': `PAID — ${amount} received through Whish Pay`,
			'Items': linesOf(order.items),
			'Customer name': f.name,
			'Customer phone': f.phone,
			'Customer email': f.email
		};
	}

	function whatsappUrl(order, paymentLine) {
		const f = order.form;
		const text =
			`New order ${order.number} 🛒\n` +
			`${linesOf(order.items)}\n` +
			`Subtotal $${order.subtotal.toFixed(2)} + Delivery $${DELIVERY_FEE.toFixed(2)} = TOTAL $${order.total.toFixed(2)}\n` +
			`Payment: ${paymentLine}\n` +
			`Name: ${f.name}\n` +
			`Phone: ${f.phone}\n` +
			`Address: ${f.city} — ${f.address}` +
			(f.mapsLink ? `\nLocation: ${f.mapsLink}` : '');
		return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
	}

	// The order waiting for its Whish payment is kept in this browser while the
	// customer is away on Whish's page.
	function loadPending() {
		try {
			return JSON.parse(localStorage.getItem(PENDING_KEY));
		} catch {
			return null;
		}
	}
	function savePending(order) {
		try {
			localStorage.setItem(PENDING_KEY, JSON.stringify(order));
		} catch {}
	}

	// Asks our server for a Whish payment page for this order.
	async function startWhishPayment(order) {
		const friendly = (msg) => Object.assign(new Error(msg), { friendly: msg });
		let out = null;
		try {
			const res = await fetch('/api/whish/create', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					orderNo: order.number,
					total: order.total,
					items: order.items.map(i => ({ id: i.id, size: i.size, qty: i.qty }))
				})
			});
			out = await res.json();
		} catch {}
		if (out?.ok) return out;
		if (out?.reason === 'total_changed' || out?.reason === 'bad_cart') {
			throw friendly('Some items or prices changed since you added them to your cart. Please empty your cart, add the items again, and retry.');
		}
		throw friendly('Whish online payment is not available right now. Please try again in a moment, choose Cash on Delivery, or order on WhatsApp +961 76 851 555.');
	}

	async function placeOrder(e) {
		e.preventDefault();
		if (cart.items.length === 0) return;
		submitting = true;
		errorMsg = '';
		let leaving = false;

		const order = {
			number: 'DN-' + Date.now().toString().slice(-8),
			subtotal,
			total,
			items: cart.items.map(i => ({ ...i })),
			form: { ...form }
		};

		try {
			if (payingOnline) {
				// 1. get the payment page  2. email the order to the shop  3. go and pay
				const pay = await startWhishPayment(order);
				await sendEmail(orderEmail(order, 'whishpay', pay.statusUrl));
				savePending({ ...order, externalId: pay.externalId, token: pay.token });
				notifyOwner(order.number, order.total, form.name, form.phone);
				leaving = true;
				window.location.href = pay.collectUrl;
				return;
			}

			await sendEmail(orderEmail(order, payment));
			placedOrder = {
				...order,
				payment,
				email: form.email,
				waUrl: whatsappUrl(order, payment === 'whish' ? `Whish transfer to ${WHISH_NUMBER}` : 'Cash on Delivery')
			};
			notifyOwner(order.number, order.total, form.name, form.phone);
			cart.clear();
			window.scrollTo(0, 0);
		} catch (err) {
			errorMsg = err.friendly || 'Something went wrong sending your order. Please try again, or order directly on WhatsApp +961 76 851 555.';
		} finally {
			if (!leaving) submitting = false;
		}
	}

	// ---- Coming back from Whish -------------------------------------------

	onMount(() => {
		const params = new URLSearchParams(window.location.search);
		const id = params.get('whish');
		const token = params.get('t');
		if (id && token) checkPayment(id, token, params.get('r') === 'failed');

		// If the customer presses Back on Whish's page, the browser may show this
		// page exactly as they left it — make the pay button usable again.
		const onShow = (e) => { if (e.persisted) submitting = false; };
		window.addEventListener('pageshow', onShow);
		return () => window.removeEventListener('pageshow', onShow);
	});

	// Asks our server (which asks Whish) whether the payment really arrived.
	async function checkPayment(id, token, attemptFailed) {
		payResult = { phase: 'checking' };
		const pending = loadPending();
		const mine = pending?.externalId === id ? pending : null;

		// Right after paying, Whish can take a few seconds to record the payment.
		const tries = attemptFailed ? 1 : 6;
		let info = null;
		for (let n = 0; n < tries; n++) {
			try {
				const res = await fetch(`/api/whish/status?id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`, { cache: 'no-store' });
				const out = await res.json();
				if (out.ok) info = out;
				if (res.status === 404 || (out.ok && out.status !== 'pending')) break;
			} catch {}
			if (n < tries - 1) await new Promise(r => setTimeout(r, 2500));
		}

		if (!info) {
			payResult = { phase: 'error', id, token };
		} else if (info.status === 'success') {
			showPaid(info, mine);
		} else {
			payResult = { phase: 'unpaid', orderNo: info.orderNo, amount: info.amount, status: info.status, restorable: Boolean(mine?.form) };
		}
		window.scrollTo(0, 0);
	}

	function showPaid(info, mine) {
		payResult = null;
		if (!mine) {
			// Opened somewhere without the order details (another browser, or the
			// shop owner using the "check if it is paid" link from the order email).
			placedOrder = { number: info.orderNo, total: info.amount, payment: 'whishpay', items: [] };
			return;
		}
		placedOrder = {
			...mine,
			payment: 'whishpay',
			email: mine.form.email,
			waUrl: whatsappUrl(mine, 'PAID online with Whish Pay')
		};
		if (!mine.completed) {
			// First time we see this order paid: empty the cart and tell the shop.
			cart.clear();
			savePending({ ...mine, completed: true });
			sendEmail(paidEmail(mine))
				.then(() => savePending({ ...mine, completed: true, paidEmailSent: true }))
				.catch(() => {});
		} else if (!mine.paidEmailSent) {
			sendEmail(paidEmail(mine))
				.then(() => savePending({ ...mine, paidEmailSent: true }))
				.catch(() => {});
		}
	}

	// Back to the checkout form with the customer's details filled in again.
	function tryAgain() {
		const pending = loadPending();
		if (pending?.form) form = { ...form, ...pending.form };
		payResult = null;
		errorMsg = '';
		goto('/checkout', { replaceState: true });
	}
</script>

<svelte:head>
	<title>Checkout | Duniaty by Dunia</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<section class="checkout section">
	<div class="container">
		{#if placedOrder}
			<div class="success">
				<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="var(--color-success)" stroke-width="1.5"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
				{#if placedOrder.payment === 'whishpay'}
					<h1>Payment received — thank you!</h1>
					<p class="order-no">Order number: <strong>{placedOrder.number}</strong>{#if placedOrder.email}{' '}— a confirmation email was sent to <strong>{placedOrder.email}</strong>{/if}</p>
				{:else}
					<h1>Thank you! Your order is placed.</h1>
					<p class="order-no">Order number: <strong>{placedOrder.number}</strong> — a confirmation email was sent to <strong>{placedOrder.email}</strong></p>
				{/if}

				{#if placedOrder.items.length > 0}
				<div class="invoice">
					{#each placedOrder.items as item (item.key)}
						<div class="invoice-row">
							<span>{item.qty} × {item.name} <em>({item.size})</em></span>
							<span>${(item.price * item.qty).toFixed(2)}</span>
						</div>
					{/each}
					<div class="invoice-row muted"><span>Subtotal</span><span>${placedOrder.subtotal.toFixed(2)}</span></div>
					<div class="invoice-row muted"><span>Delivery</span><span>${DELIVERY_FEE.toFixed(2)}</span></div>
					<div class="invoice-row grand"><span>Total</span><span>${placedOrder.total.toFixed(2)}</span></div>
				</div>
				{/if}

				{#if placedOrder.payment === 'whishpay'}
					<div class="whish-box">
						<h2>Paid with Whish ✓</h2>
						<p><strong>${placedOrder.total.toFixed(2)}</strong> was received through Whish Pay.{#if placedOrder.items.length > 0}{' '}Your order is now being prepared.{/if}</p>
					</div>
				{:else if placedOrder.payment === 'whish'}
					<div class="whish-box">
						<h2>Complete your payment with Whish</h2>
						{#if WHISH_PAYMENT_LINK}
							<a href={WHISH_PAYMENT_LINK} target="_blank" rel="noopener" class="btn btn-gold whish-pay-btn">
								Pay ${placedOrder.total.toFixed(2)} with Whish
							</a>
							<p class="hint">You'll pay securely inside Whish. Write <strong>{placedOrder.number}</strong> in the note.</p>
							<p class="hint whish-or">— or transfer manually —</p>
						{/if}
						<ol class="whish-steps">
							<li>Open the <a href="https://www.whish.money/" target="_blank" rel="noopener">Whish Money</a> app &rarr; <strong>Send Money</strong></li>
							<li>Send to this number:</li>
						</ol>
						<div class="whish-number">{WHISH_NUMBER}</div>
						<div class="copy-row">
							<button class="copy-btn" onclick={() => copy(WHISH_NUMBER.replace(/\s/g, ''), 'number')}>
								{copied === 'number' ? '✓ Copied' : 'Copy number'}
							</button>
							<button class="copy-btn" onclick={() => copy(placedOrder.total.toFixed(2), 'amount')}>
								{copied === 'amount' ? '✓ Copied' : `Copy amount ($${placedOrder.total.toFixed(2)})`}
							</button>
						</div>
						<ol class="whish-steps" start="3">
							<li>Send <strong>${placedOrder.total.toFixed(2)}</strong> and write <strong>{placedOrder.number}</strong> in the note</li>
						</ol>
						<p class="hint">Your order ships as soon as the payment is received.</p>
					</div>
				{:else}
					<div class="whish-box">
						<h2>Cash on Delivery</h2>
						<p>Please prepare <strong>${placedOrder.total.toFixed(2)}</strong> in cash. You pay when your order arrives.</p>
					</div>
				{/if}

				{#if placedOrder.waUrl}
					<a href={placedOrder.waUrl} target="_blank" rel="noopener" class="btn btn-gold wa-btn">
						📲 Send your order on WhatsApp
					</a>
					<p class="hint">One tap — your order details reach us on WhatsApp so we can confirm immediately.</p>
				{/if}
				<a href="/products" class="btn btn-outline">Continue Shopping</a>
			</div>
		{:else if payResult || data.returning}
			{@const phase = payResult?.phase ?? 'checking'}
			<div class="success">
				{#if phase === 'checking'}
					<div class="spinner" aria-hidden="true"></div>
					<h1>Checking your payment…</h1>
					<p class="hint">Please wait a few seconds while we confirm it with Whish.</p>
				{:else if phase === 'unpaid'}
					<h1>{payResult.status === 'refunded' ? 'This payment was refunded' : 'Payment not completed'}</h1>
					<p class="order-no">Order <strong>{payResult.orderNo}</strong> — ${payResult.amount.toFixed(2)}</p>
					{#if payResult.status === 'refunded'}
						<p class="hint">The amount was returned through Whish.</p>
					{:else if payResult.status === 'unknown'}
						<p class="hint">Whish has not confirmed this payment yet. Please check again in a minute. If money left your Whish account, message us on WhatsApp and we will sort it out.</p>
					{:else}
						<p class="hint">We have not received a payment for this order. You can try again, or choose Cash on Delivery.</p>
					{/if}
					<button type="button" class="btn btn-gold" onclick={tryAgain}>{payResult.restorable ? 'Try again' : 'Back to checkout'}</button>
					<a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener" class="btn btn-outline">Contact us on WhatsApp</a>
				{:else}
					<h1>We could not check your payment</h1>
					<p class="hint">Please check your internet connection and try again. If you already paid, your payment is safe — you can also message us on WhatsApp +961 76 851 555.</p>
					<button type="button" class="btn btn-gold" onclick={() => checkPayment(payResult.id, payResult.token, false)}>Check again</button>
				{/if}
			</div>
		{:else if cart.items.length === 0}
			<div class="success">
				<h1>Your cart is empty</h1>
				<p class="hint">Add some products first, then come back to check out.</p>
				<a href="/products" class="btn btn-gold">Browse Products</a>
			</div>
		{:else}
			<h1 class="page-title">Checkout</h1>

			<div class="checkout-grid">
				<form class="form" onsubmit={placeOrder}>
					<h2>Delivery details</h2>

					<label>
						Full name *
						<input type="text" required bind:value={form.name} placeholder="Your full name" />
					</label>
					<label>
						Phone number *
						<input type="tel" required bind:value={form.phone} placeholder="e.g. 70 123 456" />
					</label>
					<label>
						Email * <span class="label-hint">(your order confirmation is sent here)</span>
						<input type="email" required bind:value={form.email} placeholder="you@example.com" />
					</label>
					<label>
						City / Area *
						<input type="text" required bind:value={form.city} placeholder="e.g. Beirut, Achrafieh" />
					</label>
					<label>
						Full address *
						<textarea required rows="3" bind:value={form.address} placeholder="Street, building, floor, nearest landmark..."></textarea>
					</label>
					<label>
						Location on Google Maps <span class="label-hint">(so the driver finds you exactly)</span>
						<div class="location-row">
							<input type="url" bind:value={form.mapsLink} placeholder="Paste a Google Maps link, or use the button" />
							<button type="button" class="btn btn-outline locate-btn" onclick={shareLocation} disabled={locating}>
								{locating ? 'Locating…' : '📍 Use my location'}
							</button>
						</div>
						{#if form.mapsLink}
							<span class="location-ok">✓ Location attached — <a href={form.mapsLink} target="_blank" rel="noopener">preview on the map</a></span>
						{/if}
					</label>
					<label>
						Notes (optional)
						<textarea rows="2" bind:value={form.notes} placeholder="Anything we should know for the delivery"></textarea>
					</label>

					<h2>Payment method</h2>
					<div class="pay-options">
						<label class="pay-option" class:selected={payment === 'whish'}>
							<input type="radio" name="payment" value="whish" bind:group={payment} />
							<div>
								{#if data.whishPay}
									<strong>Whish Pay</strong>
									<span>Pay securely online — you will be taken to Whish to complete the payment</span>
									{#if data.whishTestMode}
										<span class="test-mode">Test mode — no real money is charged</span>
									{/if}
								{:else}
									<strong>Whish Money</strong>
									<span>Send the total to {WHISH_NUMBER} after placing the order</span>
								{/if}
							</div>
						</label>
						<label class="pay-option" class:selected={payment === 'cod'}>
							<input type="radio" name="payment" value="cod" bind:group={payment} />
							<div>
								<strong>Cash on Delivery</strong>
								<span>Pay in cash when your order arrives</span>
							</div>
						</label>
					</div>

					{#if errorMsg}
						<p class="error">{errorMsg}</p>
					{/if}

					<button type="submit" class="btn btn-gold place-btn" disabled={submitting}>
						{#if submitting}
							{payingOnline ? 'Connecting to Whish…' : 'Placing order…'}
						{:else if payingOnline}
							Pay ${total.toFixed(2)} with Whish
						{:else}
							Place Order — ${total.toFixed(2)}
						{/if}
					</button>
				</form>

				<aside class="summary">
					<h2>Your order</h2>
					{#each cart.items as item (item.key)}
						<div class="sum-row item">
							<img src={item.image} alt={item.name} />
							<div class="sum-info">
								<span class="sum-name">{item.name}</span>
								<span class="sum-size">{item.size} × {item.qty}</span>
							</div>
							<span class="sum-price">${(item.price * item.qty).toFixed(2)}</span>
						</div>
					{/each}
					<div class="sum-row">
						<span>Subtotal</span>
						<span>${subtotal.toFixed(2)}</span>
					</div>
					<div class="sum-row">
						<span>Delivery (all over Lebanon)</span>
						<span>${DELIVERY_FEE.toFixed(2)}</span>
					</div>
					<div class="sum-row total">
						<span>Total</span>
						<span>${total.toFixed(2)}</span>
					</div>
				</aside>
			</div>
		{/if}
	</div>
</section>

<style>
	.page-title {
		font-size: 2.25rem;
		font-weight: 700;
		margin-bottom: 32px;
	}
	.checkout-grid {
		display: grid;
		grid-template-columns: 1.4fr 1fr;
		gap: 40px;
		align-items: flex-start;
	}
	.form {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0; /* lets the form shrink to the screen on phones */
	}
	.form h2, .summary h2 {
		font-size: 1.2rem;
		font-weight: 600;
		margin-bottom: 4px;
	}
	.form h2:not(:first-child) { margin-top: 18px; }
	label {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text);
	}
	input, textarea {
		padding: 10px 14px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-warm-white);
		font-size: 0.95rem;
		font-family: inherit;
		color: var(--color-text);
	}
	input:focus, textarea:focus {
		outline: none;
		border-color: var(--color-gold);
	}
	.pay-options {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.pay-option {
		flex-direction: row;
		align-items: flex-start;
		gap: 12px;
		padding: 14px 16px;
		border: 1.5px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-warm-white);
		cursor: pointer;
		font-weight: 400;
	}
	.pay-option.selected { border-color: var(--color-navy); }
	.pay-option input { margin-top: 3px; }
	.pay-option strong { display: block; font-size: 0.95rem; }
	.pay-option span { font-size: 0.8rem; color: var(--color-text-light); }
	.pay-option .test-mode { display: block; margin-top: 2px; font-weight: 600; color: var(--color-error); }
	.spinner {
		width: 46px;
		height: 46px;
		border: 4px solid var(--color-border);
		border-top-color: var(--color-gold);
		border-radius: 50%;
		animation: spin 0.9s linear infinite;
	}
	@keyframes spin { to { transform: rotate(360deg); } }
	.error {
		color: var(--color-error);
		font-size: 0.9rem;
		background: rgba(200, 60, 40, 0.07);
		padding: 10px 14px;
		border-radius: var(--radius-sm);
	}
	.label-hint {
		font-weight: 400;
		color: var(--color-text-muted);
		font-size: 0.78rem;
	}
	.location-row {
		display: flex;
		gap: 8px;
	}
	.location-row input { flex: 1; min-width: 0; }
	.locate-btn {
		white-space: nowrap;
		font-size: 0.82rem;
		padding: 10px 14px;
	}
	.location-ok {
		font-size: 0.8rem;
		font-weight: 500;
		color: var(--color-success);
	}
	.location-ok a { color: var(--color-success); text-decoration: underline; }

	.invoice {
		width: 100%;
		background: var(--color-warm-white);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		padding: 18px 22px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		text-align: left;
	}
	.invoice-row {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.92rem;
	}
	.invoice-row em { color: var(--color-gold); font-style: normal; font-weight: 600; font-size: 0.8rem; }
	.invoice-row.muted { color: var(--color-text-light); font-size: 0.85rem; }
	.invoice-row.grand {
		border-top: 2px solid var(--color-border);
		padding-top: 8px;
		font-weight: 700;
		color: var(--color-navy);
		font-size: 1rem;
	}
	.whish-steps {
		text-align: left;
		margin: 0 0 4px 18px;
		padding: 0;
		font-size: 0.9rem;
		color: rgba(255,255,255,0.85);
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.whish-steps a { color: var(--color-gold); text-decoration: underline; }
	.wa-btn {
		width: 100%;
		padding: 15px;
		font-size: 1.02rem;
		text-align: center;
	}
	.whish-pay-btn {
		display: block;
		width: 100%;
		padding: 14px;
		font-size: 1rem;
		text-align: center;
		margin-bottom: 10px;
	}
	.whish-or {
		text-align: center;
		margin: 10px 0;
		letter-spacing: 0.05em;
	}
	.copy-row {
		display: flex;
		gap: 10px;
		justify-content: center;
		margin: 4px 0 12px;
		flex-wrap: wrap;
	}
	.copy-btn {
		background: rgba(255,255,255,0.1);
		border: 1px solid rgba(255,255,255,0.3);
		color: #fff;
		padding: 8px 16px;
		border-radius: 999px;
		font-size: 0.82rem;
		cursor: pointer;
		transition: all var(--ease);
	}
	.copy-btn:hover { background: rgba(255,255,255,0.2); }
	.place-btn {
		margin-top: 10px;
		padding: 14px;
		font-size: 1rem;
	}

	.summary {
		background: var(--color-warm-white);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		padding: 24px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		position: sticky;
		top: 90px;
	}
	.sum-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		font-size: 0.9rem;
		color: var(--color-text-light);
	}
	.sum-row.item {
		padding-bottom: 10px;
		border-bottom: 1px solid var(--color-border);
	}
	.sum-row.item img {
		width: 44px;
		height: 44px;
		object-fit: cover;
		border-radius: var(--radius-sm);
	}
	.sum-info { flex: 1; display: flex; flex-direction: column; }
	.sum-name { font-weight: 600; color: var(--color-text); font-size: 0.88rem; }
	.sum-size { font-size: 0.78rem; color: var(--color-gold); font-weight: 600; }
	.sum-price { font-weight: 600; color: var(--color-text); }
	.sum-row.total {
		border-top: 2px solid var(--color-border);
		padding-top: 12px;
		font-size: 1.05rem;
		font-weight: 700;
		color: var(--color-navy);
	}
	.sum-row.total span { color: var(--color-navy); }

	.success {
		max-width: 560px;
		margin: 0 auto;
		text-align: center;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		padding: 40px 0;
	}
	.success h1 { font-size: 1.8rem; font-weight: 700; }
	.order-no { color: var(--color-text-light); }
	.whish-box {
		background: var(--color-navy);
		border-radius: var(--radius-lg);
		padding: 28px 32px;
		color: rgba(255,255,255,0.9);
		width: 100%;
	}
	.whish-box h2 { color: var(--color-gold); font-size: 1.1rem; margin-bottom: 10px; }
	.whish-number {
		font-size: 2rem;
		font-weight: 700;
		color: #fff;
		letter-spacing: 0.08em;
		margin: 12px 0;
		font-variant-numeric: tabular-nums;
	}
	.whish-box .hint { color: rgba(255,255,255,0.65); font-size: 0.85rem; }
	.hint { font-size: 0.9rem; color: var(--color-text-light); }

	@media (max-width: 768px) {
		.checkout-grid { grid-template-columns: 1fr; }
		.summary { position: static; order: -1; }
		.page-title { font-size: 1.8rem; }
	}
	@media (max-width: 480px) {
		/* stack the map-link box and its button so nothing is cut off */
		.location-row { flex-direction: column; }
	}
</style>
