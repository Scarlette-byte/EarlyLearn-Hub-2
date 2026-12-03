// Shared email provider interface, Resend & Brevo implementations,
// signed unsubscribe token helper, and privacy-safe digest templates.

export interface EmailSendInput {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl?: string;
  eventType?: string;
  tags?: string[];
  templateKey?: 'class_updates' | 'announcements' | 'submissions_and_approvals' | 'verify_email';
  params?: Record<string, string | number>;
}

export interface EmailSendResult {
  ok: boolean;
  provider: string;
  retryable?: boolean;
  error?: string;
}

export interface EmailProvider {
  readonly name: string;
  hasRequiredSecrets(): boolean;
  send(input: EmailSendInput): Promise<EmailSendResult>;
}

export interface EmailProviderDiagnostics {
  notificationsEnabled: boolean;
  provider: string;
  providerSupported: boolean;
  ready: boolean;
  secrets: {
    BREVO_API_KEY: boolean;
    RESEND_API_KEY: boolean;
    EMAIL_FROM: boolean;
    EMAIL_SIGNING_SECRET: boolean;
    EMAIL_WEBHOOK_SECRET: boolean;
    APP_ORIGIN: boolean;
    BREVO_WEBHOOK_SECRET: boolean;
  };
}

const DEFAULT_FROM_NAME = 'EarlyLearn Hub - MSWDO Manolo Fortich';
const DEFAULT_FROM = `${DEFAULT_FROM_NAME} <noreply@manolofortich.gov.ph>`;

export function isEmailSendingEnabled(): boolean {
  return String(Deno.env.get('EMAIL_NOTIFICATIONS_ENABLED') || 'true').toLowerCase() !== 'false';
}

export function getConfiguredEmailProviderName(): string {
  const raw = String(Deno.env.get('EMAIL_PROVIDER') || '').toLowerCase().trim();
  return raw || 'resend';
}

export function parseEmailFrom(rawFrom?: string): { email: string; name: string } {
  const value = String(rawFrom || '').trim() || DEFAULT_FROM;
  const angleMatch = value.match(/^(.*)<([^>]+)>$/);
  if (angleMatch) {
    const rawName = angleMatch[1].trim().replace(/^["']|["']$/g, '').trim();
    const email = angleMatch[2].trim();
    return {
      email,
      name: rawName || DEFAULT_FROM_NAME,
    };
  }
  return {
    email: value,
    name: DEFAULT_FROM_NAME,
  };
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

function buildListUnsubscribeHeaders(unsubscribeUrl?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
  }
  return headers;
}

class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';

  hasRequiredSecrets(): boolean {
    return Boolean(Deno.env.get('RESEND_API_KEY'));
  }

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    const resendKey = Deno.env.get('RESEND_API_KEY') || '';
    if (!resendKey) {
      return { ok: false, provider: 'resend', error: 'RESEND_API_KEY is not configured.' };
    }

    const from = Deno.env.get('EMAIL_FROM') || DEFAULT_FROM;
    const replyTo = Deno.env.get('EMAIL_REPLY_TO') || undefined;
    const headers = buildListUnsubscribeHeaders(input.unsubscribeUrl);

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
}

function mapBrevoHttpError(status: number): { retryable: boolean; error: string } {
  if (status === 401 || status === 403) {
    return { retryable: false, error: 'brevo_auth_invalid' };
  }
  if (status === 400) {
    return { retryable: false, error: 'brevo_bad_request' };
  }
  if (status === 429) {
    return { retryable: true, error: 'brevo_rate_limited' };
  }
  if (status >= 500) {
    return { retryable: true, error: `brevo_server_${status}` };
  }
  return { retryable: false, error: `brevo_client_${status}` };
}

class BrevoEmailProvider implements EmailProvider {
  readonly name = 'brevo';

  hasRequiredSecrets(): boolean {
    return Boolean(Deno.env.get('BREVO_API_KEY') && Deno.env.get('EMAIL_FROM'));
  }

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    const brevoKey = Deno.env.get('BREVO_API_KEY') || '';
    if (!brevoKey) {
      return { ok: false, provider: 'brevo', retryable: false, error: 'brevo_key_missing' };
    }

    const rawFrom = Deno.env.get('EMAIL_FROM') || DEFAULT_FROM;
    const sender = parseEmailFrom(rawFrom);
    if (!sender.email || !sender.email.includes('@')) {
      return { ok: false, provider: 'brevo', retryable: false, error: 'brevo_sender_invalid' };
    }

    const replyTo = Deno.env.get('EMAIL_REPLY_TO') || undefined;
    const headers = buildListUnsubscribeHeaders(input.unsubscribeUrl);
    const recipientName =
      String(input.toName || '').trim() || input.to.split('@')[0] || 'User';
    const tags =
      input.tags && input.tags.length > 0
        ? input.tags
        : [String(input.eventType || input.templateKey || 'notification').trim()];

    const brevoBody: Record<string, unknown> = {
      sender: { email: sender.email, name: sender.name },
      to: [{ email: input.to, name: recipientName }],
      subject: input.subject,
      htmlContent: input.html,
      textContent: input.text,
      tags,
    };

    if (replyTo) {
      brevoBody.replyTo = { email: replyTo };
    }
    if (Object.keys(headers).length > 0) {
      brevoBody.headers = headers;
    }

    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(brevoBody),
      });

      if (!res.ok) {
        await res.text().catch(() => '');
        const mapped = mapBrevoHttpError(res.status);
        return {
          ok: false,
          provider: 'brevo',
          retryable: mapped.retryable,
          error: mapped.error,
        };
      }
      return { ok: true, provider: 'brevo' };
    } catch {
      return {
        ok: false,
        provider: 'brevo',
        retryable: true,
        error: 'brevo_network_error',
      };
    }
  }
}

