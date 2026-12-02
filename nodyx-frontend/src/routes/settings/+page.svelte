<script lang="ts">
    import NetworkDoctor from '$lib/components/NetworkDoctor.svelte';
    import E2EKeyBackup from '$lib/components/E2EKeyBackup.svelte';
    import MentionSettings from '$lib/components/MentionSettings.svelte';
    import { page } from '$app/state';

    import { PUBLIC_API_URL, PUBLIC_SIGNET_URL } from '$app/env/public';
    import { tick } from 'svelte';
    import { t, locale } from '$lib/i18n';
    import { get } from 'svelte/store';
    import { soundSettings } from '$lib/soundSettings';
    import { streamerNotifSettings, testStreamerNotif, type StreamerEventKey } from '$lib/sounds/streamerNotifSettings';
    import { PRESET_LIBRARY } from '$lib/sounds/presetSounds';

    // Tableau d'event types Streamer pour le rendu UI. `id` = clé i18n courte (label/sub résolus via tFn).
    const STREAMER_EVENT_ROWS: Array<{ key: StreamerEventKey; id: string }> = [
        { key: 'channel.follow',            id: 'follow' },
        { key: 'channel.subscribe',         id: 'subscribe' },
        { key: 'channel.subscription.gift', id: 'gift' },
        { key: 'channel.cheer',             id: 'cheer' },
        { key: 'channel.raid',              id: 'raid' },
    ]
    // On expose la library de presets pour le <select>.
    const STREAMER_PRESETS = PRESET_LIBRARY

    // Visibilité de la section Notifs Streamer : owners/admins seulement.
    const isStreamerNotifVisible = $derived(() => {
        const u = page.data.user as { role?: string } | null | undefined
        return u?.role === 'owner' || u?.role === 'admin'
    })

    // ── Sons ──────────────────────────────────────────────────────────────────
    const sounds       = $derived($soundSettings)
    let soundTestPlaying = $state(false)

    async function testSound(type: 'message' | 'mention' | 'dm') {
        soundTestPlaying = true
        const { playMessage, playMention, playDm } = await import('$lib/sounds')
        if (type === 'message') playMessage()
        else if (type === 'mention') playMention()
        else playDm()
        setTimeout(() => soundTestPlaying = false, 500)
    }

    // ── i18n — Svelte 5 runes-compatible reactive wrappers ────────────────────
    // $t and $locale are legacy store subscriptions; wrapping in $derived ensures
    // Svelte 5's rune dependency tracker re-renders the component on locale change.
    const tFn          = $derived($t)

    // ── Navigation ────────────────────────────────────────────────────────────
    let activeSection = $state('network')

    // ── Twitch link (viewer flow) ─────────────────────────────────────────────
    type TwitchLink = { twitchId: string; twitchLogin: string } | null

    let twitchLink: TwitchLink = $state(null)
    let twitchLoaded            = $state(false)
    // La liaison peut-elle aboutir ici ? (faux : l'instance n'a pas d'app Twitch, on le dit au lieu d'un bouton mort)
    let twitchConfigured        = $state(true)
    let twitchConnecting        = $state(false)
    let twitchUnlinking         = $state(false)
    let twitchToast             = $state<string | null>(null)
    let twitchError             = $state<string | null>(null)

    async function loadTwitchLink() {
        const token = (page.data as any).token as string | null
        if (!token) { twitchLoaded = true; return }
        try {
            const res = await fetch('/api/v1/streamer/twitch/viewer/me', {
                headers: { Authorization: `Bearer ${token}` },
            })
            if (res.ok) {
                const j = await res.json()
                twitchLink = j.link ?? null
                twitchConfigured = j.configured !== false
            }
        } catch {}
        twitchLoaded = true
        void loadLiveShare()
    }

    // ── Montrer mon direct dans la liste des membres (lot L10) ───────────────────
    let liveShare     = $state(false)
    let liveAvailable = $state(false)
    let liveSaving    = $state(false)
    let liveError     = $state<string | null>(null)
    async function loadLiveShare() {
        const token = (page.data as any).token as string | null
        if (!token) return
        try {
            const res = await fetch('/api/v1/members/live/me', { headers: { Authorization: `Bearer ${token}` } })
            if (res.ok) { const j = await res.json(); liveShare = j.share === true; liveAvailable = j.available === true }
        } catch {}
    }
    async function toggleLiveShare(next: boolean) {
        const token = (page.data as any).token as string | null
        if (!token || liveSaving) return
        liveSaving = true; liveError = null
        try {
            const res = await fetch('/api/v1/members/live/me', {
                method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ share: next }),
            })
            const j = await res.json().catch(() => ({}))
            if (res.ok) liveShare = j.share === true
            else liveError = j.code === 'TWITCH_NOT_LINKED' ? tFn('settings.live.err_not_linked') : tFn('settings.live.err_save')
        } catch { liveError = tFn('settings.live.err_save') }
        liveSaving = false
    }

    async function connectTwitch() {
        if (twitchConnecting) return
        twitchConnecting = true
        twitchError = null
        try {
            const token = (page.data as any).token as string | null
            const res = await fetch('/api/v1/streamer/twitch/viewer/auth-init', {
                headers: { Authorization: `Bearer ${token}` },
            })
            if (!res.ok) {
                const j = await res.json().catch(() => ({}))
                if (j.code === 'TWITCH_NOT_CONFIGURED') twitchConfigured = false
                else twitchError = get(t)('settings.err.twitch_start', { status: res.status })
                twitchConnecting = false
                return
            }
            const { authorizeUrl } = await res.json()
            window.location.href = authorizeUrl
        } catch {
            twitchError = get(t)('settings.err.network')
            twitchConnecting = false
        }
    }

    async function unlinkTwitch() {
        if (twitchUnlinking || !twitchLink) return
        if (!confirm(tFn('settings.connected.confirm_unlink', { login: twitchLink.twitchLogin }))) return
        twitchUnlinking = true
        twitchError = null
        try {
            const token = (page.data as any).token as string | null
            const res = await fetch('/api/v1/streamer/twitch/viewer/unlink', {
                method:  'DELETE',
                headers: { Authorization: `Bearer ${token}` },
            })
            if (res.ok) {
                twitchLink = null
                twitchToast = tFn('settings.connected.unlinked_toast')
                setTimeout(() => twitchToast = null, 3500)
            } else {
                twitchError = tFn('settings.connected.unlink_failed')
            }
        } catch {
            twitchError = get(t)('settings.err.network')
        } finally {
            twitchUnlinking = false
        }
    }

    // Lis ?just_linked_twitch=login au mount → toast + ouvre la section
    $effect(() => {
        const justLinked = page.url.searchParams.get('just_linked_twitch')
        if (justLinked) {
            activeSection = 'connected-accounts'
            twitchToast   = get(t)('settings.twitch.linked_toast', { login: justLinked })
            setTimeout(() => twitchToast = null, 4500)
            // Nettoyer l'URL pour ne pas rejouer le toast au refresh
            const url = new URL(window.location.href)
            url.searchParams.delete('just_linked_twitch')
            window.history.replaceState({}, '', url)
        }
    })

    // Deep-link ?section=xxx (ex: bouton « Paramètres » depuis les DM)
    $effect(() => {
        const s = page.url.searchParams.get('section')
        if (s) {
            activeSection = s
            const url = new URL(window.location.href)
            url.searchParams.delete('section')
            window.history.replaceState({}, '', url)
        }
    })

    // Charge le link au premier passage sur la section
    $effect(() => {
        if (activeSection === 'connected-accounts' && !twitchLoaded) {
            loadTwitchLink()
        }
    })

    // ── Nodyx Signet ──────────────────────────────────────────────────────────
    type SignetDevice = { id: string; label: string; created_at: string; last_used_at: string | null }

    let signetDevices     = $state<SignetDevice[]>([])
    let signetDevicesLoaded = $state(false)
    let signetToken       = $state<string | null>(null)
    let signetTokenExpiry = $state<string | null>(null)
    let signetGenerating  = $state(false)
    let signetCopied      = $state(false)
    let signetRevoking    = $state<string | null>(null)
    let signetQrCanvas    = $state<HTMLCanvasElement | null>(null)
    let signetQrLink      = $state<string | null>(null)

    async function loadSignetDevices() {
        const token = (page.data as any).token as string | null
        if (!token) return
        try {
            const res = await fetch(`${PUBLIC_API_URL}/api/auth/devices`, {
                headers: { Authorization: `Bearer ${token}` }
            })
            if (res.ok) {
                const j = await res.json()
                signetDevices = j.devices ?? []
            }
        } catch {}
        signetDevicesLoaded = true
    }

    async function generateSignetToken() {
        const token = (page.data as any).token as string | null
        if (!token) return
        signetGenerating = true
        signetToken = null
        signetQrLink = null
        try {
            const res = await fetch(`${PUBLIC_API_URL}/api/auth/enrollment-tokens`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` }
            })
            if (res.ok) {
                const j = await res.json()
                signetToken = j.token
                signetTokenExpiry = j.expiresAt
                signetQrLink = `${PUBLIC_SIGNET_URL}/setup?hub=${encodeURIComponent(PUBLIC_API_URL)}&token=${encodeURIComponent(j.token)}`
                await tick()
                if (signetQrCanvas) {
                    const QRCode = (await import('qrcode')).default
                    await QRCode.toCanvas(signetQrCanvas, signetQrLink, {
                        width: 200, margin: 1,
                        color: { dark: '#000000', light: '#ffffff' }  // canvas : jamais de var() CSS ; noir sur blanc pour les scanners
                    })
                }
            }
        } catch {}
        signetGenerating = false
    }

    async function revokeSignetDevice(deviceId: string) {
        const token = (page.data as any).token as string | null
        if (!token) return
        signetRevoking = deviceId
        try {
            await fetch(`${PUBLIC_API_URL}/api/auth/devices/${deviceId}/admin`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` }
            })
            signetDevices = signetDevices.filter(d => d.id !== deviceId)
        } catch {}
        signetRevoking = null
    }

    function copySignetToken() {
        if (!signetToken) return
        navigator.clipboard.writeText(signetToken)
        signetCopied = true
        setTimeout(() => signetCopied = false, 2000)
    }

    $effect(() => {
        if (page.data.user) loadSignetDevices()
    })

    // ── 2FA TOTP ──────────────────────────────────────────────────────────────

    type TotpStep = 'idle' | 'setup' | 'confirm' | 'disable'

    let totpEnabled   = $state(false)
    let totpLoaded    = $state(false)
    let totpStep      = $state<TotpStep>('idle')
    let totpQr        = $state<string | null>(null)
    let totpSecret    = $state<string | null>(null)
    let totpCode      = $state('')
    let totpError     = $state('')
    let totpLoading   = $state(false)
    let totpSuccess   = $state('')

    // ── Changer son mot de passe (CDC compte, lot A) ─────────────────────────
    let pwOpen          = $state(false)
    let pwCurrent       = $state('')
    let pwNew           = $state('')
    let pwConfirm       = $state('')
    let pwTotp          = $state('')
    let pwLogoutOthers  = $state(true)
    let pwLoading       = $state(false)
    let pwError         = $state('')
    let pwSuccess       = $state('')
    // Le cœur répond par un code stable : on affiche SA traduction, jamais le texte brut.
    const PW_ERRORS: Record<string, string> = {
        WRONG_CURRENT_PASSWORD: 'settings.security.pw.err_current',
        TOTP_REQUIRED:          'settings.security.pw.err_totp_required',
        INVALID_TOTP:           'settings.security.pw.err_totp',
        SAME_PASSWORD:          'settings.security.pw.err_same',
        RATE_LIMITED:           'settings.security.pw.err_rate',
        VALIDATION_ERROR:       'settings.security.pw.err_short',
    }

    // ── Supprimer son compte (CDC compte, lot B) ─────────────────────────────
    let closePw      = $state('')
    let closeTotp    = $state('')
    let closeLoading = $state(false)
    let closeError   = $state('')
    let closedUntil  = $state<string | null>(null)
    const isOwner    = $derived((page.data.user as { role?: string } | null)?.role === 'owner')
    const CLOSE_ERRORS: Record<string, string> = {
        WRONG_CURRENT_PASSWORD: 'settings.account.err_password',
        TOTP_REQUIRED:          'settings.security.pw.err_totp_required',
        INVALID_TOTP:           'settings.security.pw.err_totp',
        RATE_LIMITED:           'settings.security.pw.err_rate',
        OWNER_MUST_TRANSFER:    'settings.account.owner_text',
    }
    async function closeSubmit(e: Event) {
        e.preventDefault()
        const token = (page.data as any).token as string | null
        if (!token) return
        const tr = get(t)
        closeError = ''; closeLoading = true
        try {
            const res = await fetch('/api/v1/auth/close-account', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: closePw, ...(totpEnabled ? { totp_code: closeTotp.trim() } : {}) }),
            })
            const j = await res.json().catch(() => ({}))
            if (!res.ok) { closeError = tr(CLOSE_ERRORS[j.code] ?? 'settings.err.generic'); return }
            closedUntil = new Date(j.scheduled_for).toLocaleDateString(get(locale), { day: 'numeric', month: 'long' })
            closePw = ''; closeTotp = ''
        } catch { closeError = tr('settings.err.server') }
        finally { closeLoading = false }
    }

    function pwReset() {
        pwOpen = false; pwCurrent = ''; pwNew = ''; pwConfirm = ''; pwTotp = ''; pwLogoutOthers = true; pwError = ''
    }

    async function pwSubmit(e: Event) {
        e.preventDefault()
        const token = (page.data as any).token as string | null
        if (!token) return
        const tr = get(t)
        pwError = ''; pwSuccess = ''
        if (pwNew.length < 8)      { pwError = tr('settings.security.pw.err_short'); return }
        if (pwNew !== pwConfirm)   { pwError = tr('settings.security.pw.err_mismatch'); return }
        pwLoading = true
        try {
            const res = await fetch('/api/v1/auth/change-password', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    current_password: pwCurrent, new_password: pwNew, logout_others: pwLogoutOthers,
                    ...(totpEnabled ? { totp_code: pwTotp.trim() } : {}),
                }),
            })
            const j = await res.json().catch(() => ({}))
            if (!res.ok) { pwError = tr(PW_ERRORS[j.code] ?? 'settings.err.generic'); return }
            const n = Number(j.signed_out ?? 0)
            pwSuccess = n > 0
                ? tr(new Intl.PluralRules(get(locale)).select(n) === 'one' ? 'settings.security.pw.success_signed_out_one' : 'settings.security.pw.success_signed_out_other', { count: n })
                : tr('settings.security.pw.success')
            pwReset()
            setTimeout(() => pwSuccess = '', 6000)
        } catch { pwError = tr('settings.err.server') }
        finally { pwLoading = false }
    }

    $effect(() => {
        const token = (page.data as any).token as string | null
        if (!token || totpLoaded) return
        fetch('/api/v1/auth/totp/status', { headers: { Authorization: `Bearer ${token}` } })
            .then(r => r.ok ? r.json() : null)
            .then(j => { if (j) totpEnabled = j.totp_enabled })
            .catch(() => {})
            .finally(() => { totpLoaded = true })
    })

    async function totpStartSetup() {
        const token = (page.data as any).token as string | null
        if (!token) return
        totpLoading = true; totpError = ''
        try {
            const res = await fetch('/api/v1/auth/totp/setup', {
                method: 'POST', headers: { Authorization: `Bearer ${token}` }
            })
            const j = await res.json()
            if (!res.ok) { totpError = j.error ?? get(t)('settings.err.generic'); return }
            totpQr = j.qr; totpSecret = j.secret
            totpStep = 'setup'
        } catch { totpError = get(t)('settings.err.server') }
        totpLoading = false
    }

    async function totpConfirm() {
        const token = (page.data as any).token as string | null
        if (!token || !totpCode) return
        totpLoading = true; totpError = ''
        try {
            const res = await fetch('/api/v1/auth/totp/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ code: totpCode })
            })
            const j = await res.json()
            if (!res.ok) { totpError = j.error ?? get(t)('settings.err.code_invalid'); totpLoading = false; return }
            totpEnabled = true; totpStep = 'idle'
            totpCode = ''; totpQr = null; totpSecret = null
            totpSuccess = get(t)('settings.security.2fa.success_enabled')
            setTimeout(() => totpSuccess = '', 4000)
        } catch { totpError = get(t)('settings.err.network_dot') }
        totpLoading = false
    }

    async function totpDisable() {
        const token = (page.data as any).token as string | null
        if (!token || !totpCode) return
        totpLoading = true; totpError = ''
        try {
            const res = await fetch('/api/v1/auth/totp/disable', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ code: totpCode })
            })
            const j = await res.json()
            if (!res.ok) { totpError = j.error ?? get(t)('settings.err.code_invalid'); totpLoading = false; return }
            totpEnabled = false; totpStep = 'idle'
            totpCode = ''
            totpSuccess = get(t)('settings.security.2fa.success_disabled')
            setTimeout(() => totpSuccess = '', 4000)
        } catch { totpError = get(t)('settings.err.network_dot') }
        totpLoading = false
    }

    function totpCancel() {
        totpStep = 'idle'; totpCode = ''; totpError = ''; totpQr = null; totpSecret = null
    }

    // ── Instances liées (Galaxy Bar) ──────────────────────────────────────────

    const user = $derived(page.data.user as { linked_instances?: string[] } | null);
    let linkedSlugs = $state<string[]>([]);
    $effect(() => { linkedSlugs = user?.linked_instances ?? [] });

    const directoryInstances = $derived(page.data.directoryInstances as Array<{
        slug: string; name: string; url: string; logo_url: string | null;
    }> ?? []);

    let newSlug   = $state('');
    let slugError = $state('');
    let slugLoading = $state(false);

    async function addInstance() {
        slugError = '';
        const slug = newSlug.trim().toLowerCase();
        if (!slug) return;
        if (!/^[a-z0-9-]{1,50}$/.test(slug)) { slugError = get(t)('settings.err.slug_invalid'); return; }
        if (linkedSlugs.includes(slug)) { slugError = get(t)('settings.err.slug_dupe'); return; }
        if (!directoryInstances.find(i => i.slug === slug)) {
            slugError = get(t)('settings.err.slug_notfound');
            return;
        }
        slugLoading = true;
        try {
            const res = await fetch(`${PUBLIC_API_URL}/api/v1/users/me/linked-instances`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${page.data.token}` },
                body: JSON.stringify({ action: 'add', slug }),
            });
            const json = await res.json();
            if (!res.ok) { slugError = json.error ?? get(t)('settings.err.generic'); return; }
            linkedSlugs = json.linked_instances ?? [];
            newSlug = '';
        } finally {
            slugLoading = false;
        }
    }

    async function removeInstance(slug: string) {
        const res = await fetch(`${PUBLIC_API_URL}/api/v1/users/me/linked-instances`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${page.data.token}` },
            body: JSON.stringify({ action: 'remove', slug }),
        });
        const json = await res.json();
        if (res.ok) {
            linkedSlugs = json.linked_instances ?? [];
        }
    }

    // ── Notifications Push ────────────────────────────────────────────────────

    let pushSupported  = $state(false)
    let pushEnabled    = $state(false)
    let pushLoading    = $state(false)
    let pushError      = $state('')
    let vapidPublicKey = $state<string | null>(null)

    $effect(() => {
        if (typeof window === 'undefined') return
        pushSupported = 'serviceWorker' in navigator && 'PushManager' in window
        if (!pushSupported) return

        navigator.serviceWorker.ready.then(async reg => {
            const sub = await reg.pushManager.getSubscription()
            pushEnabled = !!sub
        })

        fetch('/api/v1/notifications/vapid-public-key')
            .then(r => r.ok ? r.json() : null)
            .then(j => { if (j?.publicKey) vapidPublicKey = j.publicKey })
            .catch(() => {})
    })

    function urlBase64ToUint8Array(base64String: string): Uint8Array {
        const padding = '='.repeat((4 - base64String.length % 4) % 4)
        const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
        const raw     = atob(base64)
        return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
    }

    async function togglePush() {
        const token = (page.data as any).token as string | null
        if (!token || !pushSupported) return
        pushLoading = true
        pushError   = ''

        try {
            const reg = await navigator.serviceWorker.ready
            const existing = await reg.pushManager.getSubscription()

            if (pushEnabled && existing) {
                await existing.unsubscribe()
                await fetch('/api/v1/notifications/subscribe', {
                    method:  'DELETE',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body:    JSON.stringify({ endpoint: existing.endpoint }),
                })
                pushEnabled = false
            } else {
                if (!vapidPublicKey) { pushError = get(t)('settings.err.push_notconfigured'); return }
                const perm = await Notification.requestPermission()
                if (perm !== 'granted') { pushError = get(t)('settings.err.push_permission'); return }

                const sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as unknown as ArrayBuffer,
                })

                const subJson = sub.toJSON()
                await fetch('/api/v1/notifications/subscribe', {
                    method:  'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body:    JSON.stringify({
                        endpoint: subJson.endpoint,
                        keys: { p256dh: subJson.keys?.p256dh, auth: subJson.keys?.auth },
                    }),
                })
                pushEnabled = true
            }
        } catch (err: any) {
            pushError = err?.message ?? get(t)('settings.err.unknown')
        } finally {
            pushLoading = false
        }
    }
