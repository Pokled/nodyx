import type { PageServerLoad, Actions } from './$types';
import { getAllInstances, archiveInactiveInstances, unarchiveInstance, pingInstance, geolocateAllMissing } from '$lib/server/pg.js';
import { blockInstance, unblockInstance, setTrusted, deleteInstance } from '$lib/server/pg.js';
import { fail } from '@sveltejs/kit';

export const load: PageServerLoad = async () => {
  // On charge tout (archivées incluses) — la page split en 2 sections
  // (actives + archivées dépliable) pour permettre l'unarchive.
  const instances = await getAllInstances({ includeArchived: true });
  return { instances };
};

export const actions: Actions = {
  block: async ({ request }) => {
    const form   = await request.formData();
    const id     = Number(form.get('id'));
    const reason = String(form.get('reason') ?? '').trim();
    if (!id) return fail(400, { error: 'ID manquant' });
    if (!reason) return fail(400, { error: 'Raison requise' });
    await blockInstance(id, reason);
    return { success: true, action: 'block' };
  },
  // Marque « de confiance » : ses signalements d'adresses comptent pour la liste noire du réseau
  trust: async ({ request }) => {
    const form    = await request.formData();
    const id      = Number(form.get('id'));
    const trusted = form.get('trusted') === 'true';
    if (!id) return fail(400, { error: 'ID manquant' });
    await setTrusted(id, trusted);
    return { success: true, action: 'trust' };
  },
  unblock: async ({ request }) => {
    const form = await request.formData();
    const id   = Number(form.get('id'));
    if (!id) return fail(400, { error: 'ID manquant' });
    await unblockInstance(id);
    return { success: true, action: 'unblock' };
  },

  // Archive en masse les instances inactives depuis > N jours (défaut 30).
  // Garde la row en DB (historique), mais exclue de la carte et placée en
  // section 'Archivées' dans /instances. Reverse possible via 'unarchive'.
  archiveInactive: async ({ request }) => {
    const form = await request.formData();
    const days = Number(form.get('days')) || 30;
    if (days < 7) return fail(400, { error: 'Le seuil doit être >= 7 jours (sécurité)' });
    const result = await archiveInactiveInstances(days);
    return { success: true, action: 'archive_inactive', count: result.count, archived: result.archived };
  },

  unarchive: async ({ request }) => {
    const form = await request.formData();
    const id   = Number(form.get('id'));
    if (!id) return fail(400, { error: 'ID manquant' });
    await unarchiveInstance(id);
    return { success: true, action: 'unarchive' };
  },

  // Suppression définitive (voir deleteInstance). Le slug tapé à la main doit
  // être celui de la fiche : c'est la confirmation.
  delete: async ({ request }) => {
    const form    = await request.formData();
    const id      = Number(form.get('id'));
    const slug    = String(form.get('slug') ?? '');
    const confirm = String(form.get('confirm') ?? '').trim();
    if (!id || !slug) return fail(400, { error: 'ID manquant' });
    if (confirm !== slug) return fail(400, { error: `Pour confirmer, tape exactement « ${slug} ».` });
    const r = await deleteInstance(id, slug);
    if (r === 'introuvable') return fail(404, { error: 'Cette fiche n\'existe plus.' });
    if (r === 'bannie') return fail(409, { error: 'Instance bannie : restaure-la d\'abord, sinon le bannissement disparaît avec la fiche.' });
    if (r === 'dns') return fail(409, { error: 'Cette fiche a un enregistrement DNS Cloudflare : Olympus ne peut pas l\'effacer.' });
    return { success: true, action: 'delete', name: String(form.get('name') ?? slug) };
  },

  // Ping manuel : Olympus contacte l'instance et update last_seen si elle
  // répond. Utile quand le scheduler de l'instance ne ping plus (vieille
  // version, scheduler planté), mais qu'elle est techniquement vivante.
  ping: async ({ request }) => {
    const form = await request.formData();
    const id   = Number(form.get('id'));
    if (!id) return fail(400, { error: 'ID manquant' });
    const result = await pingInstance(id);
    if (!result.ok) return fail(502, { error: `Ping failed: ${result.error}` });
    return { success: true, action: 'ping', version: result.version, members: result.members, online: result.online, geo: result.geo };
  },

  // Géolocalise en batch toutes les instances actives sans coordonnées.
  // DNS resolve + geoip lookup + update. Sérialisé pour ne pas saturer
  // (typiquement ~10-20 instances en quelques secondes).
  geolocateAll: async () => {
    const result = await geolocateAllMissing();
    return { success: true, action: 'geolocate_all', total: result.total, updated: result.updated, failed: result.failed };
  },
};
