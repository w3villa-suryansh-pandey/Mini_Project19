import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import {
	confirmRazorpayPayment,
	createRazorpayOrder,
	getPricingPlans,
	getUserSubscription,
} from '../../services/api.js'

let razorpayScriptPromise

const currencyFormat = new Intl.NumberFormat('en-IN', {
	style: 'currency',
	currency: 'INR',
	maximumFractionDigits: 2,
})

function formatAmount(amountInPaise) {
	if (amountInPaise === null || amountInPaise === undefined || amountInPaise === '') return '—'
	const amount = Number(amountInPaise)
	if (!Number.isFinite(amount)) return '—'
	return currencyFormat.format(amount / 100)
}

function formatDateTime(value) {
	if (!value) return '—'
	const date = new Date(value)
	if (Number.isNaN(date.getTime())) return '—'
	return date.toLocaleString(undefined, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
	})
}

function loadRazorpay() {
	if (window.Razorpay) return Promise.resolve()
	if (!razorpayScriptPromise) {
		razorpayScriptPromise = new Promise((resolve, reject) => {
			const script = document.createElement('script')
			script.src = 'https://checkout.razorpay.com/v1/checkout.js'
			script.onload = () => {
				if (window.Razorpay) resolve()
				else {
					script.remove()
					reject(new Error('Razorpay Checkout could not be loaded.'))
				}
			}
			script.onerror = () => {
				script.remove()
				reject(new Error('Razorpay Checkout could not be loaded.'))
			}
			document.body.appendChild(script)
		}).catch((error) => {
			razorpayScriptPromise = null
			throw error
		})
	}
	return razorpayScriptPromise
}

