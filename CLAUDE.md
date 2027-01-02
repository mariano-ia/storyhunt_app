# StoryHuntABM — CRM/Dashboard de gestión de experiencias narrativas interactivas

## Stack
- Next.js 16 + React 19 + TypeScript
- Tailwind CSS v4
- Firebase (Auth + Firestore)
- Resend (emails transaccionales)
- OpenAI GPT-4o-mini (generación AI + evaluación de respuestas)
- Lucide React (iconos SVG)

## Comandos
```bash
npm run dev       # Dev server (localhost:3000)
npm run build     # Build producción
npm start         # Servidor producción
npm run lint      # ESLint
```

## Arquitectura

### Modelo de datos (Firestore)
```
Experience
  ├── Scenes (subcollection, ordered)
  │     └── Steps (subcollection, ordered, linked by scene_id)
  ├── Steps (all steps flat, filtered by scene_id)
  └── fields: name, description, narrator_personality, narrator_avatar,
              llm_api_key, slug, mode (test/production), activation_keyword,
              status (inactive/coming_soon/published)

Access Tokens (post-payment):
  - token: "SH-XXXXXXXX" (8 chars from a 32-char alphabet, generated via
    crypto.randomBytes — 40 bits of entropy)
  - experience_id, lang (es/en), email
  - max_uses: 20, lazy activation (30d clock starts on first /play/t/[token] visit)
  - Created by Stripe webhook, Bokun webhook, or /api/access/verify fallback.
    All three go through src/lib/fulfillment.ts::provisionAccess() — single source
    of truth for token + sale + access email + Purchase event.
  - source: 'direct' | 'bokun_viator' | 'bokun_tripadvisor' | 'bokun_gyg' | 'bokun_direct'
  - Bokun tokens carry bokun_booking_id (Stripe tokens carry stripe_session_id)
  - Increment happens on /play/[id] (after paywall passes), NOT on /play/t/[token] —
    this avoids email scanners (Gmail, Outlook Safe Links, etc.) consuming uses on pre-fetch
  - times_used uses FieldValue.increment(1) (atomic)
  - status: 'active' | 'used' | 'refunded' (refunded set on Stripe charge.refunded/dispute
    OR Bokun BOOKING_CANCELLED — both call markAccessRefunded())

Sales:
  - Tracks purchases per experience (used for card sorting on web)
  - Attribution fields: source, utm_source, utm_medium, utm_campaign, referrer
    (populated from checkout metadata forwarded by the client, or Bokun payload signals)
  - Bokun sales carry bokun_booking_id; Stripe sales carry stripe_session_id

Experiences (OTA distribution fields):
  - bokun_product_id: maps webhook payload to experience_id
  - review_links.{tripadvisor,viator,gyg}: per-OTA direct review URLs.
    review_links.tripadvisor presence drives E6 template choice (TA-mode vs cupón-only).

stripe_events (dedup log — added 2026-05-18):
  - Doc id = Stripe event.id. Se escribe DESPUÉS de procesar; la idempotencia real está en provisionAccess().

bokun_events (dedup log — added 2026-05-20):
  - Doc id = `<eventType>:<bookingId>`. Se escribe después de procesar.
  - Mirror of stripe_events for Bokun OTA distribution.

cron_runs (cron execution log — added 2026-05-18):
  - Every LIVE cron writes a row: cron, started_at, finished_at, ok, counts.
  - NOTE (2026-08-27): this was only true for abandon-stale-sessions until the
    cron-log rewrite — src/lib/cron-log.ts now provides logCronRun() +
    checkCronHealth() (cross-monitoring with email alert, 48h cooldown).
    abandon-stale-sessions and nurturing watch each other.

Step types:
  - interactive: espera respuesta del usuario, evalúa con LLM
  - narrative: avanza automáticamente, no espera respuesta
  - typing: solo efecto visual de "escribiendo..."
  - error_screen: pantalla negra fullscreen estilo terminal con texto glitch verde

Step features:
  - media (image/video/audio)
  - glitch_effect (animación CSS de falla)
  - interrupted_typing (efecto escribió y borró — es un toggle, NO un tipo de paso)
  - delay_seconds (pausa antes de enviar; en error_screen define la duración)
  - next_step_id (saltar a un paso específico en vez del siguiente por orden)
```

