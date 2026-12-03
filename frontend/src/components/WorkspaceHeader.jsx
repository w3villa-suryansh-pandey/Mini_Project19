import { memo, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { getUserHeader, signOut } from '../services/api.js'
import { applyTheme } from '../services/theme.js'
import logo from '../assets/logo.png'

const features = [
	{ label: 'PDF Editor', href: '/editor', icon: 'editor', description: 'Edit and sign PDF documents' },
	{ label: 'Presentation', href: '/presentation', icon: 'presentation', description: 'Create and edit slide decks' },
	{ label: 'Writing Pad', href: '/writing-pad', icon: 'writing-pad', description: 'Draft and format documents' },
	{ label: 'Image Tools', href: '/image-tools', icon: 'image', description: 'Work with image files' },
	{ label: 'Converter', href: '/converter', icon: 'converter', description: 'Convert files between formats' },
	{ label: 'Compressor', href: '/compressor', icon: 'compressor', description: 'Reduce file sizes' },
]

function FeatureIcon({ name }) {
	const paths = {
		editor: <><path d="M13 5 19 11M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" /><path d="M12 20h8" /></>,
		presentation: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21l4-4 4 4M12 17v4M7 9h4m-4 4h10m-3-4h3" /></>,
		'writing-pad': <><path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5" /><path d="m17 16 3 3" /></>,
		image: <><rect x="4" y="5" width="16" height="14" rx="2" /><circle cx="9" cy="10" r="2.2" /><path d="M20 15l-4.2-4.2a1.6 1.6 0 0 0-2.2 0L9 16l-1.8-1.8a1.6 1.6 0 0 0-2.2 0L4 16" /></>,
		converter: <><path d="M4 7h15l-3-3m4 13H5l3 3M4 7l3-3m13 13-3 3" /></>,
		compressor: <><path d="M12 3v12m0-12L8 7m4-4 4 4M5 14v6h14v-6M9 17h6" /></>,
	}
	return <svg className="scanit-feature-icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

function FeatureNavTrigger({ featuresOpen, featureButtonRef, onClick }) {
	const { pathname } = useLocation()
	const isActive = features.some((item) => pathname === item.href)

	return (
		<button ref={featureButtonRef} className={`scanit-nav-link scanit-nav-trigger${isActive ? ' active' : ''}`} type="button" aria-haspopup="true" aria-expanded={featuresOpen} aria-controls="scanit-features-menu" onClick={onClick}>
			Features <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3 3.5-3" /></svg>
		</button>
	)
}

function WorkspaceHeader() {
	const headerRef = useRef(null)
	const featureButtonRef = useRef(null)
	const [featuresOpen, setFeaturesOpen] = useState(false)
	const [accountOpen, setAccountOpen] = useState(false)
	const [mobileOpen, setMobileOpen] = useState(false)
	const [user, setUser] = useState(null)

	useEffect(() => {
		let current = true
		getUserHeader().then(({ user: currentUser }) => { if (current) setUser(currentUser) }).catch(() => { if (current) setUser(null) })
		return () => { current = false }
	}, [])

	useEffect(() => {
		function handleProfileUpdate(event) {
			setUser((currentUser) => currentUser
				? { ...currentUser, profilePicture: event.detail.profilePicture }
				: currentUser)
		}
		window.addEventListener('scanit:user-profile-updated', handleProfileUpdate)
		return () => window.removeEventListener('scanit:user-profile-updated', handleProfileUpdate)
	}, [])

	useEffect(() => {
		function handlePointerDown(event) {
			if (!headerRef.current?.contains(event.target)) {
				setFeaturesOpen(false)
				setAccountOpen(false)
			}
		}
		function handleKeyDown(event) {
			if (event.key === 'Escape') {
				setFeaturesOpen(false)
				setAccountOpen(false)
				setMobileOpen(false)
				featureButtonRef.current?.focus()
			}
		}
		document.addEventListener('pointerdown', handlePointerDown)
		document.addEventListener('keydown', handleKeyDown)
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown)
			document.removeEventListener('keydown', handleKeyDown)
		}
	}, [])

	function closeMenus() {
		setFeaturesOpen(false)
		setAccountOpen(false)
		setMobileOpen(false)
	}

	async function handleSignOut() {
		await signOut().catch(() => undefined)
		try {
			for (const key of Object.keys(window.sessionStorage)) {
				if (key.startsWith('scanit-workspace-home-seen-')) window.sessionStorage.removeItem(key)
			}
		} catch { /* storage may be disabled */ }
		applyTheme('light')
		window.location.assign('/')
	}

	function scrollToPageTop() {
		const page = headerRef.current?.closest('.dashboard-layout')
		page?.scrollIntoView({ behavior: 'smooth', block: 'start' })
		document.scrollingElement?.scrollTo({ top: 0, behavior: 'smooth' })
		window.scrollTo({ top: 0, behavior: 'smooth' })
	}

	const initial = (user?.name || user?.email || 'S').trim().charAt(0).toUpperCase()

	return (
		<header className="scanit-topnav" ref={headerRef}>
			<div className="scanit-topnav-inner">
				<button className="scanit-topnav-brand" type="button" aria-label="Scroll to top of page" onClick={scrollToPageTop}>
					<img src={logo} alt="" />
					<span className="scanit-wordmark">ScanIt</span>
				</button>
				<button className="scanit-mobile-toggle" type="button" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileOpen} onClick={() => setMobileOpen((open) => !open)}>
					<span /><span /><span />
				</button>
				<nav className={`scanit-primary-nav${mobileOpen ? ' is-open' : ''}`} aria-label="Main navigation">
					<NavLink to="/home" className={({ isActive }) => `scanit-nav-link${isActive ? ' active' : ''}`} onClick={closeMenus}>Home</NavLink>
					<NavLink to="/dashboard" className={({ isActive }) => `scanit-nav-link${isActive ? ' active' : ''}`} onClick={closeMenus}>Dashboard</NavLink>
					<div className={`scanit-nav-dropdown-wrap${featuresOpen ? ' is-open' : ''}`} onMouseEnter={() => setFeaturesOpen(true)} onMouseLeave={() => setFeaturesOpen(false)}>
						<FeatureNavTrigger featuresOpen={featuresOpen} featureButtonRef={featureButtonRef} onClick={() => setFeaturesOpen((open) => !open)} />
						<div id="scanit-features-menu" className="scanit-features-menu" aria-hidden={!featuresOpen}>
							<div className="scanit-features-menu-heading"><span>WORKSPACE TOOLS</span><small>Everything you need to work with files</small></div>
							<div className="scanit-features-grid">{features.map((feature) => <NavLink key={feature.href} to={feature.href} className={({ isActive }) => `scanit-feature-link${isActive ? ' active' : ''}`} tabIndex={featuresOpen ? 0 : -1} onClick={closeMenus}><span className="scanit-feature-icon-wrap"><FeatureIcon name={feature.icon} /></span><span><b>{feature.label}</b><small>{feature.description}</small></span></NavLink>)}</div>
						</div>
					</div>
					<NavLink to="/pricing" className={({ isActive }) => `scanit-nav-link${isActive ? ' active' : ''}`} onClick={closeMenus}>Plans</NavLink>
				</nav>
				<div className="scanit-topnav-actions">
					<div className={`scanit-account-wrap${accountOpen ? ' is-open' : ''}`}>
						<button className="scanit-account-trigger" type="button" aria-haspopup="true" aria-expanded={accountOpen} aria-controls="scanit-account-menu" onClick={() => setAccountOpen((open) => !open)}>
							<span className="scanit-account-avatar" aria-hidden="true">{user?.profilePicture ? <img src={user.profilePicture} alt="" /> : user ? initial : <svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.3 3.1-5 7-5s6.3 1.7 7 5" /></svg>}</span><span className="scanit-account-label">{user?.name?.split(' ')[0] || 'Account'}</span><svg className="scanit-account-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3 3.5-3" /></svg>
						</button>
						<div id="scanit-account-menu" className="scanit-account-menu" aria-hidden={!accountOpen}>
							{user ? <><div className="scanit-account-summary"><span className="scanit-account-summary-avatar" aria-hidden="true">{user.profilePicture ? <img src={user.profilePicture} alt="" /> : initial}</span><span className="scanit-account-summary-copy"><b>{user.name || 'My account'}</b><small>{user.email}</small></span></div><Link className="scanit-account-menu-item" to="/profile" tabIndex={accountOpen ? 0 : -1} onClick={closeMenus}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.3 3.1-5 7-5s6.3 1.7 7 5" /></svg><span>Profile &amp; settings</span><span className="scanit-account-menu-arrow" aria-hidden="true">›</span></Link><button className="scanit-account-menu-item is-signout" type="button" tabIndex={accountOpen ? 0 : -1} onClick={handleSignOut}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 8l4 4-4 4M18 12H7" /><path d="M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6" /></svg><span>Sign out</span></button></> : <><Link className="scanit-account-menu-item" to="/login" tabIndex={accountOpen ? 0 : -1}>Sign in</Link><Link className="scanit-account-menu-item" to="/signup" tabIndex={accountOpen ? 0 : -1}>Create account</Link></>}
						</div>
					</div>
				</div>
			</div>
		</header>
	)
}

export default memo(WorkspaceHeader)
