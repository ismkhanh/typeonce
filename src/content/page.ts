// Reading the page around a field: the job post, and the recruiter on a profile page.
// Read only when the user presses the shortcut. Nothing runs in the background.
import type { PageContext, Recruiter } from '../shared/types';

function text(sel: string, root: ParentNode = document): string {
  const el = root.querySelector<HTMLElement>(sel);
  return (el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function firstText(selectors: string[], root: ParentNode = document): string {
  for (const s of selectors) {
    const t = text(s, root);
    if (t) return t;
  }
  return '';
}

function meta(name: string): string {
  return document.querySelector<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"]`)?.content?.trim() ?? '';
}

const JOB_TITLE = ['[data-job-title]', '.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', '.posting-headline h2', '.app-title', 'h1.job-title', '[data-automation-id="jobPostingHeader"]'];
const COMPANY = ['[data-company]', '.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name', '.company-name'];
const DESCRIPTION = ['[data-job-description]', '.job-description', '#job-description', '.jobs-description__content', '#content .content', '.posting-page .section-wrapper', '[data-automation-id="jobPostingDescription"]', '.description'];

export function recruiterOnPage(field?: Element): Recruiter | undefined {
  let name = '';
  let headline = '';
  let company = '';
  // Demo pages and any site that marks the profile explicitly.
  const marked = document.querySelector('[data-profile-name]');
  if (marked) {
    name = text('[data-profile-name]');
    headline = text('[data-profile-headline]');
    company = text('[data-profile-company]');
  } else if (/(^|\.)linkedin\.com$/.test(location.hostname)) {
    // An open message window names the person at the top.
    const bubble = field?.closest('[class*="msg-overlay-conversation-bubble"], [class*="msg-convo-wrapper"]');
    if (bubble) name = firstText(['[class*="bubble-header__title"]', 'h2'], bubble);
    if (location.pathname.startsWith('/in/')) {
      const h1 = document.querySelector<HTMLElement>('main h1');
      if (!name) name = (h1?.innerText ?? '').trim();
      const section = h1?.closest('section');
      headline = section ? firstText(['.text-body-medium', '[data-generated-suggestion-target]'], section) : '';
      company = firstText(['[aria-label^="Current company"]', 'button[aria-label*="Current company"]']).replace(/^Current company:\s*/i, '');
    }
  }
  name = name.replace(/\s+/g, ' ').replace(/\s*\(.*?\)\s*/g, ' ').trim();
  if (!name) return undefined;
  if (!company) {
    const at = headline.match(/\b(?:at|@)\s+([^|,·•]+)/i);
    if (at) company = at[1].trim();
  }
  const firstName = name.replace(/^(dr|mr|mrs|ms|miss)\.?\s+/i, '').split(/\s+/)[0];
  return { name, firstName, headline, company, profileUrl: location.href.split('?')[0] };
}

export function pageContext(field?: Element): PageContext {
  const recruiter = recruiterOnPage(field);
  const realDescription = firstText(DESCRIPTION);
  // On a profile page there is no job post, so do not guess one from the page heading.
  const description = realDescription || (!recruiter ? ((document.querySelector('main') as HTMLElement | null)?.innerText ?? '').slice(0, 6000) : '');
  const jobTitle = firstText(JOB_TITLE) || (realDescription ? text('h1') : '');
  const company = firstText(COMPANY) || (!recruiter ? meta('og:site_name') : '');
  return {
    url: location.href.split('?')[0],
    pageTitle: document.title,
    jobTitle: jobTitle || undefined,
    company: company || undefined,
    jobDescription: description ? description.slice(0, 6000) : undefined,
    recruiter,
  };
}
