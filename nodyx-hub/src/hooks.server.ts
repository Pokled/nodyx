import type { Handle } from '@sveltejs/kit/hooks';
import { validateSession } from '$lib/server/auth.js';

// Contrôle d'accès d'Olympus, en un seul endroit, avant toute requête :
// pages, données de page, actions de formulaire et routes /api/*.
// Seul /auth reste ouvert : la page de connexion et la déconnexion.
const DATA = '/__data.json';

function json(corps: unknown, status: number): Response {
  return new Response(JSON.stringify(corps), { status, headers: { 'content-type': 'application/json' } });
}

export const handle: Handle = async ({ event, resolve }) => {
  const { pathname } = event.url;
  if (pathname === '/auth' || pathname.startsWith('/auth/')) return resolve(event);
  if (validateSession(event.cookies.get('hub_session') ?? '')) return resolve(event);

  // Où renvoyer après la connexion : la page visée, sans le suffixe technique.
  const page = pathname.endsWith(DATA) ? (pathname.slice(0, -DATA.length) || '/') : pathname;
  const connexion = `/auth/login?redirectTo=${encodeURIComponent(page)}`;

  // Session expirée pendant une navigation ou un formulaire use:enhance : on
  // répond dans le format que SvelteKit sait suivre, il ouvre la connexion.
  if (pathname.endsWith(DATA)) return json({ type: 'redirect', location: connexion }, 200);
  if (event.request.headers.get('x-sveltekit-action') === 'true') {
    return json({ type: 'redirect', status: 303, location: connexion }, 200);
  }

  // Page ouverte dans le navigateur : vers la connexion. Tout le reste (API,
  // flux de journaux, formulaire envoyé à la main) : 401, et rien ne s'exécute.
  if (event.request.method === 'GET' && !pathname.startsWith('/api/')) {
    return new Response(null, { status: 303, headers: { location: connexion } });
  }
  return json({ error: 'Non connecté', code: 'OLYMPUS_SESSION_REQUIRED' }, 401);
};