### Evaluación LLM (dual-stage)
1. **Respuesta narrativa**: el LLM responde in-character al usuario
2. **Evaluación binaria**: segundo call que evalúa si la respuesta cumple la intención esperada
- Soporta OpenAI (keys con prefijo `sk-`) y Google Gemini
- `expected_answer` es semántico/intencional, no literal (ej: "que el usuario confirme")
- `hints` y `wrong_answer_message` NO se generan desde el editor AI — el narrador los genera dinámicamente
- API key global en `.env.local` (OPENAI_API_KEY) como fallback si la experiencia no tiene key propia

### AI Story Generator (Pipeline Híbrido)
```
[Textarea: guión editorial] → [POST /api/ai-stories/generate] → [Preview editable] → [Firestore]
```
- El usuario pega un guión en lenguaje natural
- GPT-4o-mini lo convierte en JSON estructurado (Experience + Scenes + Steps)
- Preview editable: campos de experiencia + timeline de escenas/pasos con click-to-edit
- Botón "Crear experiencia" persiste todo a Firestore en batch
- Costo de generación trackeado en Firestore (interactions collection)

### Rutas principales
```
/dashboard                          → Home con stats y resumen
/dashboard/experiences              → Listado de experiencias
/dashboard/experiences/[id]         → Editor (escenas, pasos, preview inline)
/dashboard/experiences/[id]/preview → Preview completo con debug info
/dashboard/experiences/[id]/metrics → Métricas y analytics
/dashboard/ai-stories               → AI Story Generator (guión → experiencia)
/dashboard/contacts                 → Gestión de contactos (con export CSV)
/play/[id]                          → Player público (paywall + NYC gate sintético en step 0)
/play/t/[token]                     → Entrada por token (verifica y redirige a /play/[id])
/[slug]                             → REDIRECT a /play/[id] (resuelve slug → id y forwarda
                                       query params). NO es un player paralelo — único
                                       lugar donde corre la UI del player es /play/[id].
/api/ai-stories/generate            → Convierte guión editorial → JSON estructurado
/api/experiences/publish             → Pipeline: normalizar + traducir + publicar
/api/experiences/[id]/preview       → Endpoint de evaluación LLM
/api/public/experiences             → API pública (published first, sorted by sales)
/api/checkout                       → Crea Stripe Checkout Session
/api/stripe/webhook                 → Webhook Stripe (crea access token + sale)
                                      Stripe Dashboard MUST point to https://storyhunt.city/api/stripe/webhook
                                      (NO www. — the www subdomain does not have Vercel rewrites)
/api/bokun/webhook                  → Webhook Bokun OTA — LEGACY: Bokun dado de baja por Mariano
                                      ago-2026 (0 reservas ever). Código queda como referencia.
                                      Canal OTA actual: Viator supplier directo (ver
                                      AI-STARTUP-DECISION.md + marketing-review/viator-submission-midtown.md)
/api/play/[id]/start                → ÚNICA puerta a la historia: valida el token en el servidor,
                                       crea o retoma la sesión y devuelve pasos + escenas.
                                       Con {preview:true} exige sesión de admin (editor).
/api/access/verify                  → Verifica access token (fallback si webhook falla). Solo lectura.
/api/access/issue                   → Admin: pase de prueba (7 días, 10 usos) para compartir
/api/sessions/update                → Progreso del player (exige el token dueño de la sesión)
/api/ops/reconcile                  → Ventas vs. accesos vs. sesiones, sin PII (Bearer CRON_SECRET)
/api/cron/security-watch            → ÚNICO cron activo: aviso de cambios + backup diario
/api/contacts                       → Recibe formulario web (JSON y form-urlencoded) + envía welcome email. Filtra bots (lib/signup-filter): exige navegador y un dominio que reciba correo
/api/cron/publish-instagram         → Vercel Cron: publica posts pendientes en Instagram
/api/cron/post-experience-email     → Vercel Cron: envía review email + cupón 24h post-experiencia
/api/cron/nurturing                 → Vercel Cron: nurturing cycle (E2 teaser, E3 social proof, E5 reminder, E7 last call)
/api/cron/abandon-stale-sessions    → Vercel Cron: flips in_progress sessions older than 12h to abandoned
/api/unsubscribe                    → POST/GET: marks contact as unsubscribed (CAN-SPAM compliance)
/unsubscribe                        → Landing page para confirmar unsubscribe (List-Unsubscribe target)
```

