import { useEffect, useLayoutEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import logo from '../assets/logo.png'
import { applyTheme } from '../services/theme.js'
import {
	cacheAdminSession,
	cacheUserSession,
	clearCachedAdminSession,
	clearCachedUserSession,
	hasCachedAdminSession,
	hasCachedUserSession,
} from '../services/api.js'

const API_URL = import.meta.env.VITE_API_URL || 'https://mini-project19.onrender.com'

function ProtectedRoute({ children, requiredRole = 'admin' }) {
	const [accessState, setAccessState] = useState(() => (
		(requiredRole === 'user' && hasCachedUserSession())
		|| (requiredRole === 'admin' && hasCachedAdminSession())
			? 'allowed'
			: 'checking'
	))

	useLayoutEffect(() => {
		if (accessState === 'allowed') applyTheme('dark')
	}, [accessState])

	useEffect(() => {
		const controller = new AbortController()
		if ((requiredRole === 'user' && hasCachedUserSession())
			|| (requiredRole === 'admin' && hasCachedAdminSession())) {
			return () => controller.abort()
		}

		const endpoint = '/api/auth/me'

		fetch(`${API_URL}${endpoint}`, {
			credentials: 'include',
			signal: controller.signal,
		})
			.then(async (response) => {
				if (response.status === 401) {
					clearCachedUserSession()
					setAccessState('unauthenticated')
				} else if (response.status === 403) {
					clearCachedAdminSession()
					setAccessState('forbidden')
				} else if (response.ok) {
					const { user, subscription } = await response.json()
					if (user?.role === 'admin') cacheAdminSession(user)
					else if (user?.role === 'user') cacheUserSession(user, subscription)
					setAccessState(user?.role === requiredRole ? 'allowed' : 'forbidden')
				} else {
					setAccessState('unavailable')
				}
			})
			.catch((error) => {
				if (error.name !== 'AbortError') {
					setAccessState('unavailable')
				}
			})

		return () => controller.abort()
	}, [requiredRole])

	if (accessState === 'allowed') {
		return children
	}

	const roleLabel = requiredRole === 'admin' ? 'admin' : 'user'
	const title = accessState === 'checking'
		? `Checking ${roleLabel} access`
		: accessState === 'forbidden'
			? `${requiredRole === 'admin' ? 'Admin' : 'User'} access required`
			: accessState === 'unavailable'
				? `${requiredRole === 'admin' ? 'Admin' : 'Account'} service unavailable`
				: 'Sign in required'
	const message = accessState === 'checking'
		? 'Verifying your account permissions.'
		: accessState === 'forbidden'
			? 'This account does not have permission to open the admin panel.'
			: accessState === 'unavailable'
				? `Could not verify ${roleLabel} access. Try again when the API is available.`
				: `Sign in with an ${roleLabel} account to continue.`

	return (
		<main className="admin-access-page">
			<section className="admin-access-message" aria-live="polite">
				<div className="access-wordmark">
					<img className="admin-access-mark" src={logo} alt="" />
					<span>19</span>
				</div>
				<p className="admin-eyebrow"><em className="scanit-wordmark">ScanIt</em> {requiredRole.toUpperCase()}</p>
				<h1>{title}</h1>
				<p>{message}</p>
				{accessState !== 'checking' && <Link to="/">Return to sign in</Link>}
			</section>
		</main>
	)
}

export default ProtectedRoute
