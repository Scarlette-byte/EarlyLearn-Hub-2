// Shared email provider, signed unsubscribe token helper, and privacy-safe templates

export interface EmailSendInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl?: string;
  templateKey?: 'class_updates' | 'announcements' | 'submissions_and_approvals' | 'verify_email';
  params?: Record<string, string | number>;
}

export interface EmailSendResult {
  ok: boolean;
  provider: string;
  error?: string;
}

const DEFAULT_FROM = 'EarlyLearn Hub - MSWDO Manolo Fortich <noreply@manolofortich.gov.ph>';

export function isEmailSendingEnabled(): boolean {
  return String(Deno.env.get('EMAIL_NOTIFICATIONS_ENABLED') || 'true').toLowerCase() !== 'false';
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getHmacKey(): Promise<CryptoKey> {
  const secret =
    Deno.env.get('EMAIL_SIGNING_SECRET') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    'earlylearn-dev-fallback-secret';
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function toBase64Url(str: string): string {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): string {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return atob(padded);
}

export async function signUnsubscribeToken(userId: string, category = 'all'): Promise<string> {
  const payload = JSON.stringify({
    uid: userId,
    cat: category,
    exp: Date.now() + 90 * 24 * 3600 * 1000, // 90 days
  });
  const encoded = toBase64Url(payload);
  const key = await getHmacKey();
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  const sigHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${encoded}.${sigHex}`;
}

export async function verifyUnsubscribeToken(
  token: string
): Promise<{ userId: string; category: string } | null> {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [encoded, sigHex] = parts;
    const key = await getHmacKey();
    const expectedSig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
    const expectedHex = Array.from(new Uint8Array(expectedSig))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (expectedHex !== sigHex) return null;

    const parsed = JSON.parse(fromBase64Url(encoded));
    if (!parsed?.uid || !parsed?.exp || Date.now() > Number(parsed.exp)) return null;
    return { userId: String(parsed.uid), category: String(parsed.cat || 'all') };
  } catch {
    return null;
  }
}

export async function sendTransactionalEmail(input: EmailSendInput): Promise<EmailSendResult> {
  if (!isEmailSendingEnabled()) {
    return { ok: false, provider: 'disabled', error: 'Email notifications are disabled by EMAIL_NOTIFICATIONS_ENABLED=false.' };
  }

  const from = Deno.env.get('EMAIL_FROM') || DEFAULT_FROM;
  const replyTo = Deno.env.get('EMAIL_REPLY_TO') || undefined;
  const explicitProvider = String(Deno.env.get('EMAIL_PROVIDER') || '').toLowerCase().trim();
  const resendKey = Deno.env.get('RESEND_API_KEY') || '';
  const brevoKey = Deno.env.get('BREVO_API_KEY') || '';
  const smtpHost = Deno.env.get('SMTP_HOST') || '';

  const provider =
    explicitProvider ||
    (brevoKey ? 'brevo' : resendKey ? 'resend' : smtpHost ? 'smtp' : 'unconfigured');

  if (provider === 'unconfigured' || provider === 'disabled') {
    return {
      ok: false,
      provider,
      error: 'No email provider configured (set RESEND_API_KEY, BREVO_API_KEY, or SMTP_HOST/USER/PASS).',
    };
  }

  const headers: Record<string, string> = {};
  if (input.unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${input.unsubscribeUrl}>`;
  }

  if (provider === 'resend') {
    if (!resendKey) {
      return { ok: false, provider: 'resend', error: 'RESEND_API_KEY is not configured.' };
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        reply_to: replyTo,
        subject: input.subject,
        html: input.html,
        text: input.text,
        headers,
      }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      return { ok: false, provider: 'resend', error: `Resend HTTP ${res.status}: ${msg.slice(0, 240)}` };
    }
    return { ok: true, provider: 'resend' };
  }

  if (provider === 'brevo') {
    if (!brevoKey) {
      return { ok: false, provider: 'brevo', error: 'BREVO_API_KEY is not configured.' };
    }
    const senderMatch = from.match(/^(.*)<([^>]+)>$/);
    const senderName =
      Deno.env.get('BREVO_SENDER_NAME') ||
      (senderMatch ? senderMatch[1].trim() : 'EarlyLearn Hub - MSWDO Manolo Fortich');
    const senderEmail =
      Deno.env.get('BREVO_SENDER_EMAIL') || (senderMatch ? senderMatch[2].trim() : from);

    const templateEnvMap: Record<string, string | undefined> = {
      class_updates: Deno.env.get('BREVO_TEMPLATE_CLASS_UPDATE'),
      announcements: Deno.env.get('BREVO_TEMPLATE_ANNOUNCEMENT'),
      submissions_and_approvals: Deno.env.get('BREVO_TEMPLATE_SUBMISSION_APPROVAL'),
      verify_email: Deno.env.get('BREVO_TEMPLATE_VERIFY_EMAIL'),
    };
    const rawTemplateId = input.templateKey ? templateEnvMap[input.templateKey] : undefined;
    const templateId = rawTemplateId ? Number(rawTemplateId) : 0;

    const brevoBody: Record<string, unknown> = {
      sender: { name: senderName, email: senderEmail },
      to: [{ email: input.to }],
      replyTo: replyTo ? { email: replyTo } : undefined,
      headers,
    };

    if (templateId > 0 && Number.isFinite(templateId)) {
      brevoBody.templateId = templateId;
      brevoBody.params = input.params || {};
    } else {
      brevoBody.subject = input.subject;
      brevoBody.htmlContent = input.html;
      brevoBody.textContent = input.text;
    }

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(brevoBody),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      return { ok: false, provider: 'brevo', error: `Brevo HTTP ${res.status}: ${msg.slice(0, 240)}` };
    }
    return { ok: true, provider: 'brevo' };
  }

  if (provider === 'smtp') {
    const smtpUser = Deno.env.get('SMTP_USER') || '';
    const smtpPass = Deno.env.get('SMTP_PASS') || '';
    const smtpPort = Number(Deno.env.get('SMTP_PORT') || 587);
    if (!smtpHost || !smtpUser || !smtpPass) {
      return { ok: false, provider: 'smtp', error: 'SMTP_HOST, SMTP_USER, and SMTP_PASS are required.' };
    }
    try {
      const nodemailer = await import('npm:nodemailer@6.9.16');
      const transporter = nodemailer.default.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from,
        to: input.to,
        replyTo,
        subject: input.subject,
        html: input.html,
        text: input.text,
        headers,
      });
      return { ok: true, provider: 'smtp' };
    } catch (err) {
      return {
        ok: false,
        provider: 'smtp',
        error: err instanceof Error ? err.message.slice(0, 240) : 'SMTP send failed',
      };
    }
  }

  return { ok: false, provider, error: `Unsupported EMAIL_PROVIDER: ${provider}` };
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildDigestNotificationEmail(params: {
  items: Array<{
    event_type: string;
    class_name: string | null;
    teacher_name: string | null;
    item_title: string | null;
    action_link: string | null;
  }>;
  appOrigin: string;
  unsubscribeUrl: string;
}): { subject: string; html: string; text: string } {
  const { items, appOrigin, unsubscribeUrl } = params;
  const first = items[0];
  const count = items.length;
  const origin = appOrigin.replace(/\/$/, '');
  const openUrl = `${origin}${first.action_link || '/login'}`;

  const classLabel = first.class_name ? ` (${first.class_name})` : '';
  const teacherLabel = first.teacher_name || "Your child's teacher / MSWDO";

  let subject = 'New update on EarlyLearn Hub';
  let headline = 'You have a new update';
  let summary = `${teacherLabel} posted an update${classLabel}.`;

  if (count > 1) {
    subject = `${count} new updates${classLabel} — EarlyLearn Hub`;
    headline = `${count} new class updates`;
    summary = `${teacherLabel} posted ${count} new items${classLabel}. Sign in to EarlyLearn Hub to view the details.`;
  } else {
    switch (first.event_type) {
      case 'assignment_created':
        subject = `New activity posted${classLabel} — EarlyLearn Hub`;
        headline = 'New Class Activity Posted';
        summary = `${teacherLabel} posted a new activity${classLabel}${first.item_title ? `: "${first.item_title}"` : ''}.`;
        break;
      case 'material_uploaded':
        subject = `New learning material${classLabel} — EarlyLearn Hub`;
        headline = 'New Learning Material';
        summary = `${teacherLabel} uploaded a new learning material${classLabel}${first.item_title ? `: "${first.item_title}"` : ''}.`;
        break;
      case 'announcement_posted':
        subject = `New announcement${classLabel} — EarlyLearn Hub`;
        headline = 'New Announcement';
        summary = `${teacherLabel} posted an announcement${classLabel}${first.item_title ? `: "${first.item_title}"` : ''}.`;
        break;
      case 'submission_reviewed':
      case 'submission_returned':
        subject = 'Submission update on EarlyLearn Hub';
        headline = 'Submission Update Available';
        summary = `${teacherLabel} updated a submission${first.item_title ? ` for "${first.item_title}"` : ''}. Please sign in to view the details.`;
        break;
      case 'enrollment_approved':
      case 'enrollment_rejected':
        subject = 'Enrollment update on EarlyLearn Hub';
        headline = 'Enrollment Status Update';
        summary = 'There is an update on your enrollment request. Please sign in to EarlyLearn Hub to view the details.';
        break;
      case 'parent_pending_approval':
        subject = 'New parent enrollment awaiting review — EarlyLearn Hub';
        headline = 'Parent Enrollment Awaiting Approval';
        summary = 'A new parent/learner enrollment request is awaiting your review in the Teacher Dashboard.';
        break;
      case 'teacher_approved':
      case 'teacher_reactivated':
      case 'teacher_rejected':
      case 'teacher_suspended':
        subject = 'Teacher account update — EarlyLearn Hub';
        headline = first.item_title || 'Teacher Account Status Update';
        summary = 'Your Day Care Teacher account status has been updated. Please sign in to EarlyLearn Hub to continue.';
        break;
      case 'teacher_application':
        subject = 'New teacher application — EarlyLearn Hub';
        headline = 'New Teacher Application';
        summary = `A new teacher application${classLabel} was submitted for MSWDO review.`;
        break;
    }
  }

  const listItemsHtml =
    count > 1
      ? `<ul style="margin:12px 0;padding-left:18px;color:#1E2D24;font-size:14px;">${items
          .map((it) => `<li>${escapeHtml(it.item_title || it.event_type.replace(/_/g, ' '))}</li>`)
          .join('')}</ul>`
      : '';

  const listItemsText =
    count > 1
      ? '\n' + items.map((it) => `- ${it.item_title || it.event_type.replace(/_/g, ' ')}`).join('\n') + '\n'
      : '';

  // Responsive HTML with NO tracking pixels and NO sensitive child/evaluation PII
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FAF5EC;font-family:Arial,Helvetica,sans-serif;color:#1E2D24;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" style="max-width:560px;background:#FFFFFF;border:1px solid #E5DCC9;border-radius:16px;padding:24px;">
        <tr><td>
          <div style="font-size:12px;font-weight:bold;color:#1E3F2B;text-transform:uppercase;letter-spacing:0.5px;">EarlyLearn Hub • MSWDO Manolo Fortich</div>
          <h1 style="margin:10px 0 8px;font-size:20px;color:#1E2D24;">${escapeHtml(headline)}</h1>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#3E4C43;">${escapeHtml(summary)}</p>
          ${listItemsHtml}
          <p style="margin:18px 0;">
            <a href="${escapeHtml(openUrl)}" style="display:inline-block;background:#1E3F2B;color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:14px;padding:12px 20px;border-radius:10px;">Open in EarlyLearn Hub</a>
          </p>
          <p style="margin:16px 0 0;font-size:12px;color:#5F6D63;line-height:1.4;">
            For your child's privacy, full details, scores, and attachments are only shown after you sign in.
          </p>
          <hr style="border:none;border-top:1px solid #EFE7D8;margin:18px 0;">
          <p style="margin:0;font-size:11px;color:#6E7B72;">
            You received this because you verified your notification email in EarlyLearn Hub.
            <a href="${escapeHtml(unsubscribeUrl)}" style="color:#1E3F2B;">Unsubscribe from email notifications</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = `EarlyLearn Hub - MSWDO Manolo Fortich
${headline}

${summary}
${listItemsText}
Open in EarlyLearn Hub (sign in required): ${openUrl}

For your child's privacy, full details are only shown after you sign in.
Unsubscribe: ${unsubscribeUrl}`;

  return { subject, html, text };
}

