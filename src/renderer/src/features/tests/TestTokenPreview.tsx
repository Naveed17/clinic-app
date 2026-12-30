import { Text, View } from '@react-pdf/renderer';
import { useMemo } from 'react';
import { testTokenNumber, type TestTokenRow } from '@shared/clinicTests';
import { resolveTokenSlipShade } from '@shared/invoicePaper';
import { SlipDocument, SlipPreviewDialog } from '@/features/tokens/SlipPreview';
import { slipClinicKey, slipStyles, useSlipClinic, type SlipClinic } from '@/features/tokens/slipClinic';
import { useClinicBrandLogo } from '@/utils/clinicBrandLogo';
import { printTestTokenSlip, testSlipRows } from '@/utils/printTestTokenSlip';

/** Rows that fit on the paper of a doctor's token, and the room each further one takes. */
const ROWS_THAT_FIT = 10;
const ROW_HEIGHT = 28;

function TestSlipDocument({ token, clinic, logoSrc }: { token: TestTokenRow; clinic: SlipClinic; logoSrc: string }): React.JSX.Element {
  const shade = resolveTokenSlipShade(clinic.tokenSlipContrast);
  const rows = testSlipRows(token);
  return (
    <SlipDocument
      title="TEST TOKEN" number={testTokenNumber(token.tokenNumber)} clinic={clinic} logoSrc={logoSrc} shade={shade}
      extraHeight={Math.max(0, rows.length - ROWS_THAT_FIT) * ROW_HEIGHT}
    >
      {rows.map(([label, value], i) => (
        <View key={i} style={slipStyles.row}>
          <Text style={[slipStyles.lbl, { maxWidth: '68%' }]}>{label}</Text>
          <Text style={[slipStyles.val, { color: shade.hex, fontWeight: shade.pdfWeight }]}>{value}</Text>
        </View>
      ))}
    </SlipDocument>
  );
}

/** The slip of a test token on screen, printed from there, like the one of a doctor's token. */
export function TestTokenPreview({ token, onClose, autoPrint }: {
  token: TestTokenRow;
  onClose: () => void;
  /** A token just issued is printed at once. */
  autoPrint?: boolean;
}): React.JSX.Element {
  const logoSrc = useClinicBrandLogo();
  const clinic = useSlipClinic();
  const pdfDocument = useMemo(
    () => clinic && <TestSlipDocument token={token} clinic={clinic} logoSrc={logoSrc} />,
    [token, clinic, logoSrc],
  );
  return (
    <SlipPreviewDialog
      title="Test Token Slip PDF" documentKey={[token.id, token.status, token.refunded, slipClinicKey(clinic), logoSrc].join('|')}
      pdfDocument={pdfDocument} onPrint={() => printTestTokenSlip(token)} onClose={onClose} autoPrint={autoPrint}
    />
  );
}
