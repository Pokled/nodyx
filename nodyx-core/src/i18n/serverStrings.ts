// ── i18n backend : le strict nécessaire ─────────────────────────────────────
//
// Contrairement à une erreur API (le frontend peut toujours la retraduire, ou
// afficher son propre message de repli), un email ou une notification push
// partent définitivement dans la langue choisie ici : une fois envoyés, ils ne
// sont plus rattrapables. C'est le seul texte que le core doit traduire
// lui-même — tout le reste (erreurs API, notifications in-app, logs d'audit)
// reste du texte technique ou du structuré traduit côté frontend.
//
// FR + EN seulement, comme le frontend : les autres langues de la communauté
// (de/es/it/pt/nl) retombent sur EN, cf i18n:parity:check côté nodyx-frontend.

export type ServerLocale = 'fr' | 'en'

const SUPPORTED: readonly ServerLocale[] = ['fr', 'en']

// Résout la langue effective d'un envoi serveur.
// Ordre : locale de l'utilisateur (si connue et supportée) -> langue de
// l'instance (si supportée) -> français (comportement historique, zéro
// régression pour les instances qui n'ont rien configuré).
export function resolveServerLocale(
  userLocale?: string | null,
  instanceLanguage?: string | null
): ServerLocale {
  const u = normalize(userLocale)
  if (u) return u
  const i = normalize(instanceLanguage)
  if (i) return i
  return 'fr'
}

function normalize(raw?: string | null): ServerLocale | null {
  if (!raw) return null
  const short = raw.slice(0, 2).toLowerCase() as ServerLocale
  return SUPPORTED.includes(short) ? short : null
}

interface VerifyEmailStrings {
  subject:      (community: string) => string
  textBody:     (username: string, community: string, verifyUrl: string) => string
  htmlTitle:    string
  htmlGreeting: (username: string) => string
  htmlIntro:    (community: string) => string
  htmlCta:      string
  htmlInfoLabel: string
  htmlInfoExpiry: string
  htmlInfoOnce:   string
  htmlIgnore:     string
  htmlFallback:   string
}

interface ResetEmailStrings {
  subject:        (community: string) => string
  textBody:       (username: string, community: string, resetUrl: string) => string
  htmlTitle:      string
  htmlGreeting:   (username: string) => string
  htmlIntro:      string
  htmlCta:        string
  htmlSecurityLabel: string
  htmlInfoExpiry:    string
  htmlInfoOnce:      string
  htmlInfoSessions:  string
  htmlIgnore:        string
  htmlFallback:      string
}

interface PushStrings {
  mentionTitle: (username: string) => string
}

const VERIFY_EMAIL: Record<ServerLocale, VerifyEmailStrings> = {
  fr: {
    subject:  (c) => `Confirme ton adresse email · ${c}`,
    textBody: (u, c, url) => `Bonjour ${u},\n\nMerci de t'être inscrit sur ${c} !\n\nClique sur ce lien pour activer ton compte (valable 24 heures) :\n${url}\n\nSi tu n'es pas à l'origine de cette inscription, ignore cet email.\n\nL'équipe ${c}`,
    htmlTitle:    'Confirme ton adresse email',
    htmlGreeting: (u) => `Bonjour <strong style="color:#c8c4bc;">${u}</strong>,`,
    htmlIntro:    (c) => `Merci de rejoindre <strong style="color:#c8c4bc;">${c}</strong> ! Clique sur le bouton ci-dessous pour activer ton compte.`,
    htmlCta:      'Activer mon compte',
    htmlInfoLabel:  'Informations',
    htmlInfoExpiry: 'Ce lien expire dans <strong style="color:#c8c4bc;">24 heures</strong>',
    htmlInfoOnce:   'Il ne peut être utilisé <strong style="color:#c8c4bc;">qu\'une seule fois</strong>',
    htmlIgnore:     'Si tu n\'es pas à l\'origine de cette inscription, ignore simplement cet email.',
    htmlFallback:   'Si le bouton ne fonctionne pas, copie ce lien dans ton navigateur :',
  },
  en: {
    subject:  (c) => `Confirm your email address · ${c}`,
    textBody: (u, c, url) => `Hi ${u},\n\nThanks for signing up on ${c}!\n\nClick this link to activate your account (valid for 24 hours):\n${url}\n\nIf you didn't sign up for this, just ignore this email.\n\nThe ${c} team`,
    htmlTitle:    'Confirm your email address',
    htmlGreeting: (u) => `Hi <strong style="color:#c8c4bc;">${u}</strong>,`,
    htmlIntro:    (c) => `Thanks for joining <strong style="color:#c8c4bc;">${c}</strong>! Click the button below to activate your account.`,
    htmlCta:      'Activate my account',
    htmlInfoLabel:  'Details',
    htmlInfoExpiry: 'This link expires in <strong style="color:#c8c4bc;">24 hours</strong>',
    htmlInfoOnce:   'It can only be used <strong style="color:#c8c4bc;">once</strong>',
    htmlIgnore:     'If you didn\'t sign up for this, just ignore this email.',
    htmlFallback:   'If the button doesn\'t work, copy this link into your browser:',
  },
}

