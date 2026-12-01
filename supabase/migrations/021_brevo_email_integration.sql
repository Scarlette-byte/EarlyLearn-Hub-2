-- Migration 021: Brevo Integration Enhancements (Idempotent)
-- Adds delivery_status (unsubscribed / hard_bounce / blocked / spam) on user_notification_settings
-- and priority ordering on email_outbox (announcements & submission feedback before routine topic posts).

ALTER TABLE public.user_notification_settings
  ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'active'
    CHECK (delivery_status IN ('active', 'unsubscribed', 'hard_bounce', 'blocked', 'spam')),
  ADD COLUMN IF NOT EXISTS delivery_status_reason text,
  ADD COLUMN IF NOT EXISTS delivery_status_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS brevo_synced_at timestamptz;

ALTER TABLE public.email_outbox
  ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 50;

CREATE INDEX IF NOT EXISTS idx_email_outbox_priority_due
  ON public.email_outbox(status, priority ASC, next_retry_at ASC);

-- Update enqueue_notification_email to respect delivery_status and set priority
CREATE OR REPLACE FUNCTION public.enqueue_notification_email(
  p_user_id uuid,
  p_event_type text,
  p_category text,
  p_class_id uuid DEFAULT NULL,
  p_class_name text DEFAULT NULL,
  p_teacher_name text DEFAULT NULL,
  p_item_title text DEFAULT NULL,
  p_action_link text DEFAULT '/student-dashboard',
  p_idempotency_key text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings record;
  v_pref_enabled boolean;
  v_bucket bigint;
  v_digest_key text;
  v_idem text;
  v_priority integer;
BEGIN
  IF p_user_id IS NULL THEN RETURN; END IF;

  SELECT notification_email, email_verified_at, prefs, unsubscribed_all_at, delivery_status
  INTO v_settings
  FROM public.user_notification_settings
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN RETURN; END IF;
  IF v_settings.notification_email IS NULL OR v_settings.email_verified_at IS NULL THEN RETURN; END IF;
  IF lower(v_settings.notification_email) LIKE '%@earlylearn.ph' THEN RETURN; END IF;
  IF v_settings.unsubscribed_all_at IS NOT NULL THEN RETURN; END IF;
  IF coalesce(v_settings.delivery_status, 'active') <> 'active' THEN RETURN; END IF;

  v_pref_enabled := coalesce((v_settings.prefs ->> p_category)::boolean, true);
  IF NOT v_pref_enabled THEN RETURN; END IF;

  v_priority := CASE
    WHEN p_category = 'announcements' THEN 10
    WHEN p_category = 'submissions_and_approvals' THEN 20
    ELSE 50
  END;

  -- 15-minute (900s) digest bucket per user + class + category
  v_bucket := floor(extract(epoch FROM now()) / 900)::bigint;
  v_digest_key := p_user_id::text || ':' || coalesce(p_class_id::text, 'general') || ':' || p_category || ':' || v_bucket::text;
  v_idem := coalesce(p_idempotency_key, p_event_type || ':' || p_user_id::text || ':' || coalesce(p_class_id::text, 'none') || ':' || md5(coalesce(p_item_title, '')) || ':' || v_bucket::text);

  INSERT INTO public.email_outbox (
    user_id,
    recipient_email_masked,
    event_type,
    category,
    class_id,
    class_name,
    teacher_name,
    item_title,
    action_link,
    digest_window_key,
    idempotency_key,
    priority,
    status
  )
  VALUES (
    p_user_id,
    public.mask_email(v_settings.notification_email),
    p_event_type,
    p_category,
    p_class_id,
    p_class_name,
    p_teacher_name,
    p_item_title,
    p_action_link,
    v_digest_key,
    v_idem,
    v_priority,
    'queued'
  )
  ON CONFLICT (idempotency_key) DO NOTHING;
END;
$$;