function Payment() {
	const pendingPaymentRef = useRef(null)
	const [preparedCheckout, setPreparedCheckout] = useState(null)
	const [paymentReceipt, setPaymentReceipt] = useState(null)
	const searchParams = new URLSearchParams(window.location.search)
	const selectedPlanId = searchParams.get('plan')
	const [plans, setPlans] = useState([])
	const [subscription, setSubscription] = useState(null)
	const [isLoading, setIsLoading] = useState(true)
	const [isPlansLoading, setIsPlansLoading] = useState(true)
	const [isStartingCheckout, setIsStartingCheckout] = useState(false)
	const [isPaymentPending, setIsPaymentPending] = useState(false)
	const [isRazorpayTestMode, setIsRazorpayTestMode] = useState(false)
	const [notice, setNotice] = useState('')
	const selectedPlan = plans.find((plan) => plan.id === selectedPlanId)
	const selectedPrice = selectedPlan ? `₹${Number(selectedPlan.priceRupees).toLocaleString('en-IN')}` : ''
	const selectedDuration = selectedPlan
		? `${selectedPlan.durationValue} ${selectedPlan.durationUnit}${selectedPlan.durationValue === 1 ? '' : 's'}`
		: ''
	const isUpgradeBlocked = Boolean(subscription?.active && selectedPlan && Number(selectedPlan.priceRupees) * 100 <= subscription.amountInPaise)

	useEffect(() => {
		let isCurrent = true
		getPricingPlans()
			.then(({ plans: availablePlans }) => {
				if (isCurrent) setPlans(availablePlans)
			})
			.catch((error) => {
				if (isCurrent) setNotice(error.message)
			})
			.finally(() => {
				if (isCurrent) setIsPlansLoading(false)
			})

		return () => { isCurrent = false }
	}, [])

	useEffect(() => {
		let isCurrent = true
		getUserSubscription()
			.then(({ subscription: currentSubscription }) => {
				if (isCurrent) setSubscription(currentSubscription)
			})
			.catch((error) => {
				if (isCurrent) setNotice(error.message)
			})
			.finally(() => {
				if (isCurrent) setIsLoading(false)
			})

		return () => { isCurrent = false }
	}, [])

	async function startCheckout() {
		if (!selectedPlan) return
		setIsStartingCheckout(true)
		setNotice('')
		try {
			const checkout = await createRazorpayOrder(selectedPlan.id)
			if (checkout.keyId.startsWith('rzp_test_')) {
				setPreparedCheckout(checkout)
				setIsRazorpayTestMode(true)
				setIsStartingCheckout(false)
				return
			}
			await openCheckout(checkout)
		} catch (error) {
			setPreparedCheckout(null)
			setIsRazorpayTestMode(false)
			setNotice(error.message)
			setIsStartingCheckout(false)
		}
	}

	async function openCheckout(checkout) {
		setIsStartingCheckout(true)
		setNotice('')
		try {
			setPreparedCheckout(null)
			await loadRazorpay()
			const razorpay = new window.Razorpay({
				key: checkout.keyId,
				order_id: checkout.order.id,
				amount: checkout.order.amount,
				currency: checkout.order.currency,
				name: 'ScanIt',
				description: checkout.description,
				prefill: { email: checkout.email },
				handler: (paymentDetails) => {
					pendingPaymentRef.current = paymentDetails
					setIsPaymentPending(true)
					confirmPayment(paymentDetails)
				},
				modal: {
					ondismiss: () => {
						setIsStartingCheckout(false)
						setPreparedCheckout(null)
						setIsRazorpayTestMode(false)
					},
				},
			})
			razorpay.on('payment.failed', (event) => {
				setNotice(event.error?.description || 'Razorpay could not complete the payment.')
				setIsStartingCheckout(false)
			})
			razorpay.open()
		} catch (error) {
			setPreparedCheckout(null)
			setIsRazorpayTestMode(false)
			setNotice(error.message)
			setIsStartingCheckout(false)
		}
	}

	async function confirmPayment(paymentDetails) {
		setIsStartingCheckout(true)
		setNotice('Confirming your payment…')
		try {
			let result
			for (let attempt = 0; attempt < 6; attempt += 1) {
				result = await confirmRazorpayPayment(paymentDetails)
				setSubscription(result.subscription)
				if (!result.pending) {
					pendingPaymentRef.current = null
					setIsPaymentPending(false)
					setIsRazorpayTestMode(false)
					if (result.subscription.active) {
						setPaymentReceipt({
							planName: result.subscription.planName || selectedPlan?.name || 'Your plan',
							amountInPaise: result.payment?.amountInPaise ?? result.subscription.amountInPaise,
							paymentId: result.payment?.id || '',
							startsAt: result.subscription.startsAt,
							expiresAt: result.subscription.expiresAt,
						})
					} else {
						setPaymentReceipt(null)
					}
					setNotice(result.subscription.active
						? 'Payment confirmed. Your PDF editing pass is active.'
						: 'Payment was confirmed, but no active pass was returned. Refresh your subscription status or contact support.')
					return
				}
				if (attempt < 5) await new Promise((resolve) => window.setTimeout(resolve, 1500))
			}
			pendingPaymentRef.current = paymentDetails
			setIsPaymentPending(true)
			setNotice('Razorpay received your payment, but capture is still pending. Check again in a moment; you do not need to pay again.')
		} catch (error) {
			pendingPaymentRef.current = paymentDetails
			setIsPaymentPending(true)
			setNotice(`${error.message} Your payment details are kept here so you can check again without starting another checkout.`)
		} finally {
			setIsStartingCheckout(false)
		}
	}

	function checkPaymentStatus() {
		if (pendingPaymentRef.current && !isStartingCheckout) {
			confirmPayment(pendingPaymentRef.current)
		}
	}

	const formattedExpiry = subscription?.expiresAt
		? formatDateTime(subscription.expiresAt)
		: ''
	const formattedActivation = subscription?.startsAt
		? formatDateTime(subscription.startsAt)
		: ''

	return (
		<main className="dashboard-layout">
			<section className="dashboard-content">
				<div className="dashboard-main">
					<div className="dashboard-welcome">
						<p className="dashboard-eyebrow">WORKSPACE</p>
						<h1>Subscription</h1>
						<p>Purchase a pass to unlock edited PDF downloads.</p>
					</div>
					{notice && <p className="payment-notice" role="status">{notice}</p>}
					{paymentReceipt && (
						<section className="payment-verified-slip" aria-labelledby="payment-verified-title" aria-live="polite">
							<header className="payment-verified-head">
								<span className="payment-verified-mark" aria-hidden="true">✓</span>
								<div className="payment-verified-copy">
									<p className="payment-verified-eyebrow">PAYMENT VERIFIED</p>
									<h2 id="payment-verified-title">{paymentReceipt.planName} activated</h2>
									<p>Razorpay verified your payment and your plan is now active.</p>
								</div>
								<span className="payment-verified-status">ACTIVE</span>
							</header>
							<dl className="payment-verified-details">
								<div>
									<dt>Plan</dt>
									<dd>{paymentReceipt.planName}</dd>
								</div>
								<div>
									<dt>Amount paid</dt>
									<dd>{formatAmount(paymentReceipt.amountInPaise)}</dd>
								</div>
								<div>
									<dt>Payment reference</dt>
									<dd>{paymentReceipt.paymentId || 'Verified by Razorpay'}</dd>
								</div>
								<div>
									<dt>Activated at</dt>
									<dd>{formatDateTime(paymentReceipt.startsAt)}</dd>
								</div>
								<div>
									<dt>Deactivates at</dt>
									<dd>{formatDateTime(paymentReceipt.expiresAt)}</dd>
								</div>
							</dl>
							<div className="payment-verified-footer">
								<p>Your plan remains active until the deactivation time shown above. Keep this confirmation for your records.</p>
								<Link to="/dashboard">Go to dashboard <span aria-hidden="true">→</span></Link>
							</div>
						</section>
					)}
					{!paymentReceipt && subscription?.active && (
						<section className="workspace-notice subscription-active-notice" aria-labelledby="subscription-active-title">
							<span className="subscription-active-mark" aria-hidden="true">✓</span>
							<div>
								<h2 id="subscription-active-title">PDF editing pass active</h2>
								<p>{subscription.planName || subscription.planId} · Access ends {formattedExpiry}</p>
								<dl className="subscription-active-dates">
									<div>
										<dt>Activated</dt>
										<dd>{formattedActivation}</dd>
									</div>
									<div>
										<dt>Deactivates</dt>
										<dd>{formattedExpiry}</dd>
									</div>
								</dl>
							</div>
						</section>
					)}
					<section className="workspace-notice payment-plan-notice" aria-labelledby="payment-notice-title">
						<span className="workspace-notice-mark" aria-hidden="true">₹</span>
						<div>
							<h2 id="payment-notice-title">{selectedPlan ? 'Review your pass' : 'Choose a pass'}</h2>
							{selectedPlan
								? <p className="payment-selected-plan">{selectedPlan.name} · {selectedPrice} · {selectedDuration}</p>
								: <p>{isPlansLoading ? 'Loading available plans…' : 'Select a plan to continue to secure Razorpay checkout.'}</p>}
						</div>
						{selectedPlan
							? <button className="payment-checkout-button" type="button" onClick={isPaymentPending ? checkPaymentStatus : preparedCheckout ? () => openCheckout(preparedCheckout) : startCheckout} disabled={isLoading || isStartingCheckout || isUpgradeBlocked}>
								{isStartingCheckout ? (isPaymentPending ? 'Checking payment…' : 'Opening checkout…') : isPaymentPending ? 'Check payment status' : isUpgradeBlocked ? 'Choose a higher plan' : preparedCheckout ? 'Open test checkout' : `Pay ${selectedPrice}`}
							</button>
							: <Link to="/pricing">View passes <span aria-hidden="true">→</span></Link>}
					</section>
					{isUpgradeBlocked && <p className="payment-notice" role="status">Your {subscription.planName || 'current'} pass is active. Choose a plan with a higher price to upgrade.</p>}
					{isRazorpayTestMode && (
						<section className="workspace-notice payment-test-card" aria-labelledby="payment-test-card-title">
							<div>
								<h2 id="payment-test-card-title">Razorpay test card</h2>
								<p>Use these details in the checkout popup: card number <strong>4100 2800 0000 1007</strong>, CVV <strong>123</strong>, expiry <strong>12/26</strong>.</p>
								<p>This card works only with Razorpay test mode.</p>
							</div>
						</section>
					)}
					<p className="subscription-expiry-note">Access is activated only after Razorpay verifies successful payment. {subscription?.active ? `Your current pass is valid until ${formattedExpiry}.` : ''}</p>
				</div>
			</section>
		</main>
	)
}

export default Payment
