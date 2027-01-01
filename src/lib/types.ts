// ─── Core Domain Types ────────────────────────────────────────────────────────

export type ExperienceMode = 'test' | 'production';
export type ExperienceStatus = 'active' | 'inactive' | 'coming_soon' | 'published';
export type SessionStatus = 'in_progress' | 'completed' | 'abandoned' | 'awaiting_arrival';
export type NycPresence = 'yes' | 'no' | 'unclear';

export interface Experience {
    id: string;
    name: string;
    description: string;
    narrator_personality: string; // Used as LLM system prompt
    narrator_avatar?: string;     // URL to the narrator's profile picture
    llm_api_key: string;
    slug?: string;                // URL slug for the public page
    mode: ExperienceMode;
    // Deprecated 2026-05-19 — entry is via slug/token, no keyword trigger.
    // Kept optional for backwards compat with existing Firestore docs.
    activation_keyword?: string;
    status: ExperienceStatus;
    created_at: string;           // ISO date string
    updated_at: string;

    // ─── Web Info (public landing) ──────────────────────────────
    price?: number;               // USD
    web_image?: string;           // URL hero image for the card
    web_tagline?: string;         // Card front tagline (max 80 chars)
    web_description?: string;     // Card back full description (max 280 chars)
    distance?: string;            // "2.5 km", "1.2 mi"
    duration?: string;            // "45 min", "1.5 hs"
    difficulty?: 'easy' | 'medium' | 'hard';
    location?: string;            // "Midtown Manhattan, NYC"
    starting_point?: string;      // "Bryant Park, 42nd St & 6th Ave"

    // ─── Translations (generated on publish) ────────────────────
    narrator_personality_en?: string;
    web_tagline_en?: string;
    web_description_en?: string;
    published_at?: string;        // ISO date of last publish

    // ─── OTA Distribution (Bokun) ───────────────────────────────
    bokun_product_id?: string;    // Bokun product ID — webhook lookup key
    review_links?: {
        tripadvisor?: string;     // Direct URL para que el usuario deje review en TA
        viator?: string;
        gyg?: string;
    };
}

// ─── Scenes ──────────────────────────────────────────────────────────────────

export interface Scene {
    id: string;
    experience_id: string;
    name: string;
    order: number;
    next_scene_id?: string; // default linear flow to next scene
}

export type SceneFormData = Omit<Scene, 'id' | 'experience_id'>;

// ─── Steps ───────────────────────────────────────────────────────────────────

export interface Step {
    id: string;
    experience_id: string;
    scene_id?: string;          // which scene this step belongs to
    order: number;
    step_type?: 'interactive' | 'narrative' | 'typing' | 'pause' | 'error_screen';
    message_to_send: string;
    requires_response: boolean;
    // Deprecated 2026-05-18 — the player is a walkthrough, no eval/gating.
    // Kept optional for backwards compat with existing Firestore docs.
    expected_answer?: string;
    hints?: string[];
    wrong_answer_message?: string;
    context?: string;
    delay_seconds?: number;

    media_url?: string;
    media_type?: 'image' | 'video' | 'audio';

    interrupted_typing?: boolean;
    glitch_effect?: boolean;

    // Flow control: jump to a specific step after this one (if empty, advances to next by order)
    next_step_id?: string;

    // Translations (generated on publish)
    message_to_send_en?: string;
}

// ─── Preview Chat ─────────────────────────────────────────────────────────────

export interface PreviewMessage {
    role: 'system' | 'user';
    content: string;
    timestamp: string;
    evaluation?: 'correct' | 'narrative';
    media_url?: string;
    media_type?: 'image' | 'video' | 'audio';
    glitch_effect?: boolean;
}

export interface UserSession {
    id: string;
    experience_id: string;
    email?: string;
    lang?: 'es' | 'en';
    current_step: number;
    total_steps: number;
    status: SessionStatus;
    rating?: 'positive' | 'neutral' | 'negative';
    rating_comment?: string;
    started_at: string;
    completed_at?: string;
    finished_at?: string;
    // Synthetic Step-0 NYC gate (added 2026-05-13). Captures the user's
    // free-text declaration of whether they're physically in NYC right now.
    in_nyc?: NycPresence;
    in_nyc_reply?: string; // raw user text — useful for misclassification audits

    // SH-xxx token used to enter the experience. Stored even if email capture
    // failed so we can recover identity by joining sales/access_tokens.
    access_token?: string;
}

export interface Interaction {
    id: string;
    session_id: string;
    user_message: string;
    system_response: string;
    tokens_consumed: number;
    estimated_cost: number; // In USD
    timestamp: string;
}

// ─── Metrics ──────────────────────────────────────────────────────────────────

export interface ExperienceMetrics {
    experience_id: string;
    total_sessions: number;
    completed_sessions: number;
    completion_rate: number;        // 0–1
    highest_drop_step: number | null; // Step order where most users abandon
    total_tokens: number;
    total_cost_usd: number;
    avg_cost_per_session: number;
}

