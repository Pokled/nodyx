import { fail, redirect } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';
import { apiFetch } from '$lib/api';
import { safeInternalPath } from '$lib/safeRedirect';

export const load: PageServerLoad = async ({ url }) => {
	return {
		// Contrôlée ICI : la page s'en sert aussi côté navigateur (connexion Signet par QR)
		redirectTo:    safeInternalPath(url.searchParams.get('redirectTo')),
		passwordReset: url.searchParams.get('reset') === '1',
		signetError:   url.searchParams.get('signet_error') ?? null,
		demoMode:      import.meta.env.DEV,
	};
};

function setCookieAndRedirect(cookies: any, token: string, redirectTo: string | null) {
	cookies.set('token', token, {
		path:     '/',
		httpOnly: true,
		sameSite: 'lax',
		secure:   true,
		maxAge:   60 * 60 * 24 * 7
	})
	redirect(303, safeInternalPath(redirectTo))
}

export const actions: Actions = {
	/** Pose le cookie httpOnly après approbation Nodyx Signet côté client */
	signet: async ({ request, cookies }) => {
		const form       = await request.formData()
		const token      = form.get('token')      as string | null
		const redirectTo = form.get('redirectTo') as string | null

		if (!token) return fail(400, { error: 'Token manquant', redirectTo })

		setCookieAndRedirect(cookies, token, redirectTo)
	},

	login: async ({ fetch, request, cookies }) => {
		const form       = await request.formData();
		const email      = form.get('email')      as string;
		const password   = form.get('password')   as string;
		const redirectTo = form.get('redirectTo') as string | null;

		const res  = await apiFetch(fetch, '/auth/login', {
			method: 'POST',
			body: JSON.stringify({ email, password })
		});
		const json = await res.json();

		// Compte fermé (lot B) : identité prouvée, on propose de le garder
		if (res.status === 409 && json.code === 'ACCOUNT_CLOSING') {
			return fail(200, { closing: true, scheduled_for: json.scheduled_for as string, restore_token: json.restore_token as string, redirectTo })
		}

		if (!res.ok) {
			// Compte à vérifier : on rend l'adresse tapée, pour que « Renvoyer l'email » sache où l'envoyer
			return fail(res.status, {
				error: json.error, code: json.code ?? null, redirectTo,
				...(json.code === 'EMAIL_NOT_VERIFIED' ? { email } : {}),
				// Membre banni (D8) : de quoi effacer son compte, ou, s'il est déjà en fermeture, de quoi l'annuler
				...(json.code === 'BANNED' && json.erase_token ? { erase_token: json.erase_token as string } : {}),
				...(json.code === 'BANNED' && json.closing ? { closing: true, scheduled_for: json.scheduled_for as string, restore_token: json.restore_token as string } : {}),
			});
		}

		// 2FA Signet — on délègue à l'app Signet (prioritaire)
		if (json.requires_signet) {
			return fail(200, {
				requires_signet: true,
				username:        json.username as string,
				redirectTo,
			})
		}

		// 2FA TOTP — fallback si pas d'appareil Signet
		if (json.requires_totp) {
			return fail(200, {
				requires_totp: true,
				totp_pending:  json.totp_pending as string,
				redirectTo,
			})
		}

		setCookieAndRedirect(cookies, json.token, redirectTo)
	},

	/** Validation du code TOTP (2ème étape du login) */
	totp: async ({ fetch, request, cookies }) => {
		const form         = await request.formData()
		const totp_pending = form.get('totp_pending') as string | null
		const code         = form.get('code')         as string | null
		const redirectTo   = form.get('redirectTo')   as string | null

		if (!totp_pending || !code) {
			return fail(400, { error: 'Données manquantes.', requires_totp: true, totp_pending, redirectTo })
		}

		const res  = await apiFetch(fetch, '/auth/totp/validate', {
			method: 'POST',
			body: JSON.stringify({ totp_pending, code })
		})
		const json = await res.json()

		if (res.status === 409 && json.code === 'ACCOUNT_CLOSING') {
			return fail(200, { closing: true, scheduled_for: json.scheduled_for as string, restore_token: json.restore_token as string, redirectTo })
		}

		if (!res.ok) {
			return fail(res.status, {
				error: json.error ?? 'Code incorrect.',
				code: json.code ?? null,
				requires_totp: true,
				totp_pending,
				redirectTo,
			})
		}

		setCookieAndRedirect(cookies, json.token, redirectTo)
	},

	/** « Garder mon compte » : un compte fermé revient, une session s'ouvre (lot B). */
	restore: async ({ fetch, request, cookies }) => {
		const form          = await request.formData()
		const restore_token = form.get('restore_token') as string | null
		const redirectTo    = form.get('redirectTo')    as string | null
		const res  = await apiFetch(fetch, '/auth/restore-account', {
			method: 'POST',
			body: JSON.stringify({ restore_token: restore_token ?? '' })
		})
		const json = await res.json().catch(() => ({}))
		if (!res.ok) return fail(res.status, { error: json.error ?? json.code ?? 'INVALID_TOKEN', code: json.code ?? 'INVALID_TOKEN', redirectTo })
		// Membre banni (D8) : l'effacement est annulé, mais pas de session
		if (json.banned) return fail(200, { bannedRestored: true, redirectTo })
		setCookieAndRedirect(cookies, json.token, redirectTo)
	},

	/** Membre banni (D8) : demander l'effacement de son compte. */
	closeBanned: async ({ fetch, request }) => {
		const form        = await request.formData()
		const erase_token = form.get('erase_token') as string | null
		const totp_code   = (form.get('totp_code') as string | null)?.trim() || undefined
		const redirectTo  = form.get('redirectTo')  as string | null
		const res  = await apiFetch(fetch, '/auth/close-banned', {
			method: 'POST',
			body: JSON.stringify({ erase_token: erase_token ?? '', ...(totp_code ? { totp_code } : {}) })
		})
		const json = await res.json().catch(() => ({}))
		if (!res.ok) return fail(res.status, { error: json.error ?? json.code ?? 'INVALID_TOKEN', code: json.code ?? 'INVALID_TOKEN', redirectTo, ...(json.code === 'TOTP_REQUIRED' || json.code === 'INVALID_TOTP' ? { erase_token } : {}) })
		return fail(200, { bannedClosed: true, scheduled_for: json.scheduled_for as string, redirectTo })
	},
};
