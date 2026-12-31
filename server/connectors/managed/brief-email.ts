import type { EditorialBriefInputValue } from '../../../contracts/index.ts';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeHref(url: string): string {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? escapeHtml(trimmed) : '#';
}

const TAG_STYLE: Record<
  NonNullable<EditorialBriefInputValue['urgent'][number]['tag']>,
  { label: string; bg: string; fg: string; border: string }
> = {
  clash: { label: 'Clash', bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' },
  overdue: { label: 'Overdue', bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' },
  security: { label: 'Security', bg: '#fffbeb', fg: '#92400e', border: '#fde68a' },
  today: { label: 'Today', bg: '#eff6ff', fg: '#1e40af', border: '#bfdbfe' },
  decision: { label: 'Decision', bg: '#f4f4f5', fg: '#27272a', border: '#d4d4d8' },
  soon: { label: '48h', bg: '#f4f4f5', fg: '#3f3f46', border: '#e4e4e7' },
};

function renderTag(tag: EditorialBriefInputValue['urgent'][number]['tag'], due?: string): string {
  const parts: string[] = [];
  if (tag) {
    const style = TAG_STYLE[tag];
    parts.push(
      `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;line-height:1.4;background:${style.bg};color:${style.fg};border:1px solid ${style.border};vertical-align:middle;">${style.label}</span>`,
    );
  }
  if (due?.trim()) {
    parts.push(
      `<span style="display:inline-block;font-size:12px;font-weight:500;color:#57534e;vertical-align:middle;">${escapeHtml(due.trim())}</span>`,
    );
  }
  if (!parts.length) return '';
  return `<div style="margin:0 0 4px;">${parts.join(' &middot; ')}</div>`;
}

function renderPills(
  links: ReadonlyArray<{ label: string; url: string; primary?: boolean }> | undefined,
  compact = false,
): string {
  if (!links?.length) return '';
  const pad = compact ? '3px 9px' : '5px 11px';
  const size = compact ? '12px' : '13px';
  const pills = links.map((link) => {
    const isPrimary = link.primary === true;
    const bg = isPrimary ? '#18181b' : '#ffffff';
    const fg = isPrimary ? '#ffffff' : '#18181b';
    const border = isPrimary ? '#18181b' : '#d4d1c9';
    return `<a href="${safeHref(link.url)}" style="display:inline-block;margin:4px 6px 0 0;padding:${pad};border:1px solid ${border};border-radius:7px;background:${bg};color:${fg};font-size:${size};font-weight:500;line-height:1.35;text-decoration:none;">${escapeHtml(link.label)}</a>`;
  });
  return `<div style="margin-top:${compact ? '2px' : '6px'};">${pills.join('')}</div>`;
}

function renderUrgentSection(brief: EditorialBriefInputValue): string {
  if (!brief.urgent.length) {
    const msg = brief.emptyUrgentMessage?.trim() || 'Nothing needs your action right now.';
    return `<div style="background:#ffffff;border:1px solid #e4e2dc;border-radius:12px;padding:18px 20px;margin:0 0 18px;">
      <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#57534e;margin:0 0 8px;">Needs you now</div>
      <div style="font-size:15px;font-weight:500;color:#166534;">${escapeHtml(msg)}</div>
    </div>`;
  }
  const rows = brief.urgent.map((item, index) => {
    const divider =
      index > 0 ? 'border-top:1px solid #efede8;padding-top:14px;margin-top:14px;' : '';
    const detail = item.detail?.trim()
      ? `<div style="margin:3px 0 0;font-size:14px;color:#3f3f46;line-height:1.5;">${escapeHtml(item.detail.trim())}</div>`
      : '';
    return `<div style="${divider}">
      ${renderTag(item.tag, item.due)}
      <div style="font-size:15px;font-weight:600;color:#18181b;line-height:1.4;">${escapeHtml(item.title)}</div>
      ${detail}
      ${renderPills(item.links)}
    </div>`;
  });
  return `<div style="background:#ffffff;border:1px solid #e4e2dc;border-radius:12px;padding:18px 20px;margin:0 0 18px;">
    <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#57534e;margin:0 0 12px;">Needs you now</div>
    ${rows.join('\n')}
  </div>`;
}

function renderUpcomingSection(brief: EditorialBriefInputValue): string {
  const items = brief.upcoming ?? [];
  if (!items.length) return '';
  const rows = items.map((item, index) => {
    const border = index > 0 ? 'border-top:1px solid #e7e5e0;' : '';
    const detail = item.detail?.trim()
      ? `<div style="font-size:13px;color:#57534e;margin-top:2px;line-height:1.45;">${escapeHtml(item.detail.trim())}</div>`
      : '';
    return `<tr>
      <td style="${border}padding:10px 12px 10px 0;vertical-align:top;white-space:nowrap;font-size:13px;font-weight:600;color:#57534e;width:64px;font-variant-numeric:tabular-nums;">${escapeHtml(item.when)}</td>
      <td style="${border}padding:10px 0;vertical-align:top;font-size:14px;color:#18181b;line-height:1.45;">
        <div style="font-weight:600;">${escapeHtml(item.title)}</div>
        ${detail}
        ${renderPills(item.links, true)}
      </td>
    </tr>`;
  });
  return `<div style="background:#ffffff;border:1px solid #e4e2dc;border-radius:12px;padding:16px 20px;margin:0 0 18px;">
    <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#57534e;margin:0 0 6px;">Coming up &middot; On radar</div>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;width:100%;">
      ${rows.join('\n')}
    </table>
  </div>`;
}

function renderFyiSection(brief: EditorialBriefInputValue): string {
  const items = brief.fyi ?? [];
  if (!items.length && !brief.coverage?.trim()) return '';
  const rows = items.map((item) => {
    const links = item.links?.length
      ? ` ${item.links
          .map(
            (link) =>
              `<a href="${safeHref(link.url)}" style="color:#1d4ed8;text-decoration:underline;font-weight:500;">${escapeHtml(link.label)}</a>`,
          )
          .join(' &middot; ')}`
      : '';
    return `<div style="margin:0 0 9px;font-size:14px;color:#27272a;line-height:1.5;">
      <strong style="color:#18181b;">${escapeHtml(item.topic)}:</strong> ${escapeHtml(item.detail)}${links}
    </div>`;
  });
  if (brief.coverage?.trim()) {
    rows.push(
      `<div style="margin:10px 0 0;font-size:13px;color:#57534e;line-height:1.45;"><strong style="color:#3f3f46;">Coverage:</strong> ${escapeHtml(brief.coverage.trim())}</div>`,
    );
  }
  return `<div style="border-top:1px solid #e2dfd8;padding:16px 2px 6px;margin:0 0 12px;">
    <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#57534e;margin:0 0 10px;">You should know</div>
    ${rows.join('\n')}
  </div>`;
}

function renderDiarySection(brief: EditorialBriefInputValue): string {
  const days = (brief.diary ?? []).filter((d) => d.events.length > 0);
  if (!days.length) return '';
  const blocks = days.map((day) => {
    const rows = day.events.map((ev) => {
      const bg = ev.clash ? '#fef3c7' : ev.protected ? '#fdf2ee' : 'transparent';
      const titleHtml = ev.url
        ? `<a href="${safeHref(ev.url)}" style="color:#1d4ed8;text-decoration:none;font-weight:500;">${escapeHtml(ev.title)}</a>`
        : `<span style="color:#18181b;font-weight:500;">${escapeHtml(ev.title)}</span>`;
      const noteHtml = ev.note?.trim()
        ? ` <span style="color:${ev.clash ? '#92400e' : '#57534e'};font-size:13px;">&middot; ${escapeHtml(ev.note.trim())}</span>`
        : '';
      return `<tr style="background:${bg};">
        <td style="padding:6px 10px 6px 8px;width:64px;white-space:nowrap;font-size:13px;font-weight:600;color:#57534e;font-variant-numeric:tabular-nums;border-radius:4px 0 0 4px;">${escapeHtml(ev.time)}</td>
        <td style="padding:6px 8px 6px 0;font-size:14px;line-height:1.4;border-radius:0 4px 4px 0;">${titleHtml}${noteHtml}</td>
      </tr>`;
    });
    return `<div style="margin:0 0 12px;">
      <div style="font-size:13px;font-weight:600;color:#3f3f46;margin:0 0 4px;">${escapeHtml(day.day)}</div>
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;width:100%;">
        ${rows.join('\n')}
      </table>
    </div>`;
  });
  return `<div style="border-top:1px solid #e2dfd8;padding:16px 2px 4px;margin:0 0 8px;">
    <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#57534e;margin:0 0 10px;">Diary</div>
    ${blocks.join('\n')}
  </div>`;
}

export function renderEditorialBriefHtml(brief: EditorialBriefInputValue): string {
  const counts: string[] = [`${brief.urgent.length} need you`];
  if (brief.upcoming?.length) counts.push(`${brief.upcoming.length} coming up`);
  if (brief.fyi?.length) counts.push(`${brief.fyi.length} to know`);
  const sunsetLine = brief.sunset?.trim()
    ? ` &middot; <span style="color:#92400e;font-weight:600;">${escapeHtml(brief.sunset.trim())}</span>`
    : '';
  const quiet = brief.quietNote?.trim()
    ? `<div style="margin:12px 2px 0;font-size:12px;color:#57534e;line-height:1.5;">Nothing you need to know: ${escapeHtml(brief.quietNote.trim())}</div>`
    : '';

  return `<div style="max-width:600px;margin:0 auto;padding:24px 18px;background:#f8f7f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#18181b;font-size:15px;line-height:1.5;">
  <div style="margin:0 0 18px;padding:0 2px;">
    <h1 style="margin:0 0 4px;font-size:21px;font-weight:700;color:#18181b;line-height:1.25;">${escapeHtml(brief.title)}</h1>
    <div style="font-size:13px;color:#57534e;line-height:1.4;">${escapeHtml(brief.subtitle)}${sunsetLine}</div>
    <div style="margin-top:8px;font-size:13px;font-weight:600;color:#3f3f46;">${counts.join(' &middot; ')}</div>
  </div>
  ${renderUrgentSection(brief)}
  ${renderUpcomingSection(brief)}
  ${renderFyiSection(brief)}
  ${renderDiarySection(brief)}
  ${quiet}
</div>`;
}
