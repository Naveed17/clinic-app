import { StyleSheet } from '@react-pdf/renderer';
import { useEffect, useState } from 'react';
import { POS_PAPER, POS_RECEIPT } from '@shared/invoicePaper';

/** The clinic's details at the top of a token slip, and how dark its text is. */
export interface SlipClinic {
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  tokenSlipContrast: string;
}

/** Follows the settings, so an open slip changes with them. Null while loading. */
export function useSlipClinic(): SlipClinic | null {
  const [clinic, setClinic] = useState<SlipClinic | null>(null);
  useEffect(() => {
    const refresh = (): void => {
      void window.clinic?.settings.get().then((s) => setClinic({
        clinicName: s.clinicName ?? '',
        clinicAddress: s.clinicAddress ?? '',
        clinicPhone: s.clinicPhone ?? '',
        tokenSlipContrast: localStorage.getItem('careflow_token_slip_contrast') || s.tokenSlipContrast || 'gray-900',
      }));
    };
    refresh();
    window.addEventListener('careflow-settings-changed', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('careflow-settings-changed', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  return clinic;
}

export const slipClinicKey = (c: SlipClinic | null): string =>
  c ? [c.clinicName, c.clinicAddress, c.clinicPhone, c.tokenSlipContrast].join('|') : '';

export const slipStyles = StyleSheet.create({
  page: {
    backgroundColor: '#fff',
    color: POS_RECEIPT.ink,
    paddingTop: POS_PAPER.pdfPaddingTop,
    paddingBottom: POS_PAPER.pdfPaddingBottom,
    paddingLeft: POS_PAPER.pdfPaddingLeft,
    paddingRight: POS_PAPER.pdfPaddingRight,
    fontFamily: POS_PAPER.pdfFontFamily,
  },
  logo: { width: 36, height: 36, alignSelf: 'center', marginBottom: 6 },
  shopName: { fontSize: 14, fontWeight: 'bold', textAlign: 'center', marginBottom: 2, color: '#000' },
  shopSub: { fontSize: 10, textAlign: 'center', marginBottom: 1 },
  stars: { fontSize: 9, textAlign: 'center', color: '#000', marginVertical: 5 },
  title: { fontSize: 11, fontWeight: 'bold', textAlign: 'center', marginVertical: 2, letterSpacing: 1, color: '#000' },
  tokenBox: { borderWidth: 2, borderColor: '#000', marginVertical: 8, paddingVertical: 8, alignItems: 'center' },
  tokenLabel: { fontSize: 9, letterSpacing: 2, color: '#000', fontWeight: 'bold' },
  tokenNum: { fontSize: 48, fontWeight: 'bold', lineHeight: 1, letterSpacing: 3, color: '#000' },
  row: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  lbl: { fontSize: 10, color: '#000', fontWeight: 'bold', flexShrink: 0 },
  val: { fontSize: 10, textAlign: 'right', flex: 1, marginLeft: 8 },
  valDark: { fontSize: 10, color: '#000000', fontWeight: 'bold', textAlign: 'right', flex: 1, marginLeft: 8 },
  footer: { fontSize: 9, textAlign: 'center', marginTop: 10 },
  brand: { fontSize: 8, color: '#000', textAlign: 'center', marginTop: 8, fontWeight: 'bold', letterSpacing: 0.5 },
});
