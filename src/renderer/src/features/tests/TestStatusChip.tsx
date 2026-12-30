import { Chip } from '@mui/material';
import { testFeeHeld, type TestTokenRow } from '@shared/clinicTests';
import { chipSx } from '@/components/TableUI';

export function TestStatusChip({ token }: { token: TestTokenRow }): React.JSX.Element {
  if (token.status === 'CANCELLED') return <Chip size="small" label="CANCELLED" sx={chipSx} />;
  if (token.refunded > 0) return <Chip size="small" color="warning" label={testFeeHeld(token) > 0 ? 'PART REFUNDED' : 'REFUNDED'} sx={chipSx} />;
  return <Chip size="small" color="success" label="PAID" sx={chipSx} />;
}
