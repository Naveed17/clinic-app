import { Alert, Button, Dialog, DialogActions, DialogContent, Stack, Typography } from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import {
  ConfirmDialog, FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import type { SaleShortage } from '@shared/pharmacy';
import { money } from './pharmacyApi';

export function ShortageDialog({
  short, loading, onConfirm, onClose,
}: { short: SaleShortage[]; loading: boolean; onConfirm: () => void; onClose: () => void }): React.JSX.Element {
  return (
    <ConfirmDialog
      open
      title="Not enough in stock"
      message={
        <Stack spacing={1}>
          {short.map((s) => (
            <Typography key={s.medicineId}>
              <strong>{s.name}</strong>: {s.available} {s.unit} left, {s.wanted} on the bill.
            </Typography>
          ))}
          <Typography color="text.secondary" variant="body2">
            If you sell anyway, the stock will show a minus until it is corrected. Expired medicines are not counted here.
          </Typography>
        </Stack>
      }
      confirmLabel="Sell anyway"
      cancelLabel="Change the bill"
      loading={loading}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

export interface SavedBill {
  id: string;
  invoiceNumber: string;
  total: number;
  change: number;
}

/** After a sale. The receipt is already on its way to the printer. */
export function SavedDialog({
  bill, printing, error, onPrint, onClose,
}: { bill: SavedBill; printing: boolean; error?: string; onPrint: () => void; onClose: () => void }): React.JSX.Element {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle title="Order confirmed" subtitle={bill.invoiceNumber} />
      <DialogContent sx={dialogContentSx}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>The bill is saved but was not printed: {error}</Alert>}
        <Typography variant="h5" fontWeight={800}>{money(bill.total)} paid</Typography>
        {bill.change > 0 && <Typography variant="h6" color="warning.main">Give back {money(bill.change)}</Typography>}
        {!error && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {printing ? 'Printing the receipt…' : 'The receipt was sent to the printer.'}
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button disabled={printing} startIcon={<PrintOutlinedIcon />} onClick={onPrint} sx={dialogCancelBtnSx}>Print again</Button>
        <SubmitButton autoFocus onClick={onClose}>New bill</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
