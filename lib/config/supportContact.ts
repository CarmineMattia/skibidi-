import { isStagingDeployment, type RuntimeEnvInput } from '@/lib/config/runtimeEnv';
import { buildSupportLinks } from '@/lib/config/supportLinks';
import { BRAND } from '@/lib/data/brand';

/** Numero non assegnato: un tap su staging non raggiunge la pizzeria vera. */
export const STAGING_PHONE_E164 = '+390000000000';
export const STAGING_WHATSAPP_DIGITS = '390000000000';

export function supportContactLinks(orderLabel: string, input?: RuntimeEnvInput) {
  return buildSupportLinks({
    staging: isStagingDeployment(input),
    orderLabel,
    publicPhoneHref: BRAND.phoneHref,
    publicWhatsappDigits: BRAND.whatsapp,
    stagingPhoneE164: STAGING_PHONE_E164,
    stagingWhatsappDigits: STAGING_WHATSAPP_DIGITS,
  });
}