### Transactional Emails (Resend) — Nurturing Cycle
- From: `hello@storyhunt.city` (domain verified: DKIM + SPF + DMARC)
- **E1 Welcome** (signup): welcome email sent immediately from /api/contacts
- **E2 Mystery Teaser** (+3 days): curiosity hook with NYC secrets, only if not converted
- **E3 Social Proof** (+7 days): hunter count + satisfaction %, only if not converted
- **E4 Access Link** (post-purchase): access email sent from Stripe webhook (already existed)
- **E5 Mission Pending** (+7 days post-purchase): reminder for unused tokens
- **E6 Review + Coupon** (+24h post-play): review request + THANKYOU40 40% off.
  Branchea por experience.review_links.tripadvisor: si está set → CTA TA review + cupón (TA mode),
  sino → solo cupón (legacy). Aplica a buyers Stripe Y Bokun por igual; la decisión la determina
  la experiencia, no el source.
- **E7 Last Call** (+14 days post-review): final coupon reminder, then silence
- Max 7 emails per person. Purchase at any point skips pre-purchase nurturing.
- Templates in `src/lib/email-templates.ts`
- Todo email sale por `lib/mailer.ts` (reintentos + headers de baja).
- Env vars: RESEND_API_KEY, NOTIFICATION_EMAIL (opcional: sin ella los avisos van a los admins activos)

### Publish Pipeline (/api/experiences/publish)
```
[Publicar y traducir] → normalize Spanish → translate to English → save _en fields → set status=published + mode=production
```
- Uses Firebase Admin SDK (bypasses Firestore rules)
- Requires env var: FIREBASE_SERVICE_ACCOUNT_KEY (full JSON service account)
- Can re-run on already published experiences to re-translate after edits
- Sets both `status: 'published'` and `mode: 'production'`

### Paywall (play routes)
- /play/[id] requires `?token=SH-…` (/[slug] redirects here)
- The check happens on the server, in /api/play/[id]/start: without a valid token the
  steps never leave the database. The browser does not read Firestore.
- There is no bypass: test experiences and admins use a pass (/api/access/issue, the
  "Compartir" button) or the editor preview (admin session).

### NYC presence gate (synthetic Step 0)
- Every experience opens with a chat question "Are you in NYC right now?"
  injected by the player BEFORE the experience's real step 1 runs.
- Lives in code (`src/app/play/[id]/page.tsx`), not Firestore — no per-experience config.
- Two buttons. 'yes' → enters the experience and starts the 30-day clock (`activated_at`).
  'no' → closing card + session marked `status: 'awaiting_arrival'`; the clock does NOT start.
- Resume skip: if session already has `in_nyc: 'yes'`, gate skipped on reload.
- Session fields `in_nyc` ('yes'|'no'|'unclear') + `in_nyc_reply` (raw text)
  measure the funnel split.
- Helper: `node scripts/reset-nyc-flag.js <email> <expId>` clears flag for QA.
- Single source of truth: every player entry point (email link, slug, card,
  direct) ends at /play/[id]. Never reintroduce a parallel player route.

### Session resume (per-experience)
- /api/play/[id]/start returns the open session of that token (if any) with its
  `current_step`, and the player continues from there. Reloading never costs a use.
- `user_sessions.email` is now populated correctly (was always empty before —
  React closure bug). New flows save email; old rows remain empty.

### Deploy
- Vercel: storyhunt-app.vercel.app
- Auto-deploy desde GitHub main branch
- Env vars requeridas: OPENAI_API_KEY, FIREBASE_SERVICE_ACCOUNT_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, BOKUN_WEBHOOK_SECRET, RESEND_API_KEY, INSTAGRAM_ACCESS_TOKEN, CRON_SECRET

