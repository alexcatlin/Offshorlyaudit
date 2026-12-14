// One compact row under the ContextBar (Amendment 5): Save as PDF, and in live mode Copy link
// (Phase 3) and "Email me this report" (Phase 4, only when `features.email` is true).
// Disabled until buyer fit and the AI ideas settle, so a PDF, link or email never shows "pending".
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AuditReport, Features } from '../../shared/types.js';
import { AuditError, createShare, deleteShare, emailReport } from '../api.js';
import { COPY } from '../content/copy.js';
import { isEmbedded } from '../embed/resize.js';
import { formatDate, maskEmail } from '../lib/report.js';
import { Icon, Spinner } from './ui.js';

const C = COPY.actions;

type ShareState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'shared'; url?: string; expiresAt: string; copied: boolean; busy?: boolean; error?: string }
  | { kind: 'deleted'; emailed: boolean }
  | { kind: 'message'; text: string };

type Shared = Extract<ShareState, { kind: 'shared' }>;

type EmailState = { kind: 'idle' } | { kind: 'open'; error?: string } | { kind: 'sending' } | { kind: 'sent'; already: boolean };

export interface ReportActionsProps {
  report: AuditReport;
  mode: 'live' | 'shared';
  onPdf: () => void;
  /** Live mode: null/absent hides Copy link. */
  features?: Features | null;
  session?: string | null;
  /** Live mode: the address the audit was run with (masked in the confirm; sent back in the body). */
  email?: string | null;
}

export const isReportSettled = (r: AuditReport): boolean => r.aiStatus !== 'pending' && r.buyerFitStatus !== 'pending';

const errorText = (e: unknown): string => (e instanceof AuditError ? e.message : C.shareUnavailable);

export const shareText = (s: ShareState): string => {
  if (s.kind === 'shared') return s.error ?? (s.url && s.copied ? C.linkCopied : '');
  if (s.kind === 'deleted') return s.emailed ? C.linkDeletedEmailed : C.linkDeleted;
  return s.kind === 'message' ? s.text : '';
};