// ─── Form Types (Wizard) ──────────────────────────────────────────────────────

export type ExperienceFormData = Omit<Experience, 'id' | 'created_at' | 'updated_at'>;
export type StepFormData = Omit<Step, 'id' | 'experience_id'>;

// ─── Dashboard Summary Stats ──────────────────────────────────────────────────

export interface DashboardStats {
    total_experiences: number;
    active_experiences: number;
    total_sessions: number;
    active_sessions: number;
    completed_sessions: number;
    total_cost_usd: number;
    completion_rate: number;
}

// ─── AI Story Generation ─────────────────────────────────────────────────────

export interface AIGeneratedScene {
    name: string;
    order: number;
    steps: AIGeneratedStep[];
}

export interface AIGeneratedStep {
    step_type: 'interactive' | 'narrative' | 'typing' | 'pause' | 'error_screen';
    message_to_send: string;
    requires_response: boolean;
    delay_seconds?: number;
    glitch_effect?: boolean;
    interrupted_typing?: boolean;
    context?: string;
}

export interface AIGeneratedExperience {
    name: string;
    description: string;
    narrator_personality: string;
    slug: string;
    context?: string;
    scenes: AIGeneratedScene[];
}

// ─── Contacts ─────────────────────────────────────────────────────────────────

export interface Contact {
    id: string;
    email: string;
    created_at: string;
    status: 'new' | 'contacted';
    lang?: 'es' | 'en';

    // ─── Nurturing cycle tracking ──────────────────────────────
    welcome_sent?: boolean;         // E1: welcome email
    welcome_sent_at?: string;
    teaser_sent?: boolean;          // E2: mystery teaser (+3 days)
    teaser_sent_at?: string;
    social_proof_sent?: boolean;    // E3: social proof (+7 days)
    social_proof_sent_at?: string;
    converted?: boolean;            // true when contact makes a purchase
    converted_at?: string;
}

// ─── Discount Coupons ────────────────────────────────────────────────────────

export interface DiscountCoupon {
    id: string;
    code: string;                           // "PROMO20", "EARLYBIRD"
    discount_type: 'percent' | 'fixed';     // porcentaje o monto fijo
    discount_value: number;                 // 20 (= 20% o $20)
    max_redemptions: number;                // usos maximos totales
    times_redeemed: number;
    valid_until: string;                    // ISO date
    status: 'active' | 'expired' | 'disabled';
    stripe_coupon_id?: string;              // ID del coupon en Stripe
    stripe_promo_id?: string;               // ID del promotion code en Stripe
    created_at: string;
}

export type DiscountCouponFormData = Omit<DiscountCoupon, 'id' | 'times_redeemed' | 'created_at' | 'stripe_coupon_id' | 'stripe_promo_id'>;

// ─── Access Tokens (post-pago) ───────────────────────────────────────────────

export interface AccessToken {
    id: string;
    token: string;                          // "SH-A8F3K2"
    experience_id: string;
    lang: 'es' | 'en';
    email: string;                          // email del comprador
    max_uses: number;
    times_used: number;
    status: 'active' | 'used' | 'expired' | 'refunded';
    expires_at: string;                     // ISO date — initially +365d, becomes +30d on first activation
    activated_at?: string | null;           // null until the customer confirms being in NYC and starts
    stripe_session_id?: string;
    bokun_booking_id?: string;              // Bokun booking ref for OTA-sourced tokens
    source?: 'direct' | 'bokun_viator' | 'bokun_tripadvisor' | 'bokun_gyg' | 'bokun_direct' | 'admin_pass';
    created_at: string;
    used_at?: string;
    first_used_at?: string;                 // Set together with activated_at — drives E6 timing
    refunded_at?: string;
    access_email_sent_at?: string | null;   // null until the access email really left

    // ─── Nurturing cycle tracking ──────────────────────────────
    review_email_sent?: boolean;    // E6: review + coupon (+24h post-play)
    review_email_date?: string;
    reminder_sent?: boolean;        // E5: mission pending (+7 days unused)
    reminder_sent_at?: string;
    last_call_sent?: boolean;       // E7: last call coupon (+14 days post-review)
    last_call_sent_at?: string;
}

// ─── Sales ───────────────────────────────────────────────────────────────────

export interface Sale {
    id: string;
    experience_id: string;
    experience_name: string;
    email: string;
    amount: number;                         // monto cobrado en centavos
    currency: string;                       // "usd"
    coupon_code?: string | null;
    discount_applied?: number;              // descuento en centavos
    stripe_session_id?: string;
    bokun_booking_id?: string;              // Bokun booking ref para sales OTA
    access_token_id: string;
    source?: string;                        // 'direct' | 'bokun_viator' | 'bokun_tripadvisor' | ...
    utm_source?: string | null;
    utm_medium?: string | null;
    utm_campaign?: string | null;
    referrer?: string | null;
    status?: 'refunded';                    // set on refund
    refunded_at?: string;
    created_at: string;
}
