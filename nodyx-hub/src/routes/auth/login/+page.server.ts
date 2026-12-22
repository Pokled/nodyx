import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { verifyPassword, createSession, validateSession } from '$lib/server/auth.js';

// Retour après connexion : un chemin d'Olympus seulement. « //site.com » ou
// « /\site.com » sont des adresses EXTERNES pour un navigateur, et il retire
// tabulations et retours à la ligne (« /<tab>/site.com » devient « //site.com ») :
// aucun caractère de contrôle ni barre oblique inverse n'est accepté.
function retourSur(v: unknown): string {
  const s = typeof v === 'string' ? v : '';
  return /^\/(?!\/)[^\x00-\x1f\x7f\\]*$/.test(s) ? s : '/';
}

export const load: PageServerLoad = async ({ cookies, url }) => {
  // Déjà connecté : seulement si la session est VALIDE. Un cookie expiré qui
  // renvoyait vers la page visée faisait boucler connexion -> page -> connexion.
  const redirectTo = retourSur(url.searchParams.get('redirectTo'));
  if (validateSession(cookies.get('hub_session') ?? '')) redirect(303, redirectTo);
  return { redirectTo };
};

export const actions: Actions = {
  default: async ({ request, cookies, getClientAddress }) => {
    const form = await request.formData();
    const password   = form.get('password')   as string;
    const redirectTo = retourSur(form.get('redirectTo'));

    // Rate limit: simple — just verify
    if (!password || !verifyPassword(password)) {
      await new Promise(r => setTimeout(r, 800)); // slow down brute force
      return fail(401, { error: 'Mot de passe incorrect.' });
    }

    const sessionId = createSession(getClientAddress());
    cookies.set('hub_session', sessionId, {
      path:     '/',
      httpOnly: true,
      sameSite: 'strict',
      secure:   process.env.NODE_ENV === 'production',
      maxAge:   Number(process.env.HUB_SESSION_HOURS ?? 8) * 3600,
    });

    redirect(303, redirectTo);
  }
};
