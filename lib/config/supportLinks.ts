/** Link tel: / wa.me. Nessun invio automatico. */

export function buildSupportLinks(input: {
  staging: boolean;
  orderLabel: string;
  publicPhoneHref: string;
  publicWhatsappDigits: string | null;
  stagingPhoneE164?: string;
  stagingWhatsappDigits?: string;
}) {
  const stagingPhone = input.stagingPhoneE164 ?? '+390000000000';
  const stagingDigits = input.stagingWhatsappDigits ?? '390000000000';
  const phoneHref = input.staging ? `tel:${stagingPhone}` : input.publicPhoneHref;
  const digits = input.staging ? stagingDigits : input.publicWhatsappDigits;
  if (!digits) return { phoneHref, whatsappHref: null as string | null };
  const text = input.staging
    ? `STAGING ordine finto ${input.orderLabel}. Non rispondere.`
    : `Ciao, ho una domanda sull'ordine ${input.orderLabel}`;
  return {
    phoneHref,
    whatsappHref: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`,
  };
}