const RESET_EMAIL: Record<ServerLocale, ResetEmailStrings> = {
  fr: {
    subject:  (c) => `Réinitialisation de ton mot de passe · ${c}`,
    textBody: (u, c, url) => `Bonjour ${u},\n\nTu as demandé la réinitialisation de ton mot de passe sur ${c}.\n\nClique sur ce lien pour choisir un nouveau mot de passe (valable 1 heure) :\n${url}\n\nSi tu n'es pas à l'origine de cette demande, ignore simplement cet email : ton mot de passe restera inchangé.\n\nCe lien ne peut être utilisé qu'une seule fois.\n\nL'équipe ${c}`,
    htmlTitle:    'Réinitialisation du mot de passe',
    htmlGreeting: (u) => `Bonjour <strong style="color:#c8c4bc;">${u}</strong>,`,
    htmlIntro:    'Tu as demandé la réinitialisation de ton mot de passe. Clique sur le bouton ci-dessous pour en choisir un nouveau.',
    htmlCta:      'Réinitialiser mon mot de passe',
    htmlSecurityLabel: '🔒 Informations de sécurité',
    htmlInfoExpiry:    'Ce lien expire dans <strong style="color:#c8c4bc;">1 heure</strong>',
    htmlInfoOnce:      'Il ne peut être utilisé <strong style="color:#c8c4bc;">qu\'une seule fois</strong>',
    htmlInfoSessions:  'Toutes tes sessions seront déconnectées après le changement',
    htmlIgnore:        'Si tu n\'es pas à l\'origine de cette demande, ignore simplement cet email : ton mot de passe restera inchangé.',
    htmlFallback:      'Si le bouton ne fonctionne pas, copie ce lien dans ton navigateur :',
  },
  en: {
    subject:  (c) => `Reset your password · ${c}`,
    textBody: (u, c, url) => `Hi ${u},\n\nYou requested a password reset on ${c}.\n\nClick this link to choose a new password (valid for 1 hour):\n${url}\n\nIf you didn't request this, just ignore this email: your password stays unchanged.\n\nThis link can only be used once.\n\nThe ${c} team`,
    htmlTitle:    'Password reset',
    htmlGreeting: (u) => `Hi <strong style="color:#c8c4bc;">${u}</strong>,`,
    htmlIntro:    'You requested a password reset. Click the button below to choose a new one.',
    htmlCta:      'Reset my password',
    htmlSecurityLabel: '🔒 Security details',
    htmlInfoExpiry:    'This link expires in <strong style="color:#c8c4bc;">1 hour</strong>',
    htmlInfoOnce:      'It can only be used <strong style="color:#c8c4bc;">once</strong>',
    htmlInfoSessions:  'All your sessions will be signed out after the change',
    htmlIgnore:        'If you didn\'t request this, just ignore this email: your password stays unchanged.',
    htmlFallback:      'If the button doesn\'t work, copy this link into your browser:',
  },
}