### Vercel Crons (vercel.json)
> **PROYECTO EN PAUSA (2026-09-04).** El único cron activo en `vercel.json` es
> `security-watch` (agregado en la revisión de seguridad de 2026-12: no escribe a
> clientes). Los demás NO corren. Sus rutas siguen existiendo y son re-agregables tal
> cual están documentadas abajo. Los 4 LaunchAgents locales también están
> desactivados (ver sección "Automatización local"). No reactivar nada sin que
> Mariano levante la pausa.

- REMOVIDOS de vercel.json 2026-08-27 (las rutas quedan, re-agregables):
  `publish-instagram` (no-op desde 2026-05-20: calendario sin pendientes, token IG
  muerto, publicación migrada a Blotato) y `campaign-report` (ads en $0 hasta
  CPRL≥1 y NOTIFICATION_EMAIL nunca seteada en Vercel → mandaba a nadie).
- `/api/cron/post-experience-email` — Daily 10 AM NYC — review email + THANKYOU40 coupon
  (filtra por `first_used_at`, no `created_at` — tourists que compran ahead reciben el mail)
- `/api/cron/nurturing` — Daily 10:30 AM NYC — nurturing emails (E2, E3, E5, E7).
  Respeta `converted: true` (no spam a buyers) y `unsubscribed: true`.
- `/api/cron/campaign-report` — Daily 9 AM NYC — Meta Ads report.
  Reports at the **ad ACCOUNT level** (`META_AD_ACCOUNT_ID`) so it always covers
  whatever campaigns are LIVE — never hard-code a campaign ID (the old version
  pinned a since-paused campaign and emailed an empty/nonsense report; fixed
  2026-05-21). Token env var: `META_ADS_TOKEN` (also accepts legacy
  `META_ADS_ACCESS_TOKEN`). Sends TODAY / LAST 7 DAYS / LIFETIME totals + a
  per-ad table, incl. Purchases & Cost/Purchase — these read 0 while campaigns
  optimize for LINK_CLICKS/LANDING_PAGE_VIEWS instead of purchase.
- `/api/cron/abandon-stale-sessions` — Daily 15:00 NYC — flips in_progress >12h to abandoned
- Lee social-calendar.json del repo StoryHuntWeb en GitHub
- Env vars requeridas: INSTAGRAM_ACCESS_TOKEN, CRON_SECRET

### Security model (reescrito 2026-12, después de la intrusión del 7-8/11/2026)
Qué pasó: el registro de Firebase Auth estaba abierto y las reglas solo pedían "estar
logueado". Alguien se creó 14 cuentas y escribió experiencias y cupones. Reglas de oro:
- **El navegador no lee ni escribe Firestore salvo en el dashboard y como admin.** Todo lo
  del cliente final pasa por la API (Admin SDK). `firestore.rules` cierra el resto.
- **Admin = documento `admins/{uid}`** (id = UID de Firebase Auth), con status active o
  invited. Lo miran `verifyAuth()` y las reglas. Alta y baja: dashboard → Usuarios.
  Emergencia: `node scripts/add-admin.mjs <email>`; ver quién entra: `scripts/check-admins.mjs`.
- **Registro cerrado** en Firebase Auth (`disabledUserSignup`). No reabrirlo.
- **Paywall en el servidor**: `/api/play/[id]/start` + `lib/access.ts`.
- **Compras idempotentes**: `provisionAccess()` usa ids derivados de la compra dentro de una
  transacción. Los webhooks responden 500 si algo falla, para que Stripe reintente.
- **Cupones**: la base es la única fuente de verdad (tope, vencimiento, estado).
- **Límites** (`lib/rate-limit.ts`) en todo lo público; `durable: true` donde cuesta plata.
  Además hay una regla de rate limit en el firewall de Vercel.
- **Cabeceras y CSP** en `next.config.ts`. Si se agrega un servicio externo que corre en el
  navegador, hay que sumarlo ahí o el navegador lo bloquea.
