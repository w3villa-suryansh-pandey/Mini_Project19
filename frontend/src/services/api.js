import { clearPdfEditorSessionId } from './pdfEditorSession.js'

const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://mini-project19.onrender.com'
const USER_SESSION_CACHE_KEY = 'w3villa-user-session-verified'
const ADMIN_SESSION_CACHE_KEY = 'w3villa-admin-session-verified'
const USER_SUBSCRIPTION_CACHE_KEY = 'w3villa-user-subscription'
const CURRENT_USER_CACHE_KEY = 'w3villa-current-user'
const USER_HEADER_CACHE_KEY = 'w3villa-user-header'
const pendingGetRequests = new Map()

export function cacheUserSession(user, subscription) {
	try {
		if (user?.role === 'user') {
			window.sessionStorage.setItem(USER_SESSION_CACHE_KEY, 'true')
			window.sessionStorage.removeItem(ADMIN_SESSION_CACHE_KEY)
			window.sessionStorage.setItem(CURRENT_USER_CACHE_KEY, JSON.stringify(user))
			if (subscription) {
				cacheUserSubscription(subscription)
			} else {
				window.sessionStorage.removeItem(USER_SUBSCRIPTION_CACHE_KEY)
			}
		} else if (user?.role === 'admin') {
			window.sessionStorage.setItem(ADMIN_SESSION_CACHE_KEY, 'true')
			window.sessionStorage.removeItem(USER_SESSION_CACHE_KEY)
			window.sessionStorage.setItem(CURRENT_USER_CACHE_KEY, JSON.stringify(user))
			window.sessionStorage.removeItem(USER_SUBSCRIPTION_CACHE_KEY)
			clearPdfEditorSessionId()
		} else {
			clearCachedUserSession()
		}
	} catch {
		// Session storage may be unavailable; protected routes will verify normally.
	}
}

function cacheUserSubscription(subscription) {
	try {
		window.sessionStorage.setItem(USER_SUBSCRIPTION_CACHE_KEY, JSON.stringify(subscription))
	} catch {
		// Session storage may be unavailable; subscription access will be fetched when needed.
	}
}

function getCachedUserSubscription() {
	try {
		const cachedSubscription = window.sessionStorage.getItem(USER_SUBSCRIPTION_CACHE_KEY)
		return cachedSubscription ? JSON.parse(cachedSubscription) : null
	} catch {
		return null
	}
}

export function hasCachedUserSession() {
	try {
		return window.sessionStorage.getItem(USER_SESSION_CACHE_KEY) === 'true'
	} catch {
		return false
	}
}

export function hasCachedAdminSession() {
	try {
		return window.sessionStorage.getItem(ADMIN_SESSION_CACHE_KEY) === 'true'
	} catch {
		return false
	}
}

export function getCachedCurrentUser() {
	if (!hasCachedUserSession() && !hasCachedAdminSession()) return null
	try {
		const cachedUser = window.sessionStorage.getItem(CURRENT_USER_CACHE_KEY)
		return cachedUser ? JSON.parse(cachedUser) : null
	} catch {
		return null
	}
}

export function cacheAdminSession(user) {
	try {
		window.sessionStorage.setItem(ADMIN_SESSION_CACHE_KEY, 'true')
		if (user) window.sessionStorage.setItem(CURRENT_USER_CACHE_KEY, JSON.stringify(user))
	} catch {
		// Session storage may be unavailable; protected routes will verify normally.
	}
}

export function clearCachedAdminSession() {
	try {
		window.sessionStorage.removeItem(ADMIN_SESSION_CACHE_KEY)
		window.sessionStorage.removeItem(CURRENT_USER_CACHE_KEY)
	} catch {
		// Session storage may be unavailable.
	}
}

export function clearCachedUserSession() {
	try {
		window.sessionStorage.removeItem(USER_SESSION_CACHE_KEY)
		window.sessionStorage.removeItem(ADMIN_SESSION_CACHE_KEY)
		window.sessionStorage.removeItem(USER_SUBSCRIPTION_CACHE_KEY)
		window.sessionStorage.removeItem(CURRENT_USER_CACHE_KEY)
		window.sessionStorage.removeItem(USER_HEADER_CACHE_KEY)
		clearPdfEditorSessionId()
	} catch {
		// Session storage may be unavailable.
	}
}

function cacheUserHeader(profile) {
	const user = {
		name: profile.name || '',
		email: profile.email || '',
		profilePicture: profile.profilePicture || '',
	}
	try {
		window.sessionStorage.setItem(USER_HEADER_CACHE_KEY, JSON.stringify(user))
	} catch {
		// Session storage may be unavailable; the current page can still use the fetched profile.
	}
	return user
}

function getCachedUserHeader() {
	try {
		const cachedUser = window.sessionStorage.getItem(USER_HEADER_CACHE_KEY)
		return cachedUser ? JSON.parse(cachedUser) : null
	} catch {
		return null
	}
}