const PUSH: Record<ServerLocale, PushStrings> = {
  fr: { mentionTitle: (u) => `@${u} t'a mentionné` },
  en: { mentionTitle: (u) => `@${u} mentioned you` },
}

export function verifyEmailStrings(locale: ServerLocale): VerifyEmailStrings {
  return VERIFY_EMAIL[locale]
}

export function resetEmailStrings(locale: ServerLocale): ResetEmailStrings {
  return RESET_EMAIL[locale]
}

// E-mail « ton mot de passe vient d'être changé » (CDC compte, lot A) : il prévient le
// membre si ce n'est pas lui ; il ne contient AUCUN lien (rien à cliquer dans un e-mail
// d'alerte, on ne donne pas d'idée aux hameçonneurs).
interface PasswordChangedStrings {
  subject:   (community: string) => string
  textBody:  (username: string, community: string) => string
  htmlTitle: string
  htmlGreeting: (username: string) => string
  htmlIntro: string
  htmlNotYou: string
}

const PASSWORD_CHANGED: Record<ServerLocale, PasswordChangedStrings> = {
  fr: {
    subject:  (c) => `Ton mot de passe a été changé · ${c}`,
    textBody: (u, c) => `Bonjour ${u},\n\nLe mot de passe de ton compte sur ${c} vient d'être changé.\n\nC'est toi ? Tout va bien, tu n'as rien à faire.\n\nCe n'est pas toi ? Ouvre ${c}, choisis « Mot de passe oublié » sur la page de connexion pour en mettre un nouveau, et préviens l'équipe.\n\nL'équipe ${c}`,
    htmlTitle:    'Ton mot de passe a été changé',
    htmlGreeting: (u) => `Bonjour <strong style="color:#c8c4bc;">${u}</strong>,`,
    htmlIntro:    'Le mot de passe de ton compte vient d\'être changé. C\'est toi ? Tout va bien, tu n\'as rien à faire.',
    htmlNotYou:   'Ce n\'est pas toi ? Ouvre la communauté, choisis « Mot de passe oublié » sur la page de connexion pour en mettre un nouveau, et préviens l\'équipe.',
  },
  en: {
    subject:  (c) => `Your password was changed · ${c}`,
    textBody: (u, c) => `Hi ${u},\n\nThe password of your account on ${c} was just changed.\n\nWas it you? All good, nothing to do.\n\nNot you? Open ${c}, choose "Forgot password" on the sign-in page to set a new one, and tell the team.\n\nThe ${c} team`,
    htmlTitle:    'Your password was changed',
    htmlGreeting: (u) => `Hi <strong style="color:#c8c4bc;">${u}</strong>,`,
    htmlIntro:    'The password of your account was just changed. Was it you? All good, nothing to do.',
    htmlNotYou:   'Not you? Open the community, choose "Forgot password" on the sign-in page to set a new one, and tell the team.',
  },
}

export function passwordChangedStrings(locale: ServerLocale): PasswordChangedStrings {
  return PASSWORD_CHANGED[locale]
}

export function pushStrings(locale: ServerLocale): PushStrings {
  return PUSH[locale]
}

// Le premier message du sujet lié à une fiche création (lot C2a) : écrit UNE fois en base,
// dans la langue de l'instance (c'est un contenu de la communauté, pas une notification).
interface CreationThreadStrings {
  seeFiche: string
}

const CREATION_THREAD: Record<ServerLocale, CreationThreadStrings> = {
  fr: { seeFiche: 'Voir la fiche complète' },
  en: { seeFiche: 'See the full page' },
}

export function creationThreadStrings(locale: ServerLocale): CreationThreadStrings {
  return CREATION_THREAD[locale]
}
