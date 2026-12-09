import { bookingUrl, CTA } from '../../shared/services.js';
import { track } from '../api.js';
import { COPY } from '../content/copy.js';
import { ExternalLink } from './ui.js';

export const EmailUsedAlert = ({ message }: { message: string }) => (
  <div class="oa-alert oa-alert--info" role="alert">
    <p>{message}</p>
    <div class="oa-alert__actions">
      <ExternalLink class="oa-button oa-button--primary" href={bookingUrl('blocked')} onClick={() => track('cta_click', 'blocked')}>
        {CTA.consultation.label}
      </ExternalLink>
      <ExternalLink class="oa-alert__link" href={CTA.contact.url}>
        {COPY.form.emailUsedContact}
      </ExternalLink>
    </div>
  </div>
);
