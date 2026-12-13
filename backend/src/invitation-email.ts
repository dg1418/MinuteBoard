const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export function invitationEmail(
  title: string,
  sender: string,
  link: string,
  workspace: boolean,
) {
  const target = workspace ? '워크스페이스' : '프로젝트';
  const heading = escapeHtml(title) + ' ' + target + ' 초대';
  const safeLink = escapeHtml(link);
  return {
    text: title + '에 초대되었습니다.\n' + link,
    html: `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${heading}</title></head>
<body style="margin:0;background:#eff4ff;color:#0b1c30;font-family:Arial,'Malgun Gothic',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border:1px solid #dce0ec;border-radius:14px">
<tr><td style="padding:18px 24px;border-bottom:1px solid #dce0ec;font-size:15px;font-weight:bold">✉ MinuteBoard</td></tr>
<tr><td style="padding:24px;line-height:1.6">
<h1 style="margin:0 0 12px;font-size:22px">${heading}</h1>
<p style="margin:0 0 20px">${escapeHtml(sender)}님이 ${escapeHtml(title)}에 초대했습니다.</p>
<a href="${safeLink}" style="display:inline-block;background:#0051d5;color:#ffffff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">${target} 참여하기 →</a>
<p style="margin:20px 0 0;font-size:13px;color:#45464d">버튼이 열리지 않으면 아래 주소를 사용하세요.<br><a href="${safeLink}" style="color:#0051d5;word-break:break-all">${safeLink}</a></p>
</td></tr></table></td></tr></table></body></html>`,
  };
}
