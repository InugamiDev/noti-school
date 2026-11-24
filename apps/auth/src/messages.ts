import type { IdentityMail } from './mail.js';

// intent: every outgoing message is plain text plus a minimal HTML twin, English and Vietnamese together,
// with no tracking pixels, no remote assets and only the single approved link.
// status: implemented | next: native Vietnamese review of the wording before launch | confidence: medium
type Copy = { heading: string; lines: string[]; ignore: string };
const roleName = { en: { student: 'a student', admin: 'an administrator' }, vi: { student: 'sinh viên', admin: 'quản trị viên' } } as const;
// Institution names come from operator-approved requests; keep them single-line in every rendering.
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const utc = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function copy(mail: IdentityMail): Record<'en' | 'vi', Copy> {
  const invite = mail.invitation;
  if (mail.kind === 'invitation' && invite) {
    const name = plain(invite.institutionName), until = utc(invite.expiresAt);
    return {
      en: { heading: 'You are invited to noti.school', ignore: 'If you were not expecting this invitation, ignore this email.',
        lines: [`${name} has invited you to join noti.school as ${roleName.en[invite.role]}.`,
          `Open the link below to choose a password and accept. The invitation expires on ${until}.`] },
      vi: { heading: 'Lời mời tham gia noti.school', ignore: 'Nếu bạn không mong đợi lời mời này, hãy bỏ qua email này.',
        lines: [`${name} mời bạn tham gia noti.school với vai trò ${roleName.vi[invite.role]}.`,
          `Mở liên kết bên dưới để đặt mật khẩu và chấp nhận lời mời. Lời mời hết hạn vào ${until}.`] },
    };
  }
  if (mail.kind === 'verification') {
    return {
      en: { heading: 'Confirm your email address', ignore: 'If you did not create a noti.school account, ignore this email.',
        lines: ['Open the link below to confirm your email address and finish creating your noti.school account.', 'The link expires in 30 minutes.'] },
      vi: { heading: 'Xác nhận địa chỉ email của bạn', ignore: 'Nếu bạn không tạo tài khoản noti.school, hãy bỏ qua email này.',
        lines: ['Mở liên kết bên dưới để xác nhận địa chỉ email và hoàn tất việc tạo tài khoản noti.school của bạn.', 'Liên kết hết hạn sau 30 phút.'] },
    };
  }
  const label = mail.kind;
  return {
    en: { heading: `noti.school ${label}`, ignore: 'If you did not request this, ignore this email.', lines: [`Use this link for your noti.school ${label}:`] },
    vi: { heading: `noti.school ${label}`, ignore: 'Nếu bạn không yêu cầu việc này, hãy bỏ qua email này.', lines: [`Dùng liên kết này cho yêu cầu ${label} của noti.school:`] },
  };
}

export function composeMail(mail: IdentityMail, url: string) {
  const versions = copy(mail);
  const order = (mail.kind === 'invitation' && mail.invitation?.language === 'vi' ? ['vi', 'en'] : ['en', 'vi']) as ['en' | 'vi', 'en' | 'vi'];
  const subjects = order.map(l => versions[l].heading);
  const text = order.map(l => [versions[l].heading, '', ...versions[l].lines, '', url, '', versions[l].ignore].join('\n')).join('\n\n----------\n\n');
  const html = order.map(l => `<h2>${escapeHtml(versions[l].heading)}</h2>\n${versions[l].lines.map(line => `<p>${escapeHtml(line)}</p>`).join('\n')}\n`
    + `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>\n<p>${escapeHtml(versions[l].ignore)}</p>`).join('\n<hr>\n');
  return { subject: subjects.join(' / '), text, html: `<!doctype html><html><body>\n${html}\n</body></html>` };
}