- **Sin trackers** en /dashboard, /login y /play (la URL lleva el token): `components/Analytics.tsx`.
- **Secretos** solo en `Authorization: Bearer`, nunca en la URL. Nada de endpoints de debug.
- **Vigilancia**: `security-watch` compara productos, cupones, admins y cuentas con el día
  anterior y avisa por email a los admins activos (o a NOTIFICATION_EMAIL). También guarda un
  backup diario en Vercel Blob privado (30 días); se restaura con `scripts/restore-backup.mjs`.
- **Antes y después de cada deploy**: `node scripts/security-check.mjs` intenta los ataques
  conocidos. Un endpoint nuevo suma ahí su ataque.
- Repo: github.com/mariano-ia/storyhunt_app

## Estructura de archivos
```
src/
  app/
    dashboard/
      ai-stories/            → AI Story Generator (guión → experiencia)
      contacts/              → Gestión de contactos desde la web (export CSV)
      experiences/           → CRUD experiencias
      experiences/[id]/      → Editor con escenas, pasos, preview inline
      experiences/[id]/preview/ → Preview completo
      experiences/[id]/metrics/ → Métricas y analytics
      sessions/              → Sesiones activas de usuarios
      interactions/          → Historial de interacciones IA
      settings/              → Configuración
      users/                 → Gestión de usuarios admin
    api/
      ai-stories/generate/   → Endpoint de generación AI
      contacts/              → API contactos (web form + JSON)
      experiences/           → API experiencias
      experiences/[id]/preview/ → Evaluación LLM
      cron/nurturing/         → Nurturing cycle cron (E2, E3, E5, E7)
      sessions/              → API sesiones
      users/invite/          → Invitación de usuarios
    play/[id]/               → Player público
    [slug]/                  → Player por slug
    login/                   → Login con Firebase Auth
  components/
    Sidebar.tsx              → Navegación lateral (colapsable, tooltips, underline active)
    Topbar.tsx               → Barra superior (breadcrumbs, theme toggle)
    ConfirmModal.tsx         → Modal de confirmación reutilizable
  lib/
    firebase.ts              → Configuración Firebase client
    firebase-admin.ts        → Admin SDK (auth + Firestore admin writes)
    auth.tsx                 → Context de autenticación
    firestore.ts             → Queries a Firestore (CRUD + createExperienceFromAI batch)
    email-templates.ts       → Templates HTML del ciclo de nurturing (E1-E7)
    llm.ts                   → Módulo LLM compartido (OpenAI + Gemini, JSON mode)
    types.ts                 → Tipos TypeScript (incluye AIGeneratedExperience)
```

## Proyecto relacionado
- **StoryHuntWeb** (../StoryHuntWeb): sitio estático de marketing en storyhunt.city
- El formulario de contacto de la web POST a /api/contacts de este ABM
- La web consume /api/public/experiences para las cards (proxy via vercel.json rewrites)
- Checkout: card → modal idioma (EN/ES) → Stripe → webhook crea token → email con link
- Son repos separados con deploys independientes

## Convenciones
- UI: Fira Code (headings) + Fira Sans (body)
- Iconos: Lucide React (nunca emojis como iconos funcionales)
- Tema: light/dark mode con toggle, light mode debe cumplir WCAG AA (4.5:1 contraste mínimo)
- Preview inline: usar ruta /play/[id] en iframes (fuera del layout del dashboard)
- Sidebar: colapsada por defecto, se expande con hover, iconos centrados con underline violeta
- Tooltips: usar `data-tip` attribute (CSS custom tooltips, no `title` nativo)
- Step cards: borde de color según tipo (purple=interactive, cyan=narrative, red=error_screen)
- Acciones de paso: barra inferior con iconos + tooltips (glitch, escribió-y-borró, play, editar, eliminar)
- "Costo IA" en vez de "Costo LLM" en toda la UI
- activation_keyword: campo legacy, removido de la UI (se controlará por Stripe/acceso)
- Crear pasos: optimistic update sin recarga de página
- Mostrar cambios en localhost antes de pushear