export interface ConfirmDialogProps {
  id: string;
  dialogRef: RefObject<HTMLDialogElement | null>;
  title: string;
  text: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  error?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDialog = (p: ConfirmDialogProps) => {
  useEffect(() => {
    const d = p.dialogRef.current;
    if (!d) return;
    const onClick = (e: MouseEvent) => e.target === d && !p.busy && d.close();
    d.addEventListener('click', onClick);
    return () => d.removeEventListener('click', onClick);
  }, [p.dialogRef, p.busy]);
  return (
    <dialog
      ref={p.dialogRef}
      id={p.id}
      class="oa-dialog"
      role={p.danger ? 'alertdialog' : undefined}
      aria-labelledby={`${p.id}-title`}
      aria-describedby={`${p.id}-text`}
      onCancel={(e) => p.busy && e.preventDefault()}
      onClose={p.onClose}
    >
      <div class="oa-dialog__body">
        <h2 id={`${p.id}-title`} class="oa-dialog__title">
          {p.title}
        </h2>
        <p id={`${p.id}-text`} class="oa-dialog__text">
          {p.text}
        </p>
        {p.error && (
          <p role="alert" class="oa-dialog__error">
            {p.error}
          </p>
        )}
        <div class="oa-dialog__actions">
          <button
            type="button"
            class="oa-button oa-button--outline"
            autofocus={p.danger}
            disabled={p.busy}
            onClick={() => p.dialogRef.current?.close()}
          >
            {C.emailCancel}
          </button>
          <button
            type="button"
            class={`oa-button ${p.danger ? 'oa-button--danger' : 'oa-button--primary'}`}
            autofocus={!p.danger}
            disabled={p.busy}
            aria-busy={p.busy}
            onClick={p.onConfirm}
          >
            {p.busy ? (
              <>
                <Spinner small />
                {p.busyLabel}
              </>
            ) : (
              p.confirmLabel
            )}
          </button>
        </div>
      </div>
    </dialog>
  );
};

export interface SharePanelProps {
  share: Shared;
  maskedEmail: string;
  emailed: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  deleteRef: RefObject<HTMLButtonElement | null>;
  onDelete: () => void;
}

export const SharePanel = ({ share, maskedEmail, emailed, inputRef, deleteRef, onDelete }: SharePanelProps) => {
  const date = formatDate(share.expiresAt);
  const scope = (
    <div class="oa-share__text">
      {emailed && (
        <p id="oa-share-emailed" class="oa-share__scope">
          {C.linkEmailed(maskedEmail)}
        </p>
      )}
      <p id="oa-share-scope" class="oa-share__scope">
        {C.linkScope(date)}
      </p>
    </div>
  );
  const described = `${share.copied ? '' : 'oa-share-hint '}${emailed ? 'oa-share-emailed ' : ''}oa-share-scope`;
  const del = (
    <button
      ref={deleteRef}
      type="button"
      class="oa-button oa-button--outline oa-button--small oa-button--danger-outline"
      onClick={onDelete}
    >
      {C.deleteLink}
    </button>
  );
  return (
    <div class="oa-share">
      {share.url ? (
        <>
          <label class="oa-share__label" for="oa-share-url">
            {C.linkLabel}
          </label>
          <div class="oa-share__row">
            <input
              ref={inputRef}
              id="oa-share-url"
              class="oa-share__url"
              type="text"
              readOnly
              value={share.url}
              aria-describedby={described}
              onFocus={(e) => (e.currentTarget as HTMLInputElement).select()}
            />
            {del}
          </div>
          {!share.copied && (
            <p id="oa-share-hint" class="oa-share__hint">
              {C.linkReady}
            </p>
          )}
          {scope}
        </>
      ) : (
        <div class="oa-share__foot">
          {scope}
          {del}
        </div>
      )}
    </div>
  );
};

/** Email errors: already sent and session expired have their own words; anything else → "copy the link". */
export const emailErrorText = (e: unknown): string => {
  if (e instanceof AuditError) {
    if (e.code === 'already_sent') return C.emailAlready;
    if (e.code === 'session_expired') return C.sessionExpired;
    if (e.code === 'rate_limited' || e.code === 'not_ready') return e.message;
  }
  return C.emailFailed;
};

const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const isAlreadySent = (e: unknown): boolean => e instanceof AuditError && e.code === 'already_sent';

const isCopyBusy = (s: ShareState): boolean => s.kind === 'busy' || (s.kind === 'shared' && !!s.busy);

const getEmailStatus = (mail: EmailState, linkEmailed: boolean): { modifier: string; text: string | false } => {
  if (mail.kind !== 'sent' || !linkEmailed) return { modifier: '', text: false };
  if (mail.already) return { modifier: ' oa-actions__status--notice', text: C.emailAlready };
  return { modifier: ' oa-visually-hidden', text: C.emailDone };
};

const announcedText = (text: string, flash: boolean): string => (text === C.linkCopied && !flash ? '' : text);

const shareStatusClass = (s: ShareState, text: string): string =>
  `oa-actions__status${s.kind === 'deleted' ? ' oa-actions__status--notice' : ''}${text === C.linkCopied ? ' oa-visually-hidden' : ''}`;

interface EmailTriggerProps {
  triggerRef: RefObject<HTMLButtonElement | null>;
  settled: boolean;
  sent: boolean;
  onOpen: () => void;
}

const EmailTrigger = ({ triggerRef, settled, sent, onOpen }: EmailTriggerProps) => (
  <button
    ref={triggerRef}
    type="button"
    class="oa-button oa-button--outline oa-button--small"
    aria-haspopup="dialog"
    disabled={!settled}
    aria-disabled={sent}
    aria-label={sent ? undefined : C.email}
    onClick={() => !sent && onOpen()}
  >
    <Icon name="mail" size={14} />
    {sent ? C.emailDone : C.emailShort}
  </button>
);

const ActionsHint = ({ report, mode, settled }: { report: AuditReport; mode: 'live' | 'shared'; settled: boolean }) => (
  <output class="oa-actions__hint">
    {settled ? (
      mode === 'live' && <span class="oa-visually-hidden">{C.done}</span>
    ) : (
      <>
        <Spinner small />
        {C.preparing(report.buyerFitStatus === 'pending', report.aiStatus === 'pending')}
      </>
    )}
  </output>
);

export const ReportActions = ({ report, mode, onPdf, features, session, email }: ReportActionsProps) => {
  const [share, setShare] = useState<ShareState>({ kind: 'idle' });
  const [mail, setMail] = useState<EmailState>({ kind: 'idle' });
  /** After Save as PDF: the status line says how to save; any share action replaces it. */
  const [pdfNote, setPdfNote] = useState(false);
  const [flash, setFlash] = useState(false);
  const [linkEmailed, setLinkEmailed] = useState(false);
  const canEmail = mode === 'live' && !!features?.email && !!features.share && !!session && !!email;
  const inputRef = useRef<HTMLInputElement>(null);
  const emailTriggerRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [del, setDel] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const settled = isReportSettled(report);
  const statusText = announcedText(pdfNote ? C.pdfHint : shareText(share), flash);
  const copyBusy = isCopyBusy(share);
  const emailStatus = getEmailStatus(mail, linkEmailed);
  const canShare = mode === 'live' && !!features?.share && !!session;

  // Clipboard refused (e.g. inside an iframe without clipboard-write): select the URL instead.
  useEffect(() => {
    if (share.kind === 'shared' && share.url && !share.copied) inputRef.current?.select();
  }, [share]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 2000);
    return () => clearTimeout(t);
  }, [flash]);

  const onCopy = async () => {
    if (!session) return;
    setPdfNote(false);
    if (share.kind === 'shared' && share.url) {
      setFlash(false);
      const copied = await copyToClipboard(share.url);
      setShare({ ...share, copied, error: undefined });
      setFlash(copied);
      return;
    }
    const prev = share.kind === 'shared' ? share : null;
    setFlash(false);
    setShare(prev ? { ...prev, busy: true, error: undefined } : { kind: 'busy' });
    try {
      const res = await createShare(session);
      const copied = await copyToClipboard(res.url);
      setShare({ kind: 'shared', url: res.url, expiresAt: res.expiresAt, copied });
      setFlash(copied);
    } catch (e) {
      setShare(prev ? { ...prev, busy: false, error: errorText(e) } : { kind: 'message', text: errorText(e) });
    }
  };

  const openDialog = (dialog: HTMLDialogElement | null, trigger: HTMLElement | null) => {
    if (!dialog) return;
    dialog.showModal();
    if (isEmbedded()) {
      dialog.style.top = `${(trigger?.getBoundingClientRect().bottom ?? 0) + 8}px`;
      dialog.style.bottom = 'auto';
      dialog.style.marginBlock = '0';
    }
  };

  const openEmail = () => {
    if (!dialogRef.current) return;
    setMail({ kind: 'open' });
    openDialog(dialogRef.current, emailTriggerRef.current);
  };

  const openDelete = () => {
    setDel({ busy: false });
    openDialog(deleteDialogRef.current, deleteTriggerRef.current);
  };

  const confirmDelete = async () => {
    if (!session) return;
    setDel({ busy: true });
    try {
      await deleteShare(session);
      setPdfNote(false);
      setDel({ busy: false });
      deleteDialogRef.current?.close();
      setShare({ kind: 'deleted', emailed: linkEmailed });
      setLinkEmailed(false);
      copyRef.current?.focus();
    } catch (e) {
      setDel({ busy: false, error: errorText(e) });
    }
  };

  const onSendEmail = async () => {
    if (!session || !email) return;
    setMail({ kind: 'sending' });
    try {
      const res = await emailReport(session, email);
      setMail({ kind: 'sent', already: false });
      setLinkEmailed(true);
      setShare((cur) => (cur.kind === 'shared' ? cur : { kind: 'shared', expiresAt: res.expiresAt, copied: false }));
      dialogRef.current?.close();
    } catch (e) {
      if (isAlreadySent(e)) {
        setMail({ kind: 'sent', already: true });
        setLinkEmailed(true);
        dialogRef.current?.close();
      } else {
        setMail({ kind: 'open', error: emailErrorText(e) });
      }
    }
  };

  return (
    <div class="oa-actions">
      <div class="oa-actions__row">
        <button
          type="button"
          class="oa-button oa-button--outline oa-button--small"
          aria-label={C.pdf}
          disabled={!settled}
          onClick={() => {
            setPdfNote(true);
            onPdf();
          }}
        >
          <Icon name="download" size={14} />
          {C.pdfShort}
        </button>
        {canShare && (
          <button
            ref={copyRef}
            type="button"
            class="oa-button oa-button--outline oa-button--small oa-button--copy"
            disabled={!settled || copyBusy}
            aria-busy={copyBusy}
            onClick={() => void onCopy()}
          >
            {flash ? (
              <>
                <span aria-hidden="true">✓ </span>
                {C.copied}
              </>
            ) : (
              <>
                <Icon name="link" size={14} />
                {C.copyLink}
              </>
            )}
          </button>
        )}
        {canEmail && (
          <EmailTrigger triggerRef={emailTriggerRef} settled={settled} sent={mail.kind === 'sent'} onOpen={openEmail} />
        )}
        <ActionsHint report={report} mode={mode} settled={settled} />
      </div>
      {share.kind === 'shared' && (
        <SharePanel
          share={share}
          maskedEmail={maskEmail(email ?? '')}
          emailed={linkEmailed}
          inputRef={inputRef}
          deleteRef={deleteTriggerRef}
          onDelete={openDelete}
        />
      )}
      {canEmail && (
        <ConfirmDialog
          id="oa-email-dialog"
          dialogRef={dialogRef}
          title={C.emailTitle}
          text={C.emailConfirm(maskEmail(email ?? ''))}
          confirmLabel={C.emailSend}
          busyLabel={C.emailSending}
          busy={mail.kind === 'sending'}
          error={mail.kind === 'open' ? mail.error : undefined}
          onConfirm={() => void onSendEmail()}
          onClose={() => {
            setMail((m) => (m.kind === 'sent' ? m : { kind: 'idle' }));
            emailTriggerRef.current?.focus();
          }}
        />
      )}
      {share.kind === 'shared' && (
        <ConfirmDialog
          id="oa-delete-dialog"
          dialogRef={deleteDialogRef}
          title={C.deleteTitle}
          text={C.deleteConfirm(linkEmailed)}
          confirmLabel={C.deleteLink}
          busyLabel={C.deleting}
          busy={del.busy}
          error={del.error}
          danger
          onConfirm={() => void confirmDelete()}
          onClose={() => (deleteTriggerRef.current ?? copyRef.current)?.focus()}
        />
      )}
      {canEmail && (
        <output class={`oa-actions__status oa-actions__status--email${emailStatus.modifier}`}>{emailStatus.text}</output>
      )}
      <output class={shareStatusClass(share, statusText)}>{statusText}</output>
    </div>
  );
};
