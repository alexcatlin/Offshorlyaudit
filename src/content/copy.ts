// Visitor-facing copy. UK English; plain, direct, anti-hype; written for a non-technical
// business owner.
//
// Rules: never use the word "vulnerable". No figures for the visitor's business. Never
// say the proof of concept is free or fixed-price. Never quote the lender first-tool saving.
import type {
  AiStatus,
  Confidence,
  Efficiency,
  ErrorCode,
  Lvl,
  Owner,
  Status,
  IndustryId,
  Region,
  TeamSize,
} from '../../shared/types.js';
import { FOUNDRY_PLATFORMS, REGIONS } from '../../shared/types.js';
import { INDUSTRIES, INDUSTRY_IDS } from '../../shared/industries.js';
import { CTA } from '../../shared/services.js';

export interface LoadingStage {
  /** Seconds after submit when this message appears. */
  afterSec: number;
  text: string;
}

export const LOADING_STAGES: readonly LoadingStage[] = [
  { afterSec: 0, text: 'Reading your homepage' },
  { afterSec: 3, text: 'Following key pages' },
  { afterSec: 7, text: 'Checking security and WordPress' },
  { afterSec: 11, text: 'Checking search basics and speed' },
  { afterSec: 18, text: 'Still checking… slow sites take a little longer' },
];

export const TEAM_SIZE_OPTIONS: readonly { value: TeamSize; label: string }[] = [
  { value: '1-10', label: '1–10 people' },
  { value: '11-50', label: '11–50 people' },
  { value: '51-200', label: '51–200 people' },
  { value: '200+', label: 'More than 200 people' },
];

export const REGION_OPTIONS: readonly { value: Region; label: string }[] = (Object.keys(REGIONS) as Region[]).map((value) => ({
  value,
  label: REGIONS[value],
}));

/** Staged messages while the AI tab is pending (Amendment 4 §7). */
export const AI_LOADING_STAGES: readonly LoadingStage[] = [
  { afterSec: 0, text: 'Reading what your business does' },
  { afterSec: 8, text: 'Matching common automations in your industry' },
  { afterSec: 20, text: 'Checking every quote against your pages' },
];

/** Options for the industry select, in playbook order. The blank option is "not sure". */
export const INDUSTRY_OPTIONS: readonly { value: IndustryId; label: string }[] = INDUSTRY_IDS.map((id) => ({
  value: id,
  label: INDUSTRIES[id].label,
}));

export const QUIZ_INDUSTRIES: readonly IndustryId[] = [
  'accounting',
  'legal',
  'financial-services',
  'insurance',
  'property',
  'recruitment',
  'construction-trades',
  'logistics',
  'ecommerce-retail',
  'agencies',
  'software-saas',
];

export const INDUSTRY_ICONS: Record<IndustryId, string> = {
  accounting: '📊',
  legal: '⚖️',
  'financial-services': '💷',
  insurance: '🛡️',
  property: '🏠',
  recruitment: '🧑‍💼',
  healthcare: '🏥',
  'construction-trades': '🔧',
  manufacturing: '🏭',
  logistics: '🚚',
  'ecommerce-retail': '🛒',
  'hospitality-travel': '🧳',
  'education-training': '🎓',
  agencies: '🎨',
  'software-saas': '💻',
  nonprofit: '🤝',
};

export const TOOL_OPTIONS: readonly string[] = [
  'Spreadsheets',
  'Accounts package',
  'CRM',
  'Shared inbox',
  'Team chat',
  'Project board',
  'Google Workspace',
  'Microsoft 365',
];

export const EFFICIENCY_LABELS: Record<Efficiency, string> = {
  'time-per-task': 'Less time per task',
  turnaround: 'Faster turnaround',
  capacity: 'More work handled by the same team',
  'error-rate': 'Fewer mistakes',
  'tool-costs': 'Lower software costs',
};

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  likely: 'Likely fit',
  'worth-checking': 'Worth checking',
};

/** First line of "Why we think so": what the pill means. Industry ideas are always worth-checking, so no "your site" there. */
export const CONFIDENCE_MEANINGS: Record<Confidence, string> = {
  likely: 'Rated likely fit: your site or your answers point to this directly.',
  'worth-checking': 'Rated worth checking: the evidence is indirect, so it is best confirmed in a conversation.',
};

