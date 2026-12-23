import { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, Stack, Typography } from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import {
  ConfirmDialog, FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { invoicesService } from '@/services/invoices.service';
import { printInvoiceReceipt } from '@/utils/printInvoiceReceipt';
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

export function SavedDialog({ bill, onClose }: { bill: SavedBill; onClose: () => void }): React.JSX.Element {
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  async function print(): Promise<void> {
    setPrinting(true);
    setError('');
    try {
      const invoice = await invoicesService.get(bill.id);
      if (!invoice) throw new Error('The bill could not be opened.');
      await printInvoiceReceipt(invoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Print failed');
    } finally {
      setPrinting(false);
    }
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle title="Bill saved" subtitle={bill.invoiceNumber} />
      <DialogContent sx={dialogContentSx}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error} The bill is saved: print it again here or from Bills & Returns.</Alert>}
        <Typography variant="h5" fontWeight={800}>{money(bill.total)} paid</Typography>
        {bill.change > 0 && <Typography variant="h6" color="warning.main">Give back {money(bill.change)}</Typography>}
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} sx={dialogCancelBtnSx}>New bill</Button>
        <SubmitButton autoFocus loading={printing} startIcon={<PrintOutlinedIcon />} onClick={() => void print()}>Print receipt</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