export async function syncBrevoContact(params: {
  email: string;
  firstName?: string;
  role?: string;
  classOrCdcName?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const brevoKey = Deno.env.get('BREVO_API_KEY') || '';
  const listId = Number(Deno.env.get('BREVO_LIST_ID') || 0);
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  if (!brevoKey || !cleanEmail || cleanEmail.endsWith('@earlylearn.ph')) {
    return { ok: true };
  }

  try {
    const body: Record<string, unknown> = {
      email: cleanEmail,
      updateEnabled: true,
      emailBlacklisted: false,
      attributes: {
        FIRSTNAME: String(params.firstName || '').trim() || 'User',
        ROLE: String(params.role || 'parent').trim(),
        CLASS_OR_CDC: String(params.classOrCdcName || '').trim(),
      },
    };
    if (listId > 0) body.listIds = [listId];

    const res = await fetch('https://api.brevo.com/v3/contacts', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, error: `Brevo contact sync HTTP ${res.status}: ${text.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Brevo contact sync failed' };
  }
}

export async function removeBrevoContact(
  email: string,
  opts: { deleteContact?: boolean; blacklist?: boolean } = {}
): Promise<void> {
  const brevoKey = Deno.env.get('BREVO_API_KEY') || '';
  const listId = Number(Deno.env.get('BREVO_LIST_ID') || 0);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!brevoKey || !cleanEmail || cleanEmail.endsWith('@earlylearn.ph')) return;

  try {
    if (opts.deleteContact) {
      await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(cleanEmail)}`, {
        method: 'DELETE',
        headers: { 'api-key': brevoKey },
      });
      return;
    }

    if (listId > 0) {
      await fetch(`https://api.brevo.com/v3/contacts/lists/${listId}/contacts/remove`, {
        method: 'POST',
        headers: { 'api-key': brevoKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ emails: [cleanEmail] }),
      });
    }

    if (opts.blacklist) {
      await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(cleanEmail)}`, {
        method: 'PUT',
        headers: { 'api-key': brevoKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ emailBlacklisted: true }),
      });
    }
  } catch {
    // Non-fatal cleanup
  }
}