async function performRequest(path, options = {}) {
	let response
	try {
		response = await fetch(`${API_BASE_URL}${path}`, {
			credentials: 'include',
			...options,
			headers: {
				...(options.body ? { 'Content-Type': 'application/json' } : {}),
				...options.headers,
			},
		})
	} catch (cause) {
		if (cause.name === 'AbortError') throw cause
		let apiOrigin = API_BASE_URL
		try {
			apiOrigin = new URL(API_BASE_URL, window.location.origin).origin
		} catch {
			// Keep the configured API URL in the message if it is malformed.
		}
		throw new Error(`Could not reach the API at ${apiOrigin}. Check that the backend is running and reachable.`, { cause })
	}
	const result = await response.json().catch(() => ({}))

	if (!response.ok) {
		if (response.status === 401) clearCachedUserSession()
		const error = new Error(result.error?.message || `The API request failed (HTTP ${response.status}).`)
		error.code = result.error?.code
		error.status = response.status
		error.warnings = result.warnings || []
		throw error
	}

	return result
}

function request(path, options = {}) {
	const method = (options.method || 'GET').toUpperCase()
	if (method !== 'GET') return performRequest(path, options)

	const pendingRequest = pendingGetRequests.get(path)
	if (pendingRequest) return pendingRequest

	const nextRequest = performRequest(path, options)
	pendingGetRequests.set(path, nextRequest)
	const clearPendingRequest = () => {
		if (pendingGetRequests.get(path) === nextRequest) pendingGetRequests.delete(path)
	}
	nextRequest.then(clearPendingRequest, clearPendingRequest)
	return nextRequest
}

export function signUp(credentials) {
	return request('/api/auth/signup', {
		method: 'POST',
		body: JSON.stringify(credentials),
	}).then((result) => {
		clearCachedUserSession()
		return result
	})
}

export function signIn(credentials) {
	return request('/api/auth/login', {
		method: 'POST',
		body: JSON.stringify(credentials),
	}).then((result) => {
		try {
			window.sessionStorage.removeItem(USER_HEADER_CACHE_KEY)
		} catch {
			// Session storage may be unavailable.
		}
		cacheUserSession(result.user, result.subscription)
		return result
	})
}

export function verifyEmail(token) {
	return request('/api/auth/verify-email', {
		method: 'POST',
		body: JSON.stringify({ token }),
	})
}