export const STATUS_LABELS: Record<Status, string> = {
  fail: 'Fix',
  warn: 'Improve',
  pass: 'Passed',
  info: 'Note',
};

export const IMPACT_LABELS: Record<Lvl, string> = {
  high: 'High impact',
  medium: 'Medium impact',
  low: 'Low impact',
};

export const EFFORT_LABELS: Record<Lvl, string> = {
  low: 'Quick fix',
  medium: 'Some work',
  high: 'A project',
};

export const OWNER_LABELS: Record<Owner, string> = {
  leadership: 'For you',
  marketing: 'For marketing',
  developer: 'For your developer',
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Report actions row: Save as PDF, Copy link, and (Phase 4) email (Amendment 5). */
const ACTIONS = {
  pdf: 'Save as PDF',
  pdfShort: 'PDF',
  /** In the status line under the row, after Save as PDF is clicked. */
  pdfHint: "In the print window, choose 'Save as PDF' as the destination.",
  waiting: 'Available when the report has finished loading.',
  preparing: (fit: boolean, ai: boolean) => {
    const what = [fit && 'customer fit', ai && 'AI ideas'].filter(Boolean).join(' and ') || 'AI ideas';
    return `Finishing your ${what}…`;
  },
  done: 'Your full report is ready.',
  printOrphan: "Open this page from the report's Save as PDF button.",
  copyLink: 'Copy link',
  copied: 'Link copied',
  linkCopied: 'Link copied.',
  /** Clipboard refused (e.g. inside an iframe): the URL is shown selected instead. */
  linkReady: 'Select the link and copy it.',
  linkScope: (date: string) => `Anyone with this link can view this report, including your answers, until ${date}.`,
  linkEmailed: (masked: string) => `Emailed to ${masked}. Check your spam folder if it does not arrive.`,
  linkLabel: 'Link to this report',
  deleteLink: 'Delete link',
  deleteTitle: 'Delete this link?',
  deleteConfirm: (emailed: boolean) =>
    `Anyone who opens it will see that the report has expired or been deleted.${emailed ? ' The link in your email will stop working too.' : ''} You can't undo this.`,
  deleting: 'Deleting…',
  linkDeleted: 'Link deleted. Anyone who opens it now sees that it has expired. Use Copy link to make a new one.',
  linkDeletedEmailed: 'Link deleted. The link in your email no longer works. Use Copy link to make a new one.',
  sessionExpired:
    "This report is no longer held on our server, so it can't be shared or emailed. Run the audit again with the same site and email to share it.",
  shareUnavailable: "Sharing isn't available right now. Please try again later.",
  // Phase 4: email the report (shown only when features.email is true).
  email: 'Email me this report',
  emailShort: 'Email',
  emailTitle: 'Email this report',
  emailSending: 'Sending…',
  emailDone: 'Email sent',
  emailConfirm: (masked: string) => `We'll email a link to this report to ${masked}. We only send to the address you entered.`,
  emailSend: 'Send',
  emailCancel: 'Cancel',
  emailFailed: "We couldn't send the email just now. Copy the link instead.",
  emailAlready: "We've already emailed this report.",
} as const;

const ADVANCED = {
  eyebrow: 'AI agents at work',
  heading: 'Watch three AI agents build your workflow',
  cardIntro: 'Pick one of your ideas and answer two or three questions. Three AI agents then work on it one after another, while you watch, and hand you a blueprint of the workflow.',
  banner: {
    lead: 'New:',
    text: ' watch 3 AI agents build a workflow for one of your ideas, live.',
    cta: 'Try it live →',
    short: 'New: watch AI agents build one of your ideas →',
  },
  start: 'Try it on one of your ideas',
  resume: 'Carry on',
  watch: 'Watch them work',
  cardWorking: (n: number, name: string) => `Agent ${n} of 3 working: ${name}`,
  cardStopped: 'One of the agents stopped. Open it to try again.',
  readyHeading: 'Your workflow blueprint is ready',
  view: 'Open the blueprint',
  progress: (n: number) => `Step ${n} of 3`,
  agentProgress: (n: number) => `Agent ${n} of 3`,
  runDoneHeading: 'Blueprint ready',
  close: 'Close',
  backToReport: 'Back to my report',
  keepReading: 'Keep reading my report',
  pickLegend: 'Which idea should the agents work on?',
  pickIntro: "We'll ask two or three quick questions. Then three AI agents take turns: one re-reads your website, one maps the steps, and one checks the risks and adds points where a person approves.",
  votedHint: 'you marked this useful',
  other: 'Something else',
  otherLabel: 'What would you like help with?',
  otherPlaceholder: 'For example: chasing unpaid invoices',
  pickRequired: 'Choose an idea, or tell us what you would like help with.',
  next: 'Ask me the questions',
  loadingQuestions: 'Preparing your questions…',
  loadingDetail: "This usually takes under a minute. You can close this and keep reading your report; we'll carry on in the background.",
  questionsHeading: 'A few quick questions',
  questionsIntro: (idea: string) => `A few questions about "${idea}". Tap the answer closest to yours and add a note if it helps. Skip anything you're not sure about.`,
  noteLabel: 'Add a note',
  submit: 'Start the agents',
  privacy: (alert: boolean) =>
    `Your idea and answers go to Anthropic's Claude, which runs the agents. We add your answers and the blueprint to our CRM${alert ? ' and email them to our sales team' : ''} so we can follow up. Your email is never sent to Anthropic.`,
  runHeading: 'The agents are working',
  runIntro: (idea: string) => `Three agents take turns on "${idea}".`,
  runAway: 'You can close this. The card under your report shows when the blueprint is ready.',
  retry: 'Try again',
  agents: {
    research: { name: 'Research agent', role: 'Re-reads your website for this process', doing: ['Opening your pages', 'Finding how this work is done today', 'Picking a quote that shows it'] },
    process: { name: 'Process agent', role: 'Maps the steps and the tools each one needs', doing: ['Finding what starts the work', 'Mapping each step', 'Matching tools to each step'] },
    risk: { name: 'Risk agent', role: 'Spots risks and adds human checks', doing: ['Finding steps that could go wrong', 'Adding human approval points', 'Checking nothing goes out unapproved'] },
  },
  status: { queued: 'Waiting its turn', working: 'Working', done: 'Done', failed: 'Stopped' },
  handoff: { research: 'Hands what it found to the Process agent', process: 'Hands the steps to the Risk agent', risk: 'Hands the checked workflow to your blueprint' },
  fromPage: (label: string) => `From your ${label} page`,
  announceWorking: (name: string) => `${name} working.`,
  announceDone: (name: string) => `${name} done.`,
  bp: {
    eyebrow: 'Your workflow blueprint',
    listLabel: 'Workflow blueprint, step by step',
    kind: { trigger: 'Starts when', agent: 'AI agent', check: 'A person approves', outcome: 'Result' },
    uses: 'Uses',
    handoffPrefix: 'Passes on',
    stats: (steps: number, checks: number, tools: number) =>
      [plural(steps, 'step', 'steps'), plural(checks, 'human check', 'human checks'), plural(tools, 'tool', 'tools')].join(' · '),
  },
  measureHeading: 'Measure first',
  risksHeading: 'What could go wrong',
  buildHeading: "What we'd build first",
  foundHeading: 'What each agent found',
  planNote: 'A starting point to test, not a promise. The agents worked from your public website and your answers.',
  ctaHeading: 'Want us to build this with you?',
  ctaText:
    "In a free consultation we'll walk through this blueprint, check it against your real numbers, and tell you straight if it isn't worth building.",
  fullHeading: "We're full for today",
  fullText:
    "Our agents take on a limited number of ideas each day and today's are taken. Book a free consultation and we'll work through it with you instead.",
  failed: "We couldn't finish that just now. Please try again.",
  finalText: "We couldn't finish your blueprint this time. Book a free consultation and we'll work through it with you.",
  finalHeading: "We couldn't finish your blueprint",
  expiredHeading: 'This report has timed out',
  expired: "This report is no longer held on our server, so the agents can't work on it. Run the audit again to try.",
} as const;

/**
 * Friendly error text per API error code. `serverError` is the server's own `error`
 * string, used where the wording builds on it (guide §6.1).
 */
export const ERROR_COPY: Record<ErrorCode, (serverError: string, retryAfterSec?: number) => string> = {
  bad_request: () => "That doesn't look like a website address. Please check it and try again.",
  forbidden: () => 'This request was blocked. Please reload the page and try again.',
  site_not_found: (e) => `${e} Please check the address and try again.`.trim(),
  site_unreadable: (e) =>
    `We couldn't read this website, so we haven't produced an audit. ${e} That is worth knowing in itself: AI assistants and some search tools read sites the same way, so they may be shut out too.`.replace(
      /\s+/g,
      ' ',
    ),
  rate_limited: (_e, retryAfterSec) => {
    const minutes = Math.max(1, Math.ceil((retryAfterSec ?? 60) / 60));
    return `You've run a few audits already. Please try again in ${plural(minutes, 'minute', 'minutes')}.`;
  },
  not_found: () => 'This report has expired. Please run the audit again.',
  busy: () => "We're running a lot of audits right now. Please try again in a minute.",
  server_error: () => 'Something went wrong on our side. Please try again.',
  email_invalid: () => "We couldn't confirm that email address can receive email. Please check it and try again.",
  email_used: () =>
    "This email has already been used for a free audit. Want to go further? Book a free 30-minute call and we'll walk through your site and where AI could help.",
  session_expired: () => ACTIONS.sessionExpired,
  not_ready: () => ACTIONS.waiting,
  already_sent: () => ACTIONS.emailAlready,
  share_unavailable: () => ACTIONS.shareUnavailable,
  email_failed: () => ACTIONS.emailFailed,
  advanced_full: () => ADVANCED.fullText,
  advanced_used: () => ADVANCED.finalText,
};

export const COPY = {
  form: {
    urlRequired: 'Please enter your website address.',
    urlInvalid: "That doesn't look like a website address. Please check it and try again.",
    teamSizeLabel: 'How big is your team?',
    emailRequired: 'Please enter your email address.',
    emailInvalid: "That doesn't look like an email address. Please check it and try again.",
    leadNotice:
      "We'll add your email, site, answers and results to Offshorly's CRM and sales team so we can follow up. One free audit per email.",
    marketingOptIn: 'Email me occasional ideas and offers from Offshorly. You can unsubscribe at any time.',
    privacyNotice:
      "Anthropic's Claude analyses your site and answers, never your email.",
    privacyLinkLabel: 'Privacy policy',
    emailUsedContact: "Or tell us what you're building",
  },

  quizPickers: {
    addPlaceholder: 'Type a tool',
    team: { '1-10': '1–10 people', '11-50': '11–50 people', '51-200': '51–200 people', '200+': '200+ people' },
    teamUnit: 'people',
    teamNotSet: 'Not set',
    addLabel: 'Add your own tool',
    addButton: '+ Add your own',
    toolsFull: 'That is the most we can take, so remove one to add another.',
  },

  quiz: {
    titleBefore: 'See your website the way your ',
    titleGradient: 'next customer',
    titleAfter: ' does',
    sub: 'Security, SEO and speed checks, a customer-fit score, and AI ideas that save your team hours.',
    start: 'Start my free audit →',
    urlLabel: 'Your website',
    emailLabel: 'Your work email',
    didYouMean: 'Did you mean',
    nameLabel: 'Your first name',
    optional: '(optional)',
    example: {
      caption: 'Example report',
      description: 'Illustration of a report with a customer-fit score, a fix-first list and an AI idea.',
      fit: {
        eyebrow: 'Customer fit',
        title: 'Does your site speak to them?',
        score: 62,
        quote: '“We help businesses grow” — says nothing a customer can check',
      },
      fix: {
        eyebrow: 'Fix first',
        title: 'Security, SEO and speed',
        rows: [
          { text: 'Contact form has no spam check', tag: 'High', level: 'bad' },
          { text: 'Missing page descriptions', tag: 'Medium', level: 'warn' },
          { text: 'SSL certificate valid', tag: 'Pass', level: 'ok' },
          { text: 'Hero image is 2.4 MB', tag: 'Medium', level: 'warn' },
        ],
      },
      idea: {
        eyebrow: 'AI idea',
        title: 'Chase overdue invoices',
        steps: ['Spot invoices past due', 'Draft a polite reminder', 'A person approves, then send'],
        aiStep: 'Log the payment when it lands',
      },
    },
    steps: [
      { question: 'What does your business do?', help: 'So we match AI ideas that work in businesses like yours.' },
      { question: 'How big is your team?', help: 'Helps us size the ideas to how your team works.' },
      { question: 'Where do you do business?', help: 'Pick any that apply. So the ideas fit how business works there.' },
      { question: 'Which tools does your team use day to day?', help: 'Pick any that apply, or add your own.' },
    ],
    ai: {
      titleBefore: 'See where ',
      titleGradient: 'AI could save your team hours',
      titleAfter: '',
      sub: "Give us your website. We'll show you 4 ideas to test, where to start with each, and three AI agents building one of them live. Security and website checks are included.",
    },
    timeSink: {
      question: "What would you most like to take off your team's plate?",
      help: 'Pick any that apply, or add your own.',
      addLabel: 'Add your own',
      placeholder: 'Type your own',
      options: ['Chasing invoices', 'Answering the same enquiries', 'Scheduling', 'Copying data between systems', 'Reporting'],
    },
    otherBusiness: 'Other',
    describeBusinessLabel: 'Describe your business',
    describeBusinessPlaceholder: 'For example: dental practice',
    stepOf: (n: number, total: number) => `Step ${n} of ${total}`,
    back: '← Back',
    skipStep: 'Skip',
    next: 'Next',
    last: 'Run my free audit',
  },

  loading: {
    heading: 'Running your audit',
    sub: 'The website audit takes a few seconds. Customer fit and AI ideas follow on the report.',
  },

  report: {
    heading: (domain: string, ai = false) => `${ai ? 'AI' : 'Website'} audit for ${domain}`,
    tabsLabel: 'Report sections',
    tabWebsite: 'Website audit',
    tabAi: 'Where AI can help',
    /** One line under each tab label; short enough for a 375px screen. */
    tabWebsiteHint: 'Customer fit, SEO, security, speed',
    tabAiHint: 'Ideas for your business',
    /** The unselected tab's hint is an action. */
    tabWebsiteAction: 'See your scores',
    tabAiAction: (n: number) => `See ${n} ${n === 1 ? 'idea' : 'ideas'}`,
    tabAiPending: 'Writing your ideas',
    tabAiCount: (n: number) => `${n} ${n === 1 ? 'idea' : 'ideas'}`,
    pending: 'Still reading your pages…',
    pendingDetail: 'This part usually takes under a minute. You can read the rest of the report meanwhile.',
  },

  context: {
    buyerFitUnavailable:
      "We couldn't assess customer fit this time, so the measured checks below stand alone.",
    buyerFitThin:
      'Your homepage came back almost empty when we read it, so we skipped the customer-fit assessment. The measured checks below still stand.',
  },

  verdict: {
    scoreLabel: 'Customer fit',
    outOf: 'out of 100',
    oneSentence: 'In one sentence',
    brutalTruth: 'The brutal truth',
    pending: 'Reading your pages to score how well your site speaks to your likely customers.',
  },

  tiles: {
    allClear: 'Everything we checked is in order',
    summary: (fix: number, improve: number) => {
      const parts: string[] = [];
      if (fix) parts.push(`${fix} to fix`);
      if (improve) parts.push(`${improve} to improve`);
      return parts.join(', ');
    },
    startWith: 'Start with:',
  },

  whatsWorking: {
    heading: "What's working",
    empty: 'Nothing stood out as a clear strength for this customer.',
    pending: 'Looking for the strengths a customer would notice on your site.',
  },

  buyerFit: {
    heading: 'Customer fit',
    summary: (n: number, weakest: string, score: number) =>
      `${n} things this customer looks for. Weakest: ${weakest} (${score}/10)`,
    intro:
      'Each criterion is scored out of 10 from what your pages actually say. The overall score is an average in which the criteria that matter most to this customer count more: critical three times, important twice and supporting once, so it can differ slightly from a simple average.',
    weight: { high: 'Critical', medium: 'Important', low: 'Supporting' },
    outOfTen: (n: number) => `${n} out of 10`,
    viewPage: (label: string) => `See it on: ${label}`,
    mismatchHeading: 'Where your site undercuts itself',
    mismatchSummary: (n: number) => `${n} ${n === 1 ? 'place that weakens' : 'places that weaken'} your message`,
    actionsHeading: 'How to win this customer',
    actionsSummary: (now: number, later: number) => {
      const parts = [now && `${now} to do first`, later && `${later} to do later`].filter(Boolean).join(', ');
      return `${plural(now + later, 'change', 'changes')}: ${parts}`;
    },
    doNow: 'Do first',
    longerTerm: 'Do later',
    fixSectionLabel: 'Customer fit',
  },

  detail: {
    show: 'Show detail',
    hide: 'Hide detail',
    messageHeading: 'Content checks',
    technicalHeading: 'Technical checks',
  },

  ai: {
    intro: "Ideas to test in a free consultation, not promises. We've only read your public website.",
    whyWeThinkSo: 'Why we think so',
    howAiCouldHelp: 'How AI could help',
    likelyBenefit: 'Likely benefit',
    measureFirst: 'Measure first',
    firstStep: 'Where to start',
    inYourIndustry: 'How others do it',
    industryBadgeInferred: 'inferred from your site',
    siteGroupHeading: 'From what we read on your site',
    /** With no label (the generic fallback industry), a heading that names no industry. */
    industryGroupHeading: (label?: string) => (label ? `Common in your industry: ${label}` : 'Common in businesses like yours'),
    industryGroupIntro: 'Common ways businesses like yours use AI. Not checked against your site.',
    /** Same wording as the group heading; no label (the generic fallback) names no industry. */
    basisIndustry: (label?: string) => (label ? `Common in your industry: ${label}` : 'Common in businesses like yours'),
    basisTools: (tools: string) => `Your tools: ${tools}`,
    basisQuote: 'From your website',
    basisAnswer: 'From your answer',
    basisStack: 'From the tools your site uses',
    basisToldUs: 'You told us',
    basisTeamSize: (size: string) => `Your team size: ${size}`,
    basisDetected: (name: string) => `Your site uses ${name}`,
    processLabel: 'The work today',
    confidenceLabel: 'How sure we are',
    businessHeading: 'What we think you do',
    ideasHeading: (n: number) => (n === 1 ? 'One idea worth testing' : `${n} ideas worth testing`),
    serviceLink: (name: string) => `${name} at Offshorly`,
    proofLink: 'Read the case study',
    pitchHeading: 'Find where AI would actually pay off',
    pitchText:
      "Most repetitive work never shows up on a public website. In a free consultation we look at how your team spends its week, find the process that costs most by hand, and tell you straight if AI isn't worth it.",
    thinHeading: 'AI tools read sites the same way',
    thinTab:
      "Your homepage came back almost empty when we read it, which usually means the site builds its content in the browser. So we haven't suggested AI ideas. That is worth knowing in itself: AI assistants and some search tools read sites the same way, so they may be shut out too. Security and website health are still measured: see the Website audit tab.",
    unavailableTab: "AI ideas aren't available right now.",

    suggestedService: 'How Offshorly would approach it',
    proofLabel: 'An Offshorly client result. Your numbers will differ.',
    notWorthItHeading: 'Probably not worth automating',
    thin: "Your homepage came back almost empty when we read it, which usually means the site builds its content in the browser. So we haven't suggested AI ideas. That is worth knowing in itself: AI assistants and some search tools read sites the same way, so they may be shut out too. Security and website health below are still measured.",
    insufficient:
      "We couldn't find enough on your public website to suggest AI ideas we'd stand behind. That's normal: most repetitive work never shows up on a website. A free consultation is the quickest way to find where AI would actually pay off, and we'll tell you straight if it wouldn't.",
    unavailable:
      "AI ideas aren't available right now. Security and website health below are still measured. Please try again later for AI ideas.",
    fixtureBanner: 'Sample AI output for development, not an analysis of this site',
    // Phase 5: examples from an industry web search.
    /** `phrase` is the in-sentence form (industryPhrase), e.g. "software and SaaS". */
    examplesHeading: (phrase?: string) => (phrase ? `What others in ${phrase} are doing` : 'What others in your industry are doing'),
    examplesIntro: (date: string) => `From a web search on ${date}. We haven't checked these third-party sources.`,
    examplesSource: 'Source:',
    basisSource: 'Seen elsewhere',
  },

  fixFirst: {
    heading: 'Fix these first',
    intro: 'The changes we would make first, across everything we checked.',
    empty: 'Nothing urgent stood out. Everything we checked is in order or close to it.',
  },

  foundry: {
    platforms: FOUNDRY_PLATFORMS,
    // TBC
    eyebrow: 'Foundry by Offshorly',
    // TBC
    heading: (platform: string) => `Your site runs on ${platform}.`,
    // TBC
    headingAccent: 'Foundry can flatten it.',
    // TBC
    foundUnit: (n: number) => (n === 1 ? 'issue' : 'issues'),
    // TBC
    foundCaption: 'in areas Foundry improves',
    // TBC
    count: (n: number) => `${n} ${n === 1 ? 'issue' : 'issues'} found`,
    // TBC
    pitch: (platform: string) =>
      `Foundry is our service that copies your ${platform} site and rebuilds it as a flat site. It keeps the look and removes the moving parts that cause problems.`,
    // TBC
    benefits: [
      { label: 'Security', area: 'security', text: 'Flat pages have no database or admin login to attack.' },
      { label: 'SEO', area: 'seo', text: 'Clean, complete pages that search engines read in full.' },
      { label: 'Performance', area: 'performance', text: 'Pages are built ahead of time, so they load fast.' },
      { label: 'AI-managed content', area: null, text: 'AI keeps your content up to date, and our team checks every change.' },
    ] as const,
    // TBC
    button: 'Book a call about Foundry',
    // TBC
    buttonNote: 'Free 30-minute call.',
  },

  security: {
    heading: 'Website security',
    intro:
      'We checked the security settings your site shows to every visitor, and whether your domain stops other people sending fake emails in your name. We did not try to break in.',
  },

  wordpress: {
    heading: 'WordPress',
    intro: 'What your site shows publicly about its WordPress software.',
    updatesNote: 'Updates often include security fixes.',
    versionNotShown: 'Version not shown publicly',
    securityFixChip: 'Security fix available',
    notListed: 'Not in the WordPress directory (premium or custom), so no public update information',
    closed: 'Closed: no longer available in the WordPress.org directory',
    stale: 'Not updated in over two years',
    running: 'Running',
    latest: 'Latest',
    knownIssues: (count: number) => `${plural(count, 'known security issue', 'known security issues')} in the versions we saw`,
    highest: (rating: string) => `Highest: ${rating}`,
    knownIssuesBody: 'Updating usually fixes them. We share the full list with the site owner on request.',
    wordfenceSource: 'Source: Wordfence Intelligence',
    shareDetails: 'We share full details with the site owner on request.',
    wordfenceAttribution: 'Vulnerability data: Wordfence Intelligence',
    wordfenceUrl: 'https://www.wordfence.com/threat-intel/',
    core: 'WordPress core',
    plugins: 'Plugins and theme',
    plugin: 'Plugin',
    theme: 'Theme',
    statusLatest: 'Up to date',
    statusOutdated: 'Update available',
    statusInsecure: 'Listed as insecure by WordPress.org',
    statusUnknown: 'No public update information',
    sourceGenerator: 'seen in the page code',
    sourceFeed: 'seen in the news feed',
    sourceAsset: "seen in the page's file links",
    sourceStylesheet: "seen in the theme's stylesheet",
    unknownVersion: 'Not visible',
  },

  /** One muted line when a measured part missed the audit deadline. */
  omittedChecks: "Some checks didn't finish in time and aren't shown.",

  health: {
    heading: 'Website health',
    intro: 'How well search engines can find and read your site (SEO), how readable it is for AI tools, and how fast it loads.',
    groups: { seo: 'Search (SEO)', geo: 'AI readiness', spd: 'Speed' },
    notScored: 'Not scored',
    googleSpeedNote: "Google's speed result varies a little between tests.",
    noGoogleSpeedNote: "A full loading-time score from Google's test isn't included.",
  },

  firstImpression: {
    heading: 'First impression',
    biggestGap: 'Biggest gap',
    workingFor: 'Working for you',
    workingAgainst: 'Working against you',
    why: 'Why:',
  },

  checks: {
    passedCount: (n: number) => `${plural(n, 'check', 'checks')} passed`,
    showPassed: 'Show passed checks',
    hidePassed: 'Hide passed checks',
    allClear: 'Everything we checked is in order',
  },

  offshorlyCanHelp: 'Offshorly can help with this',

  sectionLabels: {
    security: 'Website security',
    health: 'Website health',
    'buyer-fit': 'Customer fit',
  },

  whatWeRead: {
    heading: 'Pages we analysed',
    summary: (n: number) => `${n} ${n === 1 ? 'page' : 'pages'} from your public website`,
    /** Phase 5: only when web-search results were used for this report. */
    /** `phrase` is the in-sentence form (industryPhrase), e.g. "construction and trades". */
    searched: (phrase: string) => `We also searched the web for examples from ${phrase}. Nothing about you or your site was sent.`,
  },

  cta: {
    heading: 'Want to test one of these ideas?',
    text: "One process first, measured before the next. In a free consultation we look at your real numbers, and we'll tell you straight if AI isn't worth it.",
    secondaryHeading: 'Talk it through with us',
    secondaryText: "Book a call, or tell us what you're working on.",
    pitchHeading: 'Talk to us about where AI would pay off',
    websiteHeading: 'Want help with these fixes?',
    websiteText:
      "We build and look after websites, and we'll tell you straight which fixes matter and which can wait.",
    primary: CTA.consultation.label,
    secondary: "Tell us what you're building",
  },

  footer: {
    heading: 'About this report',
    disclaimer: 'We only look at what your site shows any visitor. This is not a penetration test.',
    ai: "Your pages and answers are analysed by Anthropic's Claude. Your email is never sent to Anthropic.",
    crmShort: 'We keep your details in our CRM to follow up.',
    crmLabel: 'Follow-up',
    crm: 'To follow up, we keep your name, email, site, answers and a results summary in our CRM. If you share or email your report, we add its link too.',
    crmWithAlert:
      'To follow up, we keep your name, email, site, answers and a results summary in our CRM and email them to our sales team via Resend. If you share or email your report, we add its link to the CRM too.',
    /** The <summary> of the folded list. */
    more: 'How we handle your data',
    savedLabel: 'Saved reports',
    /** When sharing is off. */
    savedOff: "We don't save reports or create share links. Results are otherwise held briefly in memory.",
    /** When sharing is on (Amendment 5). */
    savedOn: (days: number) =>
      `We only save a report if you share or email it. A saved report has no email address attached, can be seen by anyone with its link, is hidden from search engines, and is deleted after ${days} days or as soon as you delete the link. Otherwise results are held briefly in memory.`,
    ratingsLabel: 'Idea ratings',
    ratings: "If you rate an idea, we keep your rating, the idea and the site's address for up to a year, with no email attached.",
    advancedLabel: 'Agent blueprints',
    advanced: (alert: boolean) =>
      `If you run the agents on an idea, your idea and answers are sent to Anthropic's Claude, which runs them, and we add your answers and the blueprint to our CRM${alert ? ' and email them to our sales team via Resend' : ''}. Your email is never sent to Anthropic.`,
    countsLabel: 'Usage counts',
    counts:
      'We also count audits, report views and booking-button clicks as daily totals, with nothing that identifies you. If you accept analytics cookies on offshorly.com, Google Analytics also records when you start the audit, each quiz step, when your report is ready and booking clicks, with the campaign you arrived from.',
    /** Only when report email is on (Phase 4). */
    emailLabel: 'Emailed reports',
    privacyEmail: 'If you ask us to email the report, we send it to the address you entered through our email provider, Resend.',
    sourcesLabel: 'Data sources',
  },

  errors: {
    network: "We couldn't reach the audit service. Please check your connection and try again.",
    render: "We couldn't display this report. Refresh the page and run the audit again.",
    renderButton: 'Start again',
  },

  aiStatusNote: {
    pending: '',
    ok: '',
    fixture: 'Sample AI output for development, not an analysis of this site',
    thin: 'AI ideas skipped: the homepage text was almost empty',
    insufficient: 'Not enough public evidence for AI ideas',
    unavailable: "AI ideas aren't available right now",
  } satisfies Record<AiStatus, string>,

  standalone: {
    footer: 'Offshorly Ltd. UK-led AI development company.',
  },

  actions: ACTIONS,

  advanced: ADVANCED,

  feedback: {
    question: 'Was this idea useful?',
    up: 'Useful',
    down: 'Not useful',
    thanks: 'Thanks for telling us.',
  },

  shared: {
    banner: (domain: string, created: string, expires: string) =>
      `Shared report for ${domain}, created ${created}. This link stops working on ${expires}.`,
    disclaimer: (domain: string, date: string) =>
      `Generated automatically from the public pages of ${domain} on ${date}. Quotes are that site's own words, and the site may have changed since.`,
    expired: 'This report link has expired or been deleted.',
    cta: 'Run a free audit of your own site',
    loading: 'Loading the shared report…',
  },

  print: {
    header: (domain: string, date: string, ai = false): string => `${COPY.report.heading(domain, ai)} · ${date} · Offshorly`,
    websiteHeading: 'Website audit',
    aiHeading: 'Where AI can help',
  },
} as const;
