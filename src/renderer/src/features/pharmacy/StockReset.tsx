import { useState } from 'react';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, Paper, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog, dialogActionsSx, dialogContentSx, dialogPaperProps, dialogSubmitBtnSx, FormDialogTitle } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { STOCK_RESET_WORD, type StockResetInfo } from '@shared/pharmacy';
import { money, pharmacyCall, usePharmacyQuery } from './pharmacyApi';
import { BackupPath } from './SaleReset';

const purchasesText = (n: number): string => `${n} Stock In ${n === 1 ? 'bill' : 'bills'}`;
const batchesText = (n: number): string => `${n} ${n === 1 ? 'batch' : 'batches'}`;

/** The Pharmacy tab of the admin's settings: sets the whole stock to 0, after a backup. */
export function StockReset(): React.JSX.Element {
  const qc = useQueryClient();
  const { data: info, error, refetch } = usePharmacyQuery('stock.resetInfo', undefined);
  /** The numbers the admin confirms: they do not change while the window is open. */
  const [asked, setAsked] = useState<StockResetInfo | null>(null);
  const [word, setWord] = useState('');
  const [withPurchases, setWithPurchases] = useState(false);
  const reset = useMutation({
    mutationFn: (i: StockResetInfo) => pharmacyCall('stock.reset', {
      word, batches: i.batches, value: i.value, ...(withPurchases ? { purchases: { count: i.purchases, owed: i.owed } } : {}),
    }),
    onSuccess: () => {
      setAsked(null);
      return qc.invalidateQueries();
    },
    onError: () => refetch(),
    meta: { errorToast: false },
  });
  const [done, setDone] = useState(false);

  const open = async (): Promise<void> => {
    reset.reset();
    setWord('');
    const { data } = await refetch();
    if (!data) return;
    // With the stock at 0 already, only the bills are left to take away.
    setWithPurchases(data.batches === 0);
    setAsked(data);
  };
  const confirm = (): void => {
    if (asked) reset.mutate(asked, { onSuccess: () => setDone(true) });
  };

  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5 }}>
      <Typography fontWeight={700}>Reset stock</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Sets the stock of all medicines to 0. Stock In and supplier accounts can go too. A backup is saved first.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error.message}</Alert>}
      {!info && !error && <Skeleton variant="rounded" height={40} />}
      {info && (
        <Stack direction="row" spacing={2} alignItems="center">
          <Button
            variant="outlined" color="error" startIcon={<DeleteSweepOutlinedIcon />} disabled={info.batches === 0 && info.purchases === 0 && info.owed === 0}
            onClick={() => void open()} sx={dialogSubmitBtnSx}
          >
            Reset stock
          </Button>
          <Typography variant="body2" color="text.secondary">
            {info.batches > 0 ? `${batchesText(info.batches)}, ${money(info.value)}` : 'The stock is already 0'}
            {info.purchases > 0 && `, ${purchasesText(info.purchases)}`}
          </Typography>
        </Stack>
      )}
      {info?.last && (
        <Stack sx={{ mt: 2, color: 'text.secondary' }}>
          <Typography variant="body2">
            Last reset {new Date(info.last.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
            {info.last.by && ` by ${info.last.by}`}: {batchesText(info.last.batches)}. Backup:
          </Typography>
          <BackupPath path={info.last.backup} />
        </Stack>
      )}

      <ConfirmDialog
        open={asked !== null}
        title="Reset stock"
        subtitle={asked && (asked.batches > 0 ? `${batchesText(asked.batches)}, ${money(asked.value)}` : 'The stock is already 0')}
        confirmLabel="Back up and reset"
        maxWidth="sm"
        loading={reset.isPending}
        onClose={() => !reset.isPending && setAsked(null)}
        onConfirm={confirm}
        message={
          <Stack spacing={2}>
            <Stack component="ul" spacing={0.75} sx={{ m: 0, pl: 2.5, typography: 'body2' }}>
              <li>The stock of every batch becomes 0, on every PC of the clinic.</li>
              <li>The reports do not count it as a loss.</li>
              {withPurchases ? (
                <>
                  <li>Stock In becomes empty: its bills and the goods sent back are deleted.</li>
                  <li>Supplier accounts start from 0: what you owe, payments and opening balances are deleted, also from Daily Cash.</li>
                  <li>Products, prices, sale bills and supplier names stay.</li>
                </>
              ) : (
                <li>Products, prices, bills, Stock In, suppliers and what you owe them stay.</li>
              )}
              <li>If the backup fails, nothing is changed.</li>
            </Stack>
            {asked && (asked.purchases > 0 || asked.owed !== 0) && (
              <FormControlLabel
                control={<Checkbox checked={withPurchases} disabled={asked.batches === 0 || reset.isPending} onChange={(e) => setWithPurchases(e.target.checked)} />}
                label={`Also delete ${purchasesText(asked.purchases)} and supplier accounts (you owe ${money(asked.owed)})`}
              />
            )}
            <TextField
              autoFocus fullWidth label={`Type ${STOCK_RESET_WORD} to confirm`} value={word} disabled={reset.isPending} autoComplete="off"
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && confirm()}
            />
          </Stack>
        }
        error={reset.error && <Alert severity="error" sx={{ mt: 2 }}>{reset.error.message}</Alert>}
      />

      <Dialog open={done && Boolean(reset.data)} onClose={() => setDone(false)} fullWidth maxWidth="sm" PaperProps={dialogPaperProps}>
        <FormDialogTitle title="Stock reset" subtitle={reset.data && [
          reset.data.batches > 0 && `${batchesText(reset.data.batches)} set to 0, ${money(reset.data.value)}`,
          reset.data.purchases > 0 && `${purchasesText(reset.data.purchases)} deleted`,
        ].filter(Boolean).join('. ')} />
        <DialogContent sx={dialogContentSx}>
          <Typography variant="body2" color="text.secondary" gutterBottom>Backup saved here. Keep this file: it can bring the stock back. Enter the new stock in Stock In.</Typography>
          <BackupPath path={reset.data?.backup ?? ''} />
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button variant="contained" onClick={() => setDone(false)} sx={dialogSubmitBtnSx}>Done</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