export function resendVerification(email) {
	return request('/api/auth/resend-verification', {
		method: 'POST',
		body: JSON.stringify({ email }),
	})
}
// Send password reset email
export function forgotPassword(email) {
  return request('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

// Reset password using email token
export function resetPassword(token, password) {
  return request('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  })
}

export function signOut() {
	return request('/api/auth/logout', { method: 'POST' }).finally(clearCachedUserSession)
}

export function startGoogleLogin() {
	window.location.assign(`${API_BASE_URL}/api/auth/google`)
}

export function startGoogleLink() {
	window.location.assign(`${API_BASE_URL}/api/auth/google/link`)
}

export function startFacebookLogin() {
	window.location.assign(`${API_BASE_URL}/api/auth/facebook`)
}

export function startFacebookLink() {
	window.location.assign(`${API_BASE_URL}/api/auth/facebook/link`)
}

export function getAdminUsers() {
	return request('/api/admin/users')
}

export function getAdminUserDetails(userId) {
	return request(`/api/admin/users/${encodeURIComponent(userId)}`)
}

export function setAdminUserActive(userId, isActive) {
	return request(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
		method: 'PATCH',
		body: JSON.stringify({ isActive }),
	})
}

export function deleteAdminUser(userId) {
	return request(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' })
}

export function getAdminActiveSubscriberCount() {
	return request('/api/admin/subscriptions/active-count')
}

export function getAdminReport(period = 'month') {
	return request(`/api/admin/reports?period=${encodeURIComponent(period)}`)
}

export function getPricingPlans() {
	return request('/api/plans')
}

export function getAdminPlans() {
	return request('/api/admin/plans')
}

export function createAdminPlan(plan) {
	return request('/api/admin/plans', {
		method: 'POST',
		body: JSON.stringify(plan),
	})
}

export function updateAdminPlan(planId, plan) {
	return request(`/api/admin/plans/${encodeURIComponent(planId)}`, {
		method: 'PATCH',
		body: JSON.stringify(plan),
	})
}

export function reorderAdminPlans(planIds) {
	return request('/api/admin/plans/order', {
		method: 'PATCH',
		body: JSON.stringify({ planIds }),
	})
}

export function deleteAdminPlan(planId) {
	return request(`/api/admin/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' })
}

export function getSubscriptionExpiryJob() {
	return request('/api/admin/cronjobs/subscription-expiry')
}

export function createSubscriptionExpiryJob() {
	return request('/api/admin/cronjobs/subscription-expiry', { method: 'POST' })
}

export function deleteSubscriptionExpiryJob() {
	return request('/api/admin/cronjobs/subscription-expiry', { method: 'DELETE' })
}

export function setSubscriptionExpiryJobEnabled(enabled) {
	return request('/api/admin/cronjobs/subscription-expiry', {
		method: 'PATCH',
		body: JSON.stringify({ enabled }),
	})
}

export function runSubscriptionExpiryJob() {
	return request('/api/admin/cronjobs/subscription-expiry/run', { method: 'POST' })
}

export function getUserProfile() {
	return request('/api/users/profile')
}

export function getUserHeader() {
	const cachedUser = getCachedUserHeader()
	if (cachedUser) return Promise.resolve({ user: cachedUser })
	return getUserProfile().then(({ profile }) => ({ user: cacheUserHeader(profile) }))
}

export function getCurrentUser() {
	const cachedUser = getCachedCurrentUser()
	if (cachedUser && Object.hasOwn(cachedUser, 'profilePicture')) {
		return Promise.resolve({ user: cachedUser, subscription: getCachedUserSubscription() })
	}
	return request('/api/auth/me')
		.then((result) => {
			if (result.user?.role === 'admin') {
				cacheAdminSession(result.user)
			} else {
				cacheUserSession(result.user, result.subscription)
			}
			return result
		})
}

export function getAdminProfile() {
	return request('/api/admin/profile')
}

export function updateAdminProfile(profile) {
	return request('/api/admin/profile', {
		method: 'PATCH',
		body: JSON.stringify(profile),
	})
}

export function updateUserProfile(profile) {
	return request('/api/users/profile', {
		method: 'PATCH',
		body: JSON.stringify(profile),
	}).then((result) => {
		const cachedUser = getCachedCurrentUser()
		if (cachedUser?.role === 'user') {
			cacheUserSession({
				...cachedUser,
				name: result.profile.name,
				profilePicture: result.profile.profilePicture,
			}, getCachedUserSubscription())
		}
		cacheUserHeader(result.profile)
		window.dispatchEvent(new CustomEvent('scanit:user-profile-updated', {
			detail: { profilePicture: result.profile.profilePicture },
		}))
		return result
	})
}

export function getUserSubscription({ refresh = false } = {}) {
	const cachedSubscription = getCachedUserSubscription()
	if (!refresh && cachedSubscription) return Promise.resolve({ subscription: cachedSubscription })

	return request('/api/payments/subscription').then((result) => {
		cacheUserSubscription(result.subscription)
		return result
	})
}

export function uploadPdfEditorDocument(file) {
	return request(`/api/pdf-editor/documents?name=${encodeURIComponent(file.name)}`, {
		method: 'POST',
		body: file,
		headers: { 'Content-Type': 'application/pdf' },
	})
}

export function getPdfEditorDocument(documentId) {
	return request(`/api/pdf-editor/documents/${encodeURIComponent(documentId)}`)
}

export function getPdfEditorText(documentId) {
	return request(`/api/pdf-editor/documents/${encodeURIComponent(documentId)}/text`)
}

export function previewPdfEditorChanges(documentId, operations) {
	return request(`/api/pdf-editor/documents/${encodeURIComponent(documentId)}/preview`, {
		method: 'POST',
		body: JSON.stringify(operations),
	})
}

export function applyPdfEditorChanges(documentId, operations) {
	return request(`/api/pdf-editor/documents/${encodeURIComponent(documentId)}/edits`, {
		method: 'POST',
		body: JSON.stringify(operations),
	})
}

export function getPdfEditorVersions(documentId) {
	return request(`/api/pdf-editor/documents/${encodeURIComponent(documentId)}/versions`)
}

export function restorePdfEditorVersion(documentId, version) {
	return request(`/api/pdf-editor/documents/${encodeURIComponent(documentId)}/versions/${version}/restore`, {
		method: 'POST',
	})
}

export async function downloadPdfEditorVersion(documentId, version) {
	const versionQuery = version === undefined ? '' : `?version=${encodeURIComponent(version)}`
	const response = await fetch(`${API_BASE_URL}/api/pdf-editor/documents/${encodeURIComponent(documentId)}/download${versionQuery}`, {
		credentials: 'include',
	})
	if (!response.ok) {
		const result = await response.json().catch(() => ({}))
		const error = new Error(result.error?.message || `The PDF download failed (HTTP ${response.status}).`)
		error.status = response.status
		error.code = result.error?.code
		throw error
	}
	return response.blob()
}

export function createRazorpayOrder(planId) {
	return request('/api/payments/checkout', {
		method: 'POST',
		body: JSON.stringify({ planId }),
	})
}

export function confirmRazorpayPayment(paymentDetails) {
	return request('/api/payments/confirm', {
		method: 'POST',
		body: JSON.stringify(paymentDetails),
	}).then((result) => {
		cacheUserSubscription(result.subscription)
		return result
	})
}

export function downloadUserProfile() {
	return fetch(`${API_BASE_URL}/api/users/profile/download`, {
		credentials: 'include',
	}).then(async (response) => {
		if (!response.ok) {
			const result = await response.json().catch(() => ({}))
			throw new Error(result.error?.message || 'The profile could not be downloaded.')
		}
		return response.blob()
	})
}
