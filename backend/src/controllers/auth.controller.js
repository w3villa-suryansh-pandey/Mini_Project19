const jwt = require('jsonwebtoken')
const User = require('../../models/User')
const { authTokenSecret } = require('../config/env')
const { authenticate, sessionCookieOptions } = require('../middleware/authenticate')
const {
	createVerificationToken,
	hashPassword,
	hashVerificationToken,
	verifyPassword,
} = require('../utils/auth.utils')
const emailService = require('../services/email.service')
const { findActiveSubscription, subscriptionDetails } = require('../services/subscription.service')

const SESSION_WINDOW = '7d'
const VERIFICATION_WINDOW = 24 * 60 * 60 * 1000

const PASSWORD_RESET_WINDOW = 15 * 60 * 1000

function respondWithError(res, status, code, message) {
	return res.status(status).json({ error: { code, message } })
}

function publicUser(user) {
	return {
		id: user._id.toString(),
		name: user.name,
		email: user.email,
		role: user.role,
		profilePicture: user.profilePicture || '',
	}
}

function validateCredentials({ name, email, password }, requireName) {
	if (requireName && (typeof name !== 'string' || !name.trim() || name.trim().length > 100)) {
		return 'Enter your name (up to 100 characters).'
	}
	if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim())) {
		return 'Enter a valid email address.'
	}
	if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
		return 'Password must be between 8 and 72 characters.'
	}
	return null
}

function authConfigurationError(res) {
	return respondWithError(
		res,
		503,
		'AUTH_NOT_CONFIGURED',
		'Authentication is not configured. Set AUTH_TOKEN_SECRET to a random secret of at least 32 characters.',
	)
}

async function signUp(req, res) {
	const { name, email, password, role = 'user' } = req.body || {}
	const validationError = validateCredentials({ name, email, password }, true)
	if (validationError) {
		return respondWithError(res, 400, 'INVALID_INPUT', validationError)
	}
	if (role === 'admin') {
		return respondWithError(res, 403, 'ADMIN_SIGNUP_DISABLED', 'Admin accounts can only be created by an existing admin.')
	}
	if (role !== 'user') {
		return respondWithError(res, 400, 'INVALID_ROLE', 'Choose a valid account type.')
	}
	if (!authTokenSecret || authTokenSecret.length < 32) {
		return authConfigurationError(res)
	}

	const normalizedEmail = email.trim().toLowerCase()
	const existingUser = await User.findOne({ email: normalizedEmail }).select('_id')
	if (existingUser) {
		return respondWithError(res, 409, 'EMAIL_IN_USE', 'An account with this email already exists.')
	}

	const verification = createVerificationToken()
	const verificationExpiresAt = new Date(Date.now() + VERIFICATION_WINDOW)
	let user
	try {
		user = await User.create({
			name: name.trim(),
			email: normalizedEmail,
			password: await hashPassword(password),
			emailVerificationTokenHash: verification.tokenHash,
			emailVerificationExpiresAt: verificationExpiresAt,
			role: 'user',
			authProviders: { email: true },
		})
	} catch (error) {
		if (error.code === 11000) {
			return respondWithError(res, 409, 'EMAIL_IN_USE', 'An account with this email already exists.')
		}
		throw error
	}

	try {
		await emailService.sendVerificationEmail({ email: user.email, name: user.name, token: verification.token })
	} catch (error) {
		if (error.code === 'EMAIL_NOT_CONFIGURED') {
			return respondWithError(res, 503, error.code, error.message)
		}
		return respondWithError(
			res,
			503,
			'EMAIL_SEND_FAILED',
			'Your account was created, but we could not send the verification email. Request another email to try again.',
		)
	}

	return res.status(201).json({
		message: 'Account created. Check your email for a verification link before signing in.',
	})
}

async function verifyEmail(req, res) {
	const token = req.body?.token
	if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
		return respondWithError(res, 400, 'INVALID_TOKEN', 'This verification link is invalid or expired.')
	}

	const user = await User.findOneAndUpdate(
		{
			emailVerificationTokenHash: hashVerificationToken(token),
			emailVerificationExpiresAt: { $gt: new Date() },
		},
		{
			$set: { emailVerifiedAt: new Date() },
			$unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 },
		},
		{ returnDocument: 'after' },
	)
	if (!user) {
		return respondWithError(res, 400, 'INVALID_TOKEN', 'This verification link is invalid or expired.')
	}

	return res.json({ message: 'Email verified. You can now sign in.' })
}

async function resendVerification(req, res) {
	const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
	if (!/^\S+@\S+\.\S+$/.test(email)) {
		return respondWithError(res, 400, 'INVALID_EMAIL', 'Enter a valid email address.')
	}

	const user = await User.findOne({ email }).select('_id name email emailVerifiedAt authProviders isActive')
	if (user?.isActive && user.authProviders?.email && !user.emailVerifiedAt) {
		const verification = createVerificationToken()
		user.emailVerificationTokenHash = verification.tokenHash
		user.emailVerificationExpiresAt = new Date(Date.now() + VERIFICATION_WINDOW)
		await user.save()
		try {
			await emailService.sendVerificationEmail({ email: user.email, name: user.name, token: verification.token })
		} catch (error) {
			if (error.code === 'EMAIL_NOT_CONFIGURED') {
				return respondWithError(res, 503, error.code, error.message)
			}
			return respondWithError(res, 503, 'EMAIL_SEND_FAILED', 'We could not send the verification email. Check the email service configuration and try again.')
		}
	}

	return res.json({ message: 'If an unverified account exists for that email, a verification link will be sent shortly.' })
}