</script>

<!-- ══════════════════════════════════════════════════════════════════════════
     SETTINGS — Layout principal
     ══════════════════════════════════════════════════════════════════════════ -->
<div class="settings-root">

    <!-- ── Sidebar navigation ──────────────────────────────────────────────── -->
    <aside class="settings-sidebar">

        <!-- Header -->
        <div class="sb-header">
            <a href="/" class="sb-back" title={tFn('common.back')}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M19 12H5M12 5l-7 7 7 7"/>
                </svg>
                {tFn('common.back')}
            </a>
            <div class="sb-title-block">
                <span class="sb-eyebrow">{tFn('settings.my_account')}</span>
                <h1 class="sb-title">{tFn('settings.title')}</h1>
            </div>
        </div>

        <!-- Nav items -->
        <nav class="sb-nav">
            <div class="sb-section-label">{tFn('settings.nav.general')}</div>

            <button class="sb-item {activeSection === 'network' ? 'active' : ''}"
                    onclick={() => activeSection = 'network'}>
                <span class="sb-icon" style="background: rgb(var(--nx-accent-rgb) / 0.15); color: var(--nx-accent-soft)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.network.label')}</span>
            </button>

            <button class="sb-item {activeSection === 'notifications' ? 'active' : ''}"
                    onclick={() => activeSection = 'notifications'}>
                <span class="sb-icon" style="background: color-mix(in srgb, var(--nx-accent-2) 15%, transparent); color: var(--nx-accent-2-soft)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.notifications.label')}</span>
                {#if pushEnabled}
                    <span class="sb-badge-dot" style="background:var(--nx-ok)"></span>
                {/if}
            </button>

            <button class="sb-item {activeSection === 'instances' ? 'active' : ''}"
                    onclick={() => activeSection = 'instances'}>
                <span class="sb-icon" style="background: rgb(var(--nx-cyan-rgb) / 0.12); color: var(--nx-cyan-soft)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.instances.label')}</span>
                {#if linkedSlugs.length > 0}
                    <span class="sb-badge">{linkedSlugs.length}</span>
                {/if}
            </button>

            <div class="sb-section-label" style="margin-top: 16px">{tFn('settings.nav.security')}</div>

            <button class="sb-item {activeSection === 'security' ? 'active' : ''}"
                    onclick={() => activeSection = 'security'}>
                <span class="sb-icon" style="background: color-mix(in srgb, var(--nx-bad) 10%, transparent); color: var(--nx-bad)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.security.label')}</span>
                {#if totpEnabled}
                    <span class="sb-badge-dot" style="background:var(--nx-ok)"></span>
                {:else if totpLoaded}
                    <span class="sb-badge-dot" style="background:#6b7280"></span>
                {/if}
            </button>

            <button class="sb-item {activeSection === 'account' ? 'active' : ''}"
                    onclick={() => activeSection = 'account'}>
                <span class="sb-icon" style="background: color-mix(in srgb, var(--nx-bad) 10%, transparent); color: var(--nx-bad)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.account.label')}</span>
            </button>

            <button class="sb-item {activeSection === 'encryption' ? 'active' : ''}"
                    onclick={() => activeSection = 'encryption'}>
                <span class="sb-icon" style="background: rgb(var(--nx-accent-rgb) / 0.12); color: var(--nx-accent-soft)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.encryption.label')}</span>
            </button>

            <button class="sb-item {activeSection === 'signet' ? 'active' : ''}"
                    onclick={() => activeSection = 'signet'}>
                <span class="sb-icon" style="background: color-mix(in srgb, var(--nx-warn) 10%, transparent); color: var(--nx-warn)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.signet.label')}</span>
                {#if signetDevices.length > 0}
                    <span class="sb-badge">{signetDevices.length}</span>
                {/if}
            </button>

            <button class="sb-item {activeSection === 'connected-accounts' ? 'active' : ''}"
                    onclick={() => activeSection = 'connected-accounts'}>
                <span class="sb-icon" style="background: rgb(var(--nx-accent-2-rgb) / 0.12); color: var(--nx-accent-2-soft)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.connected.label')}</span>
                {#if twitchLoaded && twitchLink}
                    <span class="sb-badge-dot" style="background:#10b981"></span>
                {/if}
            </button>

            <div class="sb-section-label" style="margin-top: 16px">{tFn('settings.nav.preferences')}</div>

            <button class="sb-item {activeSection === 'sounds' ? 'active' : ''}"
                    onclick={() => activeSection = 'sounds'}>
                <span class="sb-icon" style="background: color-mix(in srgb, var(--nx-warn) 12%, transparent); color: var(--nx-warn)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>
                    </svg>
                </span>
                <span class="sb-label">{tFn('settings.sounds.nav')}</span>
                {#if !sounds.enabled}
                    <span class="sb-badge-dot" style="background:#6b7280"></span>
                {/if}
            </button>
        </nav>

        <!-- Footer -->
        <div class="sb-footer">
            <div class="sb-version">{tFn('settings.version')}</div>
            <a href="https://nodyx.dev" target="_blank" rel="noopener" class="sb-docs-link">
                {tFn('settings.docs')}
            </a>
        </div>
    </aside>

    <!-- ── Contenu principal ──────────────────────────────────────────────── -->
    <div class="settings-main">

        <!-- ═══ RÉSEAU ══════════════════════════════════════════════════════ -->
        {#if activeSection === 'network'}
        <div class="s-pane" style="--accent: var(--nx-accent-soft); --accent-bg: rgb(var(--nx-accent-rgb) / 0.08); --accent-border: rgb(var(--nx-accent-rgb) / 0.2)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.network.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.network.desc')}</p>
                </div>
            </div>
            <!-- Instrument au look terminal : sombre dans les deux thèmes (.nx-on-dark force les jetons sombres). -->
            <div class="s-card nx-on-dark">
                <NetworkDoctor />
            </div>
        </div>
        {/if}

        <!-- ═══ NOTIFICATIONS ════════════════════════════════════════════════ -->
        {#if activeSection === 'notifications'}
        <div class="s-pane" style="--accent: var(--nx-accent-2-soft); --accent-bg: color-mix(in srgb, var(--nx-accent-2) 8%, transparent); --accent-border: color-mix(in srgb, var(--nx-accent-2) 20%, transparent)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.notifications.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.notifications.desc')}</p>
                </div>
            </div>

            {#if pushSupported && page.data.user}
            <div class="s-card">
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.notifications.push.title')}</div>
                        <div class="s-row-sub">
                            {pushEnabled
                                ? tFn('settings.notifications.push.enabled_desc')
                                : tFn('settings.notifications.push.disabled_desc')}
                        </div>
                    </div>
                    <button
                        onclick={togglePush}
                        disabled={pushLoading || !vapidPublicKey}
                        class="s-toggle {pushEnabled ? 'on' : 'off'}"
                        aria-label={tFn('settings.push.toggle_aria')}
                    >
                        <span class="s-toggle-thumb">
                            {#if pushLoading}
                                <span class="s-spin"></span>
                            {/if}
                        </span>
                    </button>
                </div>

                {#if !vapidPublicKey}
                <div class="s-info-banner">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
                    {tFn('settings.notifications.push.not_configured_hint')}
                </div>
                {/if}
                {#if pushError}
                <div class="s-error-banner">{pushError}</div>
                {/if}
            </div>

            <div class="s-card s-card-muted">
                <p class="s-hint-text">
                    {tFn('settings.notifications.privacy')}
                </p>
            </div>
            {:else if !pushSupported}
            <div class="s-card s-card-muted">
                <p class="s-hint-text">{tFn('settings.notifications.push.unsupported')}</p>
            </div>
            {/if}
            {#if page.data.user}<MentionSettings />{/if}
        </div>
        {/if}

        <!-- ═══ INSTANCES ════════════════════════════════════════════════════ -->
        {#if activeSection === 'instances'}
        <div class="s-pane" style="--accent: var(--nx-cyan-soft); --accent-bg: rgb(var(--nx-cyan-rgb) / 0.08); --accent-border: rgb(var(--nx-cyan-rgb) / 0.2)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.instances.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.instances.desc')}</p>
                </div>
            </div>

            {#if user}
            <!-- Liste des instances -->
            {#if linkedSlugs.length > 0}
            <div class="s-card" style="padding: 0; overflow: hidden">
                {#each linkedSlugs as slug, i}
                    {@const known = directoryInstances.find(inst => inst.slug === slug)}
                    <div class="s-instance-row {i > 0 ? 'border-top' : ''}">
                        <div class="s-instance-logo">
                            {#if known?.logo_url}
                                <img src={known.logo_url.startsWith('http') ? known.logo_url : known.url.replace(/\/$/, '') + known.logo_url} alt={known.name} />
                            {:else}
                                <span>{slug.charAt(0).toUpperCase()}</span>
                            {/if}
                        </div>
                        <div class="s-instance-info">
                            <div class="s-instance-name">{known?.name ?? slug}</div>
                            <div class="s-instance-url">{known?.url ?? slug + '.nodyx.org'}</div>
                        </div>
                        <button
                            onclick={() => removeInstance(slug)}
                            class="s-danger-btn"
                        >
                            Retirer
                        </button>
                    </div>
                {/each}
            </div>
            {:else}
            <div class="s-empty-state">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.3;margin-bottom:12px">
                    <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
                </svg>
                <p>{tFn('settings.instances.empty')}</p>
                <p style="font-size:11px;opacity:0.5;margin-top:4px">{tFn('settings.instances.empty_hint')}</p>
            </div>
            {/if}

            <!-- Ajouter -->
            {#if directoryInstances.length > 0}
            <div class="s-card">
                <div class="s-row-title" style="margin-bottom:10px">{tFn('settings.instances.add_title')}</div>
                <div class="s-add-instance-row">
                    <div class="s-input-wrap" style="flex:1;position:relative">
                        <input
                            list="directory-slugs"
                            type="text"
                            bind:value={newSlug}
                            placeholder={tFn('settings.instances.placeholder')}
                            onkeydown={(e) => e.key === 'Enter' && addInstance()}
                            class="s-input"
                        />
                        <datalist id="directory-slugs">
                            {#each directoryInstances.filter(i => !linkedSlugs.includes(i.slug)) as inst}
                                <option value={inst.slug}>{inst.name}</option>
                            {/each}
                        </datalist>
                    </div>
                    <button onclick={addInstance} disabled={slugLoading} class="s-primary-btn">
                        {slugLoading ? '…' : tFn('settings.instances.add')}
                    </button>
                </div>
                {#if slugError}
                    <p class="s-field-error">{slugError}</p>
                {/if}
                <p class="s-hint-text" style="margin-top:10px">
                    {tFn('settings.instances.slug_hint', { slug: 'french-godot' })}
                </p>
            </div>
            {/if}
            {/if}
        </div>
        {/if}

        <!-- ═══ SÉCURITÉ 2FA ════════════════════════════════════════════════ -->
        {#if activeSection === 'security' && page.data.user}
        <div class="s-pane" style="--accent: var(--nx-bad); --accent-bg: color-mix(in srgb, var(--nx-bad) 7%, transparent); --accent-border: color-mix(in srgb, var(--nx-bad) 18%, transparent)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.security.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.security.desc')}</p>
                </div>
            </div>

            {#if totpSuccess}
            <div class="s-success-banner">{totpSuccess}</div>
            {/if}

            <!-- Mot de passe (CDC compte, lot A) -->
            {#if pwSuccess}
            <div class="s-success-banner" role="status">{pwSuccess}</div>
            {/if}
            <div class="s-card">
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.security.pw.title')}</div>
                        <div class="s-row-sub">{tFn('settings.security.pw.desc')}</div>
                    </div>
                </div>
                {#if !pwOpen}
                    <div class="s-row-actions">
                        <button onclick={() => { pwOpen = true; pwSuccess = '' }} class="s-primary-btn">{tFn('settings.security.pw.open')}</button>
                    </div>
                {:else}
                    <form class="pw-form" onsubmit={pwSubmit}>
                        <label class="pw-field">
                            <span class="pw-label">{tFn('settings.security.pw.current')}</span>
                            <input type="password" class="s-input" autocomplete="current-password" required maxlength="100" bind:value={pwCurrent} />
                        </label>
                        <label class="pw-field">
                            <span class="pw-label">{tFn('settings.security.pw.new')}</span>
                            <input type="password" class="s-input" autocomplete="new-password" required maxlength="100" bind:value={pwNew} />
                            <span class="s-hint-text">{tFn('settings.security.pw.new_hint')}</span>
                        </label>
                        <label class="pw-field">
                            <span class="pw-label">{tFn('settings.security.pw.confirm')}</span>
                            <input type="password" class="s-input" autocomplete="new-password" required maxlength="100" bind:value={pwConfirm} />
                        </label>
                        {#if totpEnabled}
                        <label class="pw-field">
                            <span class="pw-label">{tFn('settings.security.pw.totp')}</span>
                            <input type="text" class="s-input totp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" bind:value={pwTotp} />
                        </label>
                        {/if}
                        <label class="pw-check">
                            <input type="checkbox" bind:checked={pwLogoutOthers} />
                            <span>
                                <span class="pw-label">{tFn('settings.security.pw.logout_others')}</span>
                                <span class="s-hint-text">{tFn('settings.security.pw.logout_others_hint')}</span>
                            </span>
                        </label>
                        {#if pwError}
                            <div class="s-error-banner" role="alert">{pwError}</div>
                        {/if}
                        <div class="s-row-actions">
                            <button type="submit" disabled={pwLoading} class="s-primary-btn">{pwLoading ? '…' : tFn('settings.security.pw.submit')}</button>
                            <button type="button" onclick={pwReset} class="s-ghost-btn">{tFn('common.cancel')}</button>
                        </div>
                    </form>
                {/if}
            </div>

            <!-- État idle -->
            {#if totpStep === 'idle'}
            <div class="s-card">
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.security.2fa.title')}</div>
                        <div class="s-row-sub">
                            {totpEnabled
                                ? tFn('settings.security.2fa.enabled_desc')
                                : tFn('settings.security.2fa.disabled_desc')}
                        </div>
                    </div>
                    <div class="s-status-pill {totpEnabled ? 'active' : 'inactive'}">
                        <span class="s-status-dot"></span>
                        {totpEnabled ? tFn('common.active') : tFn('common.inactive')}
                    </div>
                </div>
                {#if totpError}
                    <div class="s-error-banner" style="margin-top:12px">{totpError}</div>
                {/if}
                <div class="s-row-actions">
                    {#if totpEnabled}
                        <button
                            onclick={() => { totpStep = 'disable'; totpCode = ''; totpError = '' }}
                            class="s-ghost-danger-btn"
                        >{tFn('settings.security.2fa.disable')}</button>
                    {:else}
                        <button
                            onclick={totpStartSetup}
                            disabled={totpLoading}
                            class="s-primary-btn"
                        >{totpLoading ? '…' : tFn('settings.security.2fa.enable')}</button>
                    {/if}
                </div>
            </div>

            <!-- Setup -->
            {:else if totpStep === 'setup'}
            <div class="s-card totp-setup-card">
                <div class="totp-step">
                    <div class="totp-step-num">1</div>
                    <div class="totp-step-content">
                        <p class="s-row-title">{tFn('settings.security.2fa.step1')}</p>
                        <p class="s-row-sub" style="margin-bottom:16px">{tFn('settings.security.2fa.step1_hint')}</p>
                        {#if totpQr}
                        <div class="totp-qr-wrap">
                            <img src={totpQr} alt={tFn('settings.totp.qr_alt')} />
                        </div>
                        {/if}
                        {#if totpSecret}
                        <details style="margin-top:12px">
                            <summary class="s-hint-text" style="cursor:pointer;user-select:none">{tFn('settings.security.2fa.manual_key')}</summary>
                            <code class="totp-secret">{totpSecret}</code>
                        </details>
                        {/if}
                    </div>
                </div>

                <div class="totp-divider"></div>

                <div class="totp-step">
                    <div class="totp-step-num">2</div>
                    <div class="totp-step-content">
                        <p class="s-row-title">{tFn('settings.security.2fa.step2')}</p>
                        <p class="s-row-sub" style="margin-bottom:12px">{tFn('settings.security.2fa.step2_hint')}</p>
                        {#if totpError}
                            <div class="s-error-banner" style="margin-bottom:10px">{totpError}</div>
                        {/if}
                        <div class="totp-confirm-row">
                            <input
                                type="text"
                                inputmode="numeric"
                                pattern={'[0-9]{6}'}
                                maxlength="6"
                                bind:value={totpCode}
                                placeholder="000000"
                                onkeydown={(e) => e.key === 'Enter' && totpCode.length === 6 && totpConfirm()}
                                class="s-input totp-input"
                            />
                            <button onclick={totpConfirm} disabled={totpLoading || totpCode.length < 6} class="s-primary-btn">
                                {totpLoading ? '…' : tFn('common.enable')}
                            </button>
                            <button onclick={totpCancel} class="s-ghost-btn">{tFn('common.cancel')}</button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Disable -->
            {:else if totpStep === 'disable'}
            <div class="s-card" style="border-color: color-mix(in srgb, var(--nx-bad) 20%, transparent)">
                <p class="s-row-title">{tFn('settings.security.2fa.disable_title')}</p>
                <p class="s-row-sub" style="margin-bottom:16px">{tFn('settings.security.2fa.disable_hint')}</p>
                {#if totpError}
                    <div class="s-error-banner" style="margin-bottom:12px">{totpError}</div>
                {/if}
                <div class="totp-confirm-row">
                    <input
                        type="text"
                        inputmode="numeric"
                        pattern={'[0-9]{6}'}
                        maxlength="6"
                        bind:value={totpCode}
                        placeholder="000000"
                        onkeydown={(e) => e.key === 'Enter' && totpCode.length === 6 && totpDisable()}
                        class="s-input totp-input"
                    />
                    <button onclick={totpDisable} disabled={totpLoading || totpCode.length < 6}
                            class="s-primary-btn" style="background: color-mix(in srgb, var(--nx-bad) 15%, transparent); color: var(--nx-bad); border-color: color-mix(in srgb, var(--nx-bad) 30%, transparent)">
                        {totpLoading ? '…' : tFn('common.disable')}
                    </button>
                    <button onclick={totpCancel} class="s-ghost-btn">{tFn('common.cancel')}</button>
                </div>
            </div>
            {/if}

            <!-- Info -->
            <div class="s-card s-card-muted">
                <p class="s-hint-text">
                    {tFn('settings.security.2fa.privacy')}
                </p>
            </div>
        </div>
        {/if}

        <!-- ═══ SUPPRIMER MON COMPTE (CDC compte, lot B) ═════════════════════ -->
        {#if activeSection === 'account' && page.data.user}
        <div class="s-pane" style="--accent: var(--nx-bad); --accent-bg: color-mix(in srgb, var(--nx-bad) 7%, transparent); --accent-border: color-mix(in srgb, var(--nx-bad) 18%, transparent)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.account.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.account.desc')}</p>
                </div>
            </div>

            {#if closedUntil}
                <div class="s-card" role="status">
                    <p class="s-row-title">{tFn('settings.account.closed_title')}</p>
                    <p class="s-row-sub" style="margin-bottom:14px">{tFn('settings.account.closed_text', { date: closedUntil })}</p>
                    <form method="POST" action="/auth/logout"><button type="submit" class="s-primary-btn">{tFn('settings.account.closed_leave')}</button></form>
                </div>
            {:else if isOwner}
                <div class="s-card">
                    <p class="s-row-title">{tFn('settings.account.owner_title')}</p>
                    <p class="s-row-sub">{tFn('settings.account.owner_text')}</p>
                </div>
            {:else}
                <div class="s-card">
                    <p class="s-row-sub" style="margin-bottom:12px">{tFn('settings.account.intro')}</p>
                    <p class="s-row-title">{tFn('settings.account.goes_title')}</p>
                    <p class="s-row-sub" style="margin-bottom:12px">{tFn('settings.account.goes_text')}</p>
                    <p class="s-row-title">{tFn('settings.account.stays_title')}</p>
                    <p class="s-row-sub">{tFn('settings.account.stays_text')}</p>
                </div>
                <div class="s-card" style="border-color: color-mix(in srgb, var(--nx-bad) 25%, transparent)">
                    <form class="pw-form" onsubmit={closeSubmit}>
                        <label class="pw-field">
                            <span class="pw-label">{tFn('settings.account.password')}</span>
                            <input type="password" class="s-input" autocomplete="current-password" required maxlength="100" bind:value={closePw} />
                        </label>
                        {#if totpEnabled}
                        <label class="pw-field">
                            <span class="pw-label">{tFn('settings.security.pw.totp')}</span>
                            <input type="text" class="s-input totp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" bind:value={closeTotp} />
                        </label>
                        {/if}
                        {#if closeError}<div class="s-error-banner" role="alert">{closeError}</div>{/if}
                        <div class="s-row-actions">
                            <button type="submit" disabled={closeLoading || !closePw} class="s-primary-btn"
                                    style="background: color-mix(in srgb, var(--nx-bad) 15%, transparent); color: var(--nx-bad); border-color: color-mix(in srgb, var(--nx-bad) 35%, transparent)">
                                {closeLoading ? '…' : tFn('settings.account.submit')}
                            </button>
                        </div>
                    </form>
                </div>
            {/if}
        </div>
        {/if}

        <!-- ═══ MESSAGES CHIFFRÉS (sauvegarde de clé E2E) ════════════════════ -->
        {#if activeSection === 'encryption' && page.data.user}
        <div class="s-pane" style="--accent: var(--nx-accent-soft); --accent-bg: rgb(var(--nx-accent-rgb) / 0.08); --accent-border: rgb(var(--nx-accent-rgb) / 0.2)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.encryption.label')}</h2>
                    <p class="s-pane-desc">{tFn('settings.encryption.desc')}</p>
                </div>
            </div>

            {#if (page.data as any).token}
            <div class="s-card">
                <E2EKeyBackup token={(page.data as any).token} mode="manage" />
            </div>
            {/if}
        </div>
        {/if}

        <!-- ═══ NODYX SIGNET ════════════════════════════════════════════════ -->
        {#if activeSection === 'signet' && user}
        <div class="s-pane" style="--accent: var(--nx-warn); --accent-bg: color-mix(in srgb, var(--nx-warn) 7%, transparent); --accent-border: color-mix(in srgb, var(--nx-warn) 20%, transparent)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.signet.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.signet.desc')}</p>
                </div>
            </div>

            <!-- Appareils enregistrés -->
            {#if signetDevicesLoaded}
                {#if signetDevices.length > 0}
                <div class="s-card" style="padding:0;overflow:hidden">
                    {#each signetDevices as device, i (device.id)}
                    <div class="s-instance-row {i > 0 ? 'border-top' : ''}" style="border-color: var(--accent-border)">
                        <div class="s-instance-logo signet-device-logo">◈</div>
                        <div class="s-instance-info">
                            <div class="s-instance-name">{device.label}</div>
                            <div class="s-instance-url">
                                {tFn('settings.signet.registered_at', { date: new Date(device.created_at).toLocaleDateString() })}
                                {#if device.last_used_at}
                                    {tFn('settings.signet.used_at', { date: new Date(device.last_used_at).toLocaleDateString() })}
                                {/if}
                            </div>
                        </div>
                        <button
                            onclick={() => revokeSignetDevice(device.id)}
                            disabled={signetRevoking === device.id}
                            class="s-danger-btn"
                        >{signetRevoking === device.id ? '…' : tFn('common.revoke')}</button>
                    </div>
                    {/each}
                </div>
                {:else}
                <div class="s-empty-state" style="border-color: var(--accent-border)">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.3;margin-bottom:12px">
                        <rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>
                    </svg>
                    <p>{tFn('settings.signet.no_devices')}</p>
                    <p style="font-size:11px;opacity:0.5;margin-top:4px">{tFn('settings.signet.no_devices_hint')}</p>
                </div>
                {/if}
            {:else}
                <div class="s-card s-card-muted">
                    <div class="s-spin" style="margin: 0 auto"></div>
                </div>
            {/if}

            <!-- Générer token -->
            <div class="s-card signet-add-card">
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.signet.add_device')}</div>
                        <div class="s-row-sub">{tFn('settings.signet.add_hint')}</div>
                    </div>
                    <button
                        onclick={generateSignetToken}
                        disabled={signetGenerating}
                        class="s-primary-btn signet-gen-btn"
                    >{signetGenerating ? '…' : tFn('common.generate')}</button>
                </div>

                {#if signetToken}
                <div class="signet-token-block">
                    <p class="s-hint-text" style="margin-bottom:12px">{tFn('settings.signet.qr_hint')}</p>
                    <div class="signet-qr-wrap">
                        <canvas bind:this={signetQrCanvas}></canvas>
                    </div>
                    {#if signetQrLink}
                    <a href={signetQrLink} target="_blank" class="signet-open-link">
                        {tFn('common.open_link')}
                    </a>
                    {/if}
                    <details style="margin-top:16px">
                        <summary class="s-hint-text" style="cursor:pointer;user-select:none">{tFn('settings.signet.manual_token')}</summary>
                        <div class="signet-token-raw">
                            <code>{signetToken}</code>
                            <button onclick={copySignetToken} class="signet-copy-btn {signetCopied ? 'copied' : ''}">
                                {signetCopied ? tFn('common.copied') : tFn('common.copy')}
                            </button>
                        </div>
                    </details>
                    <p class="s-hint-text" style="margin-top:10px;opacity:0.5">{tFn('settings.signet.expiry')}</p>
                </div>
                {/if}
            </div>
        </div>
        {/if}

        <!-- ═══ COMPTES LIÉS ══════════════════════════════════════════════════ -->
        {#if activeSection === 'connected-accounts'}
        <div class="s-pane" style="--accent: var(--nx-accent-2-soft); --accent-bg: rgb(var(--nx-accent-2-rgb) / 0.08); --accent-border: rgb(var(--nx-accent-2-rgb) / 0.2)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.connected.label')}</h2>
                    <p class="s-pane-desc">{tFn('settings.connected.desc')}</p>
                </div>
            </div>

            <div class="s-card" style="padding: 20px">
                <div style="display: flex; gap: 16px; align-items: flex-start;">
                    <div style="width: 44px; height: 44px; border-radius: 10px; background: linear-gradient(135deg,#9146ff,var(--nx-accent-2-strong)); display:flex; align-items:center; justify-content:center; font-size: 22px; flex-shrink: 0;">
                        🎬
                    </div>
                    <div style="flex: 1; min-width: 0;">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap: wrap;">
                            <h3 style="margin: 0; font-size: 16px; font-weight: 600; color: var(--nx-text);">Twitch</h3>
                            {#if twitchLink}
                                <span style="font-size: 11px; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--nx-ok) 15%, transparent); color:var(--nx-ok); border: 1px solid color-mix(in srgb, var(--nx-ok) 30%, transparent);">
                                    {tFn('settings.connected.linked')}
                                </span>
                            {/if}
                        </div>
                        <p style="margin: 6px 0 0; font-size: 13px; color: var(--nx-text-muted); line-height: 1.5;">
                            {#if twitchLink}
                                {tFn('settings.connected.twitch_connected_pre')} <strong style="color:var(--nx-accent-2-soft);">@{twitchLink.twitchLogin}</strong>{tFn('settings.connected.twitch_connected_post')}
                            {:else}
                                {tFn('settings.connected.twitch_unlinked_desc')}
                            {/if}
                        </p>

                        {#if twitchError}
                            <div style="margin-top: 10px; padding: 8px 12px; border-radius: 8px; background: color-mix(in srgb, var(--nx-bad) 12%, transparent); border: 1px solid color-mix(in srgb, var(--nx-bad) 30%, transparent); color: #fca5a5; font-size: 12px;">
                                {twitchError}
                            </div>
                        {/if}

                        <div style="margin-top: 14px; display: flex; gap: 10px; flex-wrap: wrap;">
                            {#if !twitchLoaded}
                                <span style="font-size: 12px; color: var(--nx-text-muted);">{tFn('common.loading')}</span>
                            {:else if twitchLink}
                                <button
                                    onclick={unlinkTwitch}
                                    disabled={twitchUnlinking}
                                    style="font-size: 13px; padding: 8px 14px; border-radius: 8px; background: color-mix(in srgb, var(--nx-bad) 12%, transparent); border: 1px solid color-mix(in srgb, var(--nx-bad) 30%, transparent); color: #fca5a5; cursor: pointer; transition: background 0.15s;"
                                    onmouseenter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'color-mix(in srgb, var(--nx-bad) 20%, transparent)' }}
                                    onmouseleave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'color-mix(in srgb, var(--nx-bad) 12%, transparent)' }}
                                >
                                    {twitchUnlinking ? tFn('settings.connected.unlinking') : tFn('settings.connected.unlink_twitch')}
                                </button>
                            {:else if !twitchConfigured}
                                <p class="twitch-off">{tFn('settings.connected.not_configured')}</p>
                            {:else}
                                <button
                                    onclick={connectTwitch}
                                    disabled={twitchConnecting}
                                    style="font-size: 13px; font-weight: 500; padding: 8px 16px; border-radius: 8px; background: var(--nx-accent-2-strong); border: 1px solid var(--nx-accent-2-strong); color: var(--nx-text); cursor: pointer; transition: background 0.15s; display: inline-flex; align-items: center; gap: 8px;"
                                    onmouseenter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--nx-accent-deep)' }}
                                    onmouseleave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--nx-accent-2-strong)' }}
                                >
                                    {#if twitchConnecting}
                                        <span style="display: inline-block; animation: spin 1s linear infinite;">◌</span> {tFn('settings.connected.redirecting')}
                                    {:else}
                                        {tFn('settings.connected.link_twitch')}
                                    {/if}
                                </button>
                            {/if}
                        </div>

                        {#if twitchLoaded && twitchLink}
                            <div class="live-share">
                                <label class="live-share-row">
                                    <input type="checkbox" checked={liveShare} disabled={liveSaving || !liveAvailable}
                                           onchange={(e) => toggleLiveShare((e.currentTarget as HTMLInputElement).checked)} />
                                    <span>
                                        <b>{tFn('settings.live.label')}</b>
                                        <small>{liveAvailable ? tFn('settings.live.help') : tFn('settings.live.unavailable')}</small>
                                    </span>
                                </label>
                                {#if liveError}<p class="live-share-err" role="alert">{liveError}</p>{/if}
                            </div>
                        {/if}
                    </div>
                </div>
            </div>

            {#if twitchToast}
                <div style="position: fixed; bottom: 24px; right: 24px; padding: 12px 18px; border-radius: 10px; background: color-mix(in srgb, var(--nx-ok) 18%, transparent); border: 1px solid color-mix(in srgb, var(--nx-ok) 40%, transparent); color: var(--nx-ok); font-size: 14px; box-shadow: 0 4px 16px color-mix(in srgb, var(--nx-text) 5%, transparent); z-index: 1000;">
                    {twitchToast}
                </div>
            {/if}
        </div>
        {/if}

        <!-- ═══ SONS ══════════════════════════════════════════════════════════ -->
        {#if activeSection === 'sounds'}
        <div class="s-pane" style="--accent: var(--nx-warn); --accent-bg: color-mix(in srgb, var(--nx-warn) 8%, transparent); --accent-border: color-mix(in srgb, var(--nx-warn) 20%, transparent)">
            <div class="s-pane-header">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">{tFn('settings.sounds.title')}</h2>
                    <p class="s-pane-desc">{tFn('settings.sounds.desc')}</p>
                </div>
            </div>

            <!-- Master toggle -->
            <div class="s-card">
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.sounds.enabled')}</div>
                        <div class="s-row-sub">{tFn('settings.sounds.enabled_desc')}</div>
                    </div>
                    <button
                        onclick={() => soundSettings.update(s => ({ ...s, enabled: !s.enabled }))}
                        class="s-toggle {sounds.enabled ? 'on' : 'off'}"
                        aria-label={tFn('settings.sounds.enable_aria')}
                    >
                        <span class="s-toggle-thumb"></span>
                    </button>
                </div>

                <!-- Volume slider -->
                {#if sounds.enabled}
                <div class="s-row" style="margin-top: 8px; align-items: center; gap: 12px">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.sounds.volume')}</div>
                    </div>
                    <div class="sound-volume-wrap">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--nx-text-muted);flex-shrink:0">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
                        </svg>
                        <input
                            type="range" min="0" max="1" step="0.05"
                            value={sounds.volume}
                            oninput={(e) => soundSettings.update(s => ({ ...s, volume: parseFloat((e.target as HTMLInputElement).value) }))}
                            class="sound-slider"
                        />
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--nx-warn);flex-shrink:0">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>
                        </svg>
                        <span class="sound-vol-label">{Math.round(sounds.volume * 100)}%</span>
                    </div>
                </div>
                {/if}
            </div>

            <!-- Per-type toggles -->
            {#if sounds.enabled}
            <div class="s-card">
                <!-- Message -->
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.sounds.msg_title')}</div>
                        <div class="s-row-sub">{tFn('settings.sounds.msg_desc')}</div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center">
                        <button onclick={() => testSound('message')} class="sound-test-btn" title={tFn('settings.sounds.test')}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polygon points="5 3 19 12 5 21 5 3"/>
                            </svg>
                        </button>
                        <button
                            onclick={() => soundSettings.update(s => ({ ...s, message: !s.message }))}
                            class="s-toggle {sounds.message ? 'on' : 'off'}"
                            aria-label={tFn('settings.sounds.msg_aria')}
                        >
                            <span class="s-toggle-thumb"></span>
                        </button>
                    </div>
                </div>

                <div class="s-divider"></div>

                <!-- Mention -->
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.sounds.mention_title')}</div>
                        <div class="s-row-sub">{tFn('settings.sounds.mention_desc')}</div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center">
                        <button onclick={() => testSound('mention')} class="sound-test-btn" title={tFn('settings.sounds.test')}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polygon points="5 3 19 12 5 21 5 3"/>
                            </svg>
                        </button>
                        <button
                            onclick={() => soundSettings.update(s => ({ ...s, mention: !s.mention }))}
                            class="s-toggle {sounds.mention ? 'on' : 'off'}"
                            aria-label={tFn('settings.sounds.mention_aria')}
                        >
                            <span class="s-toggle-thumb"></span>
                        </button>
                    </div>
                </div>

                <div class="s-divider"></div>

                <!-- DM -->
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.sounds.dm_title')}</div>
                        <div class="s-row-sub">{tFn('settings.sounds.dm_desc')}</div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center">
                        <button onclick={() => testSound('dm')} class="sound-test-btn" title={tFn('settings.sounds.test')}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polygon points="5 3 19 12 5 21 5 3"/>
                            </svg>
                        </button>
                        <button
                            onclick={() => soundSettings.update(s => ({ ...s, dm: !s.dm }))}
                            class="s-toggle {sounds.dm ? 'on' : 'off'}"
                            aria-label={tFn('settings.sounds.dm_aria')}
                        >
                            <span class="s-toggle-thumb"></span>
                        </button>
                    </div>
                </div>
            </div>
            {/if}

            <!-- ── Sous-section : Notifications Streamer (Twitch) ── -->
            {#if isStreamerNotifVisible()}
            {@const cur = $streamerNotifSettings}
            <div class="s-pane-header" style="margin-top: 28px; --accent:var(--nx-accent-2); --accent-bg:rgba(168,85,247,0.10); --accent-border:rgba(168,85,247,0.25)">
                <div class="s-pane-icon" style="background: var(--accent-bg); border-color: var(--accent-border); color: var(--accent)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
                    </svg>
                </div>
                <div>
                    <h2 class="s-pane-title">Notifications Streamer (Twitch)</h2>
                    <p class="s-pane-desc">{tFn('settings.streamer.desc')}</p>
                </div>
            </div>

            <div class="s-card">
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.streamer.enabled')}</div>
                        <div class="s-row-sub">{tFn('settings.streamer.master_desc')}</div>
                    </div>
                    <button
                        onclick={() => streamerNotifSettings.update(s => ({ ...s, masterEnabled: !s.masterEnabled }))}
                        class="s-toggle {cur.masterEnabled ? 'on' : 'off'}"
                        aria-label={tFn('settings.streamer.master_aria')}>
                        <span class="s-toggle-thumb"></span>
                    </button>
                </div>

                {#if cur.masterEnabled}
                <div class="s-row" style="margin-top: 8px; align-items: center; gap: 12px">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.sounds.volume')}</div>
                    </div>
                    <div class="sound-volume-wrap">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--nx-text-muted);flex-shrink:0">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
                        </svg>
                        <input
                            type="range" min="0" max="1" step="0.05"
                            value={cur.volume}
                            oninput={(e) => streamerNotifSettings.update(s => ({ ...s, volume: parseFloat((e.target as HTMLInputElement).value) }))}
                            class="sound-slider"
                        />
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--nx-accent-2);flex-shrink:0">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>
                        </svg>
                        <span class="sound-vol-label">{Math.round(cur.volume * 100)}%</span>
                    </div>
                </div>
                {/if}
            </div>

            {#if cur.masterEnabled}
            <div class="s-card">
                {#each STREAMER_EVENT_ROWS as ev, i (ev.key)}
                {@const evCfg = cur.events[ev.key]}
                {#if i > 0}<div class="s-divider"></div>{/if}
                <div class="s-row">
                    <div class="s-row-info">
                        <div class="s-row-title">{tFn('settings.streamer.ev.' + ev.id + '.label')}</div>
                        <div class="s-row-sub">{tFn('settings.streamer.ev.' + ev.id + '.sub')}</div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                        <select
                            value={evCfg.preset}
                            onchange={(e) => {
                                const v = (e.target as HTMLSelectElement).value as typeof evCfg.preset
                                streamerNotifSettings.update(s => ({ ...s, events: { ...s.events, [ev.key]: { ...s.events[ev.key], preset: v } } }))
                            }}
                            class="streamer-preset-select"
                            aria-label={tFn('settings.streamer.sound_of', { label: tFn('settings.streamer.ev.' + ev.id + '.label') })}>
                            {#each STREAMER_PRESETS as p (p.key)}
                                <option value={p.key}>{p.emoji} {p.label}</option>
                            {/each}
                        </select>
                        <button onclick={() => testStreamerNotif(ev.key)} class="sound-test-btn" title={tFn('settings.streamer.test')}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polygon points="5 3 19 12 5 21 5 3"/>
                            </svg>
                        </button>
                        <button
                            onclick={() => streamerNotifSettings.update(s => ({ ...s, events: { ...s.events, [ev.key]: { ...s.events[ev.key], enabled: !s.events[ev.key].enabled } } }))}
                            class="s-toggle {evCfg.enabled ? 'on' : 'off'}"
                            aria-label={tFn('settings.streamer.enable_of', { label: tFn('settings.streamer.ev.' + ev.id + '.label') })}>
                            <span class="s-toggle-thumb"></span>
                        </button>
                    </div>
                </div>
                {/each}
            </div>
            {/if}
            {/if}

            <div class="s-card s-card-muted">
                <p class="s-hint-text">{tFn('settings.sounds.hint')}</p>
            </div>
        </div>
        {/if}

        <!-- ═══ LANGUE ════════════════════════════════════════════════════════ -->
    </div>
</div>

<!-- ══════════════════════════════════════════════════════════════════════════
     STYLES
     ══════════════════════════════════════════════════════════════════════════ -->
<style>
/* ── Root layout ─────────────────────────────────────────────────────────── */
.settings-root {
    display: flex;
    /* racine transparente : la feuille thémée peint le fond (réglages de zone respectés) */
    flex: 1 0 auto;
    min-height: calc(100dvh - 48px);
    color: var(--nx-text);
}

/* ── Sidebar ─────────────────────────────────────────────────────────────── */
.settings-sidebar {
    width: 240px;
    min-width: 240px;
    display: flex;
    flex-direction: column;
    background: var(--nx-surface);
    border-right: 1px solid color-mix(in srgb, var(--nx-text) 5%, transparent);
    position: sticky;
    /* 0 et non 48px : depuis le contenant flottant, c'est la feuille qui défile, plus le
       document sous une barre fixe de 48px. Le décalage laissait un vide au-dessus. */
    top: 0;
    height: calc(100dvh - 48px);
    overflow-y: auto;
    scrollbar-width: thin;
}

.sb-header {
    padding: 14px 16px 14px;
    border-bottom: 1px solid color-mix(in srgb, var(--nx-text) 4%, transparent);
}

.sb-back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--nx-text-muted);
    text-decoration: none;
    transition: color 150ms;
    margin-bottom: 14px;
}
.sb-back:hover { color: var(--nx-text-muted); }

.sb-title-block { display: flex; flex-direction: column; gap: 2px; }
.sb-eyebrow {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--nx-text-muted);
    font-weight: 600;
}
.sb-title {
    font-size: 18px;
    font-weight: 800;
    color: var(--nx-text);
    font-family: 'Space Grotesk', sans-serif;
    letter-spacing: -0.02em;
    margin: 0;
}

.sb-nav {
    flex: 1;
    padding: 12px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.sb-section-label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--nx-text-muted);
    font-weight: 700;
    padding: 0 8px;
    margin-bottom: 4px;
}

.sb-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: var(--nx-text-muted);
    cursor: pointer;
    transition: all 150ms;
    text-align: left;
    width: 100%;
    position: relative;
}
.sb-item:hover { background: color-mix(in srgb, var(--nx-text) 4%, transparent); color: var(--nx-text-muted); }
.sb-item.active {
    background: rgb(var(--nx-accent-rgb) / 0.12);
    color: var(--nx-text);
}
.sb-item.active .sb-icon { opacity: 1; }

.sb-icon {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    opacity: 0.7;
    transition: opacity 150ms;
    border: 1px solid transparent;
}
.sb-item:hover .sb-icon, .sb-item.active .sb-icon { opacity: 1; }

.sb-label {
    font-size: 13px;
    font-weight: 500;
    flex: 1;
}

.sb-badge {
    font-size: 10px;
    font-weight: 700;
    background: rgb(var(--nx-accent-rgb) / 0.2);
    color: var(--nx-header-accent);
    padding: 1px 6px;
    border-radius: 5px;
    min-width: 18px;
    text-align: center;
}

.sb-badge-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
}

.sb-footer {
    padding: 12px 16px;
    border-top: 1px solid color-mix(in srgb, var(--nx-text) 4%, transparent);
    display: flex;
    align-items: center;
    justify-content: space-between;
}
.sb-version { font-size: 11px; color: var(--nx-text-muted); font-family: monospace; }
.sb-docs-link { font-size: 11px; color: var(--nx-text-muted); text-decoration: none; transition: color 150ms; }
.sb-docs-link:hover { color: var(--nx-accent); }

/* ── Main content ────────────────────────────────────────────────────────── */
.settings-main {
    flex: 1;
    padding: 24px 32px 60px;
    min-height: 100%;
}

/* ── Section pane ────────────────────────────────────────────────────────── */
.s-pane { display: flex; flex-direction: column; gap: 16px; }

.s-pane-header {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 4px;
}

.s-pane-icon {
    width: 48px;
    height: 48px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    border: 1px solid var(--accent-border);
}

.s-pane-title {
    font-size: 20px;
    font-weight: 800;
    color: var(--nx-text);
    font-family: 'Space Grotesk', sans-serif;
    letter-spacing: -0.02em;
    margin: 0 0 4px 0;
    line-height: 1.2;
}

.s-pane-desc {
    font-size: 13px;
    color: var(--nx-text-muted);
    line-height: 1.5;
    margin: 0;
}

/* ── Cards ───────────────────────────────────────────────────────────────── */
.s-card {
    background: color-mix(in srgb, var(--nx-text) 2.5%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-text) 6%, transparent);
    border-radius: 8px;
    padding: 20px;
}
.s-card-muted {
    background: transparent;
    border-color: color-mix(in srgb, var(--nx-text) 4%, transparent);
}

/* ── Rows ────────────────────────────────────────────────────────────────── */
.s-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
}
.s-row-info { flex: 1; }
.s-row-title { font-size: 14px; font-weight: 600; color: var(--nx-text); margin-bottom: 3px; }
.s-row-sub { font-size: 12px; color: var(--nx-text-muted); line-height: 1.5; }
.s-row-actions { margin-top: 16px; display: flex; gap: 8px; }

/* ── Toggle ──────────────────────────────────────────────────────────────── */
.s-toggle {
    width: 44px;
    height: 24px;
    border-radius: 5px;
    position: relative;
    cursor: pointer;
    border: none;
    transition: background 200ms;
    flex-shrink: 0;
}
.s-toggle.on  { background: var(--nx-accent); }
.s-toggle.off { background: color-mix(in srgb, var(--nx-text) 10%, transparent); }
.s-toggle:disabled { opacity: 0.4; cursor: not-allowed; }

.s-toggle-thumb {
    position: absolute;
    top: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: white;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: left 200ms cubic-bezier(.4,0,.2,1);
}
.s-toggle.on  .s-toggle-thumb { left: 23px; }
.s-toggle.off .s-toggle-thumb { left: 3px; }

/* ── Status pill ─────────────────────────────────────────────────────────── */
.s-status-pill {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    padding: 5px 12px;
    border-radius: 5px;
    flex-shrink: 0;
}
.s-status-pill.active  { background: color-mix(in srgb, var(--nx-ok) 10%, transparent); color: var(--nx-ok); border: 1px solid color-mix(in srgb, var(--nx-ok) 20%, transparent); }
.s-status-pill.inactive { background: color-mix(in srgb, var(--nx-text) 10%, transparent); color: var(--nx-text-muted); border: 1px solid color-mix(in srgb, var(--nx-text) 15%, transparent); }

.s-status-dot {
    width: 7px; height: 7px; border-radius: 50%;
    background: currentColor;
    animation: none;
}
.s-status-pill.active .s-status-dot { animation: pulse-dot 2s ease-in-out infinite; }

@keyframes pulse-dot {
    0%, 100% { opacity: 1; transform: scale(1); }
    50%       { opacity: 0.6; transform: scale(0.85); }
}

/* ── Buttons ─────────────────────────────────────────────────────────────── */
.s-primary-btn {
    padding: 8px 18px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 600;
    background: rgb(var(--nx-accent-rgb) / 0.15);
    color: var(--nx-header-accent);
    border: 1px solid rgb(var(--nx-accent-rgb) / 0.3);
    cursor: pointer;
    transition: all 150ms;
    flex-shrink: 0;
}
.s-primary-btn:hover:not(:disabled) {
    background: rgb(var(--nx-accent-rgb) / 0.25);
    border-color: rgb(var(--nx-accent-rgb) / 0.5);
    color: var(--nx-text);
}
.s-primary-btn:disabled { opacity: 0.4; cursor: not-allowed; }

.s-ghost-btn {
    padding: 8px 14px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 500;
    background: transparent;
    color: var(--nx-text-muted);
    border: none;
    cursor: pointer;
    transition: color 150ms;
}
.s-ghost-btn:hover { color: var(--nx-text-muted); }

.s-ghost-danger-btn {
    padding: 7px 14px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    background: color-mix(in srgb, var(--nx-bad) 7%, transparent);
    color: var(--nx-bad);
    border: 1px solid color-mix(in srgb, var(--nx-bad) 20%, transparent);
    cursor: pointer;
    transition: all 150ms;
}
.s-ghost-danger-btn:hover { background: color-mix(in srgb, var(--nx-bad) 14%, transparent); }

.s-danger-btn {
    font-size: 11px;
    font-weight: 600;
    padding: 5px 12px;
    border-radius: 7px;
    background: color-mix(in srgb, var(--nx-bad) 7%, transparent);
    color: var(--nx-bad);
    border: 1px solid color-mix(in srgb, var(--nx-bad) 18%, transparent);
    cursor: pointer;
    transition: all 150ms;
    flex-shrink: 0;
}
.s-danger-btn:hover { background: color-mix(in srgb, var(--nx-bad) 14%, transparent); }

/* ── Input ───────────────────────────────────────────────────────────────── */
.s-input {
    width: 100%;
    padding: 9px 14px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--nx-text) 4%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-text) 8%, transparent);
    color: var(--nx-text);
    font-size: 13px;
    outline: none;
    transition: border-color 150ms;
}
.s-input::placeholder { color: var(--nx-text-muted); }
/* Mot de passe (CDC compte, lot A) */
.pw-form  { display: flex; flex-direction: column; gap: 14px; margin-top: 14px; max-width: 420px; }
.pw-field { display: flex; flex-direction: column; gap: 6px; }
.pw-label { font-size: 13px; font-weight: 600; color: var(--nx-text); }
.pw-check { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.pw-check > span { display: flex; flex-direction: column; gap: 2px; }
.pw-check input { margin-top: 3px; }
.s-input:focus { border-color: rgb(var(--nx-accent-rgb) / 0.5); background: color-mix(in srgb, var(--nx-text) 6%, transparent); }

/* ── Banners ─────────────────────────────────────────────────────────────── */
.s-info-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
    padding: 10px 14px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--nx-text) 3%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-text) 6%, transparent);
    font-size: 12px;
    color: var(--nx-text-muted);
}
.s-error-banner {
    padding: 10px 14px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--nx-bad) 7%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-bad) 20%, transparent);
    font-size: 12px;
    color: var(--nx-bad);
}
.s-success-banner {
    padding: 12px 16px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--nx-ok) 7%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-ok) 20%, transparent);
    font-size: 13px;
    color: var(--nx-ok);
    font-weight: 500;
}

.s-hint-text { font-size: 12px; color: var(--nx-text-muted); line-height: 1.6; margin: 0; }
:global(.s-hint-text code) { color: var(--nx-accent); background: rgb(var(--nx-accent-rgb) / 0.1); padding: 1px 5px; border-radius: 4px; }

.s-field-error { font-size: 11px; color: var(--nx-bad); margin-top: 6px; }

/* ── Empty state ─────────────────────────────────────────────────────────── */
.s-empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 32px 24px;
    border-radius: 8px;
    border: 1px dashed color-mix(in srgb, var(--nx-text) 7%, transparent);
    color: var(--nx-text-muted);
    font-size: 13px;
    text-align: center;
}

/* ── Instances ───────────────────────────────────────────────────────────── */
.s-instance-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 16px;
}
.s-instance-row.border-top { border-top: 1px solid color-mix(in srgb, var(--nx-text) 5%, transparent); }

.s-instance-logo {
    width: 36px;
    height: 36px;
    border-radius: 6px;
    background: rgb(var(--nx-accent-rgb) / 0.12);
    border: 1px solid rgb(var(--nx-accent-rgb) / 0.2);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    flex-shrink: 0;
    font-size: 13px;
    font-weight: 800;
    color: var(--nx-accent-soft);
}
.s-instance-logo img { width: 100%; height: 100%; object-fit: cover; }

.s-instance-info { flex: 1; min-width: 0; }
.s-instance-name { font-size: 13px; font-weight: 600; color: var(--nx-text); }
.s-instance-url  { font-size: 11px; color: var(--nx-text-muted); font-family: monospace; margin-top: 1px; }

.s-add-instance-row { display: flex; gap: 8px; }

/* ── TOTP ────────────────────────────────────────────────────────────────── */
.totp-setup-card { padding: 0; overflow: hidden; }
.totp-step {
    display: flex;
    gap: 16px;
    padding: 20px;
}
.totp-step-num {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: rgb(var(--nx-accent-rgb) / 0.15);
    border: 1px solid rgb(var(--nx-accent-rgb) / 0.3);
    color: var(--nx-accent-soft);
    font-size: 12px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 2px;
}
.totp-step-content { flex: 1; }
.totp-divider { height: 1px; background: color-mix(in srgb, var(--nx-text) 5%, transparent); margin: 0; }
.totp-qr-wrap {
    display: inline-block;
    padding: 12px;
    background: white;
    border-radius: 12px;
}
.totp-qr-wrap img { width: 160px; height: 160px; display: block; }
.totp-secret {
    display: block;
    margin-top: 10px;
    font-size: 11px;
    font-family: monospace;
    color: var(--nx-accent-soft);
    background: rgb(var(--nx-accent-rgb) / 0.08);
    padding: 10px 14px;
    border-radius: 8px;
    border: 1px solid rgb(var(--nx-accent-rgb) / 0.15);
    word-break: break-all;
    line-height: 1.6;
}
.totp-confirm-row { display: flex; gap: 8px; align-items: center; }
.totp-input { width: 120px !important; text-align: center; font-family: monospace; font-size: 18px; letter-spacing: 0.15em; }

/* ── Signet ──────────────────────────────────────────────────────────────── */
.signet-device-logo {
    background: color-mix(in srgb, var(--nx-warn) 8%, transparent);
    border-color: color-mix(in srgb, var(--nx-warn) 20%, transparent);
    color: var(--nx-warn);
    font-size: 16px;
}
.signet-add-card { border-color: color-mix(in srgb, var(--nx-warn) 15%, transparent); background: color-mix(in srgb, var(--nx-warn) 3%, transparent); }
.signet-gen-btn  {
    background: color-mix(in srgb, var(--nx-warn) 12%, transparent);
    color: var(--nx-warn);
    border-color: color-mix(in srgb, var(--nx-warn) 30%, transparent);
}
.signet-gen-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--nx-warn) 20%, transparent);
    border-color: color-mix(in srgb, var(--nx-warn) 50%, transparent);
    color: var(--nx-warn);
}
.signet-token-block {
    margin-top: 18px;
    padding-top: 18px;
    border-top: 1px solid color-mix(in srgb, var(--nx-warn) 10%, transparent);
}
.signet-qr-wrap {
    display: inline-block;
    padding: 12px;
    border-radius: 8px;
    background: #ffffff;  /* fond du QR : blanc, comme le QR lui-même */
    border: 1px solid color-mix(in srgb, var(--nx-warn) 20%, transparent);
}
.signet-open-link {
    display: inline-block;
    margin-top: 12px;
    font-size: 12px;
    color: var(--nx-warn);
    background: color-mix(in srgb, var(--nx-warn) 8%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-warn) 20%, transparent);
    padding: 6px 14px;
    border-radius: 8px;
    text-decoration: none;
    transition: all 150ms;
}
.signet-open-link:hover { background: color-mix(in srgb, var(--nx-warn) 15%, transparent); }
.signet-token-raw {
    margin-top: 10px;
    display: flex;
    align-items: center;
    gap: 10px;
    background: color-mix(in srgb, var(--nx-text) 5%, transparent);
    border: 1px solid color-mix(in srgb, var(--nx-warn) 15%, transparent);
    padding: 10px 14px;
    border-radius: 6px;
}
.signet-token-raw code {
    flex: 1;
    font-size: 11px;
    font-family: monospace;
    color: var(--nx-warn);
    word-break: break-all;
}
.signet-copy-btn {
    font-size: 11px;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, var(--nx-text) 10%, transparent);
    background: transparent;
    color: var(--nx-text-muted);
    cursor: pointer;
    transition: all 150ms;
    flex-shrink: 0;
}
.signet-copy-btn.copied { color: var(--nx-ok); border-color: color-mix(in srgb, var(--nx-ok) 30%, transparent); }



/* ── Sons ────────────────────────────────────────────────────────────────── */
.sound-volume-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    max-width: 240px;
}
.sound-slider {
    flex: 1;
    -webkit-appearance: none;
    appearance: none;
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--nx-warn) calc(var(--val, 50) * 1%), color-mix(in srgb, var(--nx-text) 10%, transparent) calc(var(--val, 50) * 1%));
    outline: none;
    cursor: pointer;
}
.sound-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--nx-warn);
    cursor: pointer;
    box-shadow: 0 0 6px color-mix(in srgb, var(--nx-warn) 50%, transparent);
    transition: box-shadow 0.15s;
}
.sound-slider:hover::-webkit-slider-thumb { box-shadow: 0 0 10px color-mix(in srgb, var(--nx-warn) 70%, transparent); }
.sound-vol-label { font-size: 12px; font-weight: 600; color: var(--nx-warn); min-width: 32px; text-align: right; }
.sound-test-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, var(--nx-warn) 20%, transparent);
    background: color-mix(in srgb, var(--nx-warn) 8%, transparent);
    color: var(--nx-warn);
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s;
}
.sound-test-btn:hover { background: color-mix(in srgb, var(--nx-warn) 16%, transparent); border-color: color-mix(in srgb, var(--nx-warn) 35%, transparent); }
.s-divider { border: none; border-top: 1px solid color-mix(in srgb, var(--nx-text) 5%, transparent); margin: 10px 0; }

/* Streamer notif preset selector */
.streamer-preset-select {
    background: color-mix(in srgb, var(--nx-text) 5%, transparent);
    border: 1px solid rgba(168, 85, 247, 0.30);
    color: var(--nx-text);
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 12px;
    outline: none;
    transition: border-color 0.15s;
}
.streamer-preset-select:focus { border-color: rgba(168, 85, 247, 0.6); }

/* ── Spinner ─────────────────────────────────────────────────────────────── */
.s-spin {
    width: 16px;
    height: 16px;
    border: 2px solid color-mix(in srgb, var(--nx-text) 10%, transparent);
    border-top-color: var(--nx-accent-soft);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
    display: block;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* ── Responsive ──────────────────────────────────────────────────────────── */
@media (max-width: 768px) {
    .settings-root { flex-direction: column; }
    .settings-sidebar {
        width: 100%;
        min-width: unset;
        height: auto;
        position: static;
        border-right: none;
        border-bottom: 1px solid color-mix(in srgb, var(--nx-text) 5%, transparent);
    }
    .sb-nav { flex-direction: row; flex-wrap: wrap; padding: 8px; gap: 4px; }
    .sb-section-label { display: none; }
    .sb-item { flex: 0 0 auto; padding: 8px 12px; }
    .sb-label { display: none; }
    .sb-footer { display: none; }
    .settings-main { padding: 20px 16px 40px; }
}
    .live-share { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--nx-border); }
    .live-share-row { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; }
    .live-share-row input { margin-top: 3px; accent-color: var(--nx-header-accent); }
    .live-share-row input:disabled { cursor: not-allowed; }
    .live-share-row b { display: block; font-size: 14px; color: var(--nx-text); }
    .live-share-row small { display: block; font-size: 12.5px; color: var(--nx-text-muted); line-height: 1.5; margin-top: 2px; }
    .live-share-err { margin: 8px 0 0; font-size: 12.5px; color: var(--nx-bad, #b42318); }
    .twitch-off { margin: 0; font-size: 13px; color: var(--nx-text-muted); line-height: 1.5; }
</style>