const PROVIDERS: Record<string, EmailProvider> = {
  resend: new ResendEmailProvider(),
  brevo: new BrevoEmailProvider(),
};

export function getEmailProvider(name = getConfiguredEmailProviderName()): EmailProvider | null {
  return PROVIDERS[name] || null;
}

export function getEmailProviderDiagnostics(): EmailProviderDiagnostics {
  const providerName = getConfiguredEmailProviderName();
  const impl = getEmailProvider(providerName);
  const secrets = {
    BREVO_API_KEY: Boolean(Deno.env.get('BREVO_API_KEY')),
    RESEND_API_KEY: Boolean(Deno.env.get('RESEND_API_KEY')),
    EMAIL_FROM: Boolean(Deno.env.get('EMAIL_FROM')),
    EMAIL_SIGNING_SECRET: Boolean(Deno.env.get('EMAIL_SIGNING_SECRET')),
    EMAIL_WEBHOOK_SECRET: Boolean(Deno.env.get('EMAIL_WEBHOOK_SECRET')),
    APP_ORIGIN: Boolean(Deno.env.get('APP_ORIGIN')),
    BREVO_WEBHOOK_SECRET: Boolean(Deno.env.get('BREVO_WEBHOOK_SECRET')),
  };

  return {
    notificationsEnabled: isEmailSendingEnabled(),
    provider: providerName,
    providerSupported: Boolean(impl),
    ready: Boolean(impl?.hasRequiredSecrets()) && secrets.EMAIL_SIGNING_SECRET && secrets.EMAIL_WEBHOOK_SECRET,
    secrets,
  };
}

export async function sendTransactionalEmail(input: EmailSendInput): Promise<EmailSendResult> {
  if (!isEmailSendingEnabled()) {
    return {
      ok: false,
      provider: 'disabled',
      retryable: true,
      error: 'Email notifications are disabled by EMAIL_NOTIFICATIONS_ENABLED=false.',
    };
  }

  const providerName = getConfiguredEmailProviderName();
  const provider = getEmailProvider(providerName);
  if (!provider) {
    return {
      ok: false,
      provider: providerName,
      retryable: false,
      error: `unsupported_provider_${providerName}`,
    };
  }

  return provider.send(input);
}

export function escapeHtml(s: string): string {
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
      await res.text().catch(() => '');
      return { ok: false, error: `brevo_contact_sync_${res.status}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'brevo_contact_sync_network_error' };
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