async function forgotPassword(req, res) {
  const email =
    typeof req.body?.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : ''

  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return respondWithError(
      res,
      400,
      'INVALID_EMAIL',
      'Enter a valid email address.'
    )
  }

  const genericMessage =
    'If an account exists for this email, a password reset link will be sent shortly.'

  const user = await User.findOne({ email })
    .select('+password name email authProviders isActive')

  if (!user || !user.isActive || !user.password) {
    return res.json({ message: genericMessage })
  }

  const reset = createVerificationToken()

  user.passwordResetToken = reset.tokenHash
  user.passwordResetExpiresAt =
    new Date(Date.now() + PASSWORD_RESET_WINDOW)

  await user.save()

  const frontendUrl = process.env.FRONTEND_URL

  if (!frontendUrl) {
    return respondWithError(
      res,
      503,
      'RESET_NOT_CONFIGURED',
      'Password reset is not configured.'
    )
  }

  const resetLink =
    `${frontendUrl.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(reset.token)}`

  try {
    await emailService.sendPasswordResetEmail(
      user.email,
      resetLink
    )
  } catch (error) {
    console.error('Password reset email failed:', error)

    return respondWithError(
      res,
      503,
      'EMAIL_SEND_FAILED',
      'Unable to send the password reset email. Please try again.'
    )
  }

  return res.json({ message: genericMessage })
}

async function resetPassword(req, res) {
  const { token, password } = req.body || {}

  if (
    typeof token !== 'string' ||
    token.length < 20 ||
    token.length > 200
  ) {
    return respondWithError(
      res,
      400,
      'INVALID_TOKEN',
      'This password reset link is invalid or expired.'
    )
  }

  if (
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 72
  ) {
    return respondWithError(
      res,
      400,
      'INVALID_PASSWORD',
      'Password must be between 8 and 72 characters.'
    )
  }

  const passwordHash = await hashPassword(password)

  const user = await User.findOneAndUpdate(
    {
      passwordResetToken: hashVerificationToken(token),
      passwordResetExpiresAt: { $gt: new Date() },
      isActive: true,
    },
    {
      $set: {
        password: passwordHash,
      },
      $unset: {
        passwordResetToken: 1,
        passwordResetExpiresAt: 1,
      },
    },
    { returnDocument: 'after' }
  )

  if (!user) {
    return respondWithError(
      res,
      400,
      'INVALID_TOKEN',
      'This password reset link is invalid or expired.'
    )
  }

  return res.json({
    message: 'Password reset successfully. You can now sign in.',
  })
}

async function login(req, res) {

	const { email, password, role = 'user' } = req.body || {}
	if (typeof email !== 'string' || typeof password !== 'string') {
		return respondWithError(res, 400, 'INVALID_INPUT', 'Enter your email and password.')
	}
	if (!['user', 'admin'].includes(role)) {
		return respondWithError(res, 400, 'INVALID_ROLE', 'Choose a valid account type.')
	}
	if (!authTokenSecret || authTokenSecret.length < 32) {
		return authConfigurationError(res)
	}
	

	const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+password')
	if (!user || !user.password || !(await verifyPassword(password, user.password))) {
		return respondWithError(res, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
	}
	if (!user.isActive) {
		return respondWithError(res, 403, 'ACCOUNT_DISABLED', 'This account is disabled.')
	}
	if (!user.emailVerifiedAt) {
		return respondWithError(res, 403, 'EMAIL_NOT_VERIFIED', 'Verify your email address before signing in.')
	}
	if (user.role !== role) {
		return respondWithError(res, 403, 'ROLE_MISMATCH', `This account is registered as ${user.role}. Choose that account type to sign in.`)
	}
	user.lastLoginAt = new Date()
	// Update only the login timestamp. Saving the full document can fail for
	// older accounts whose address was stored as a string before the profile
	// schema changed to a structured address.
	await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: user.lastLoginAt } })
	const sessionToken = jwt.sign({ sub: user._id.toString() }, authTokenSecret, {
		algorithm: 'HS256',
		expiresIn: SESSION_WINDOW,
	})
	const subscription = user.role === 'user'
		? subscriptionDetails(await findActiveSubscription(user._id))
		: null
	res.cookie('w3villa_session', sessionToken, sessionCookieOptions())
	return res.json({ user: publicUser(user), subscription, requestbody: req.body })
}

function logout(req, res) {
	const options = sessionCookieOptions()
	delete options.maxAge
	res.clearCookie('w3villa_session', options)
	return res.json({ message: 'Signed out.' })
}

async function getCurrentUser(req, res) {
	const subscription = req.user.role === 'user'
		? subscriptionDetails(await findActiveSubscription(req.user._id))
		: null
	return res.json({ user: publicUser(req.user), subscription })
}

module.exports = {
	signUp,
	verifyEmail,
	resendVerification,
	forgotPassword,
	resetPassword,
	login,
	logout,
	getCurrentUser,
	authenticate,
}
