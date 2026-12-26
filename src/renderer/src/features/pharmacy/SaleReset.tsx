import { useState } from 'react';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import { Alert, Button, Dialog, DialogActions, DialogContent, Paper, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog, dialogActionsSx, dialogContentSx, dialogPaperProps, dialogSubmitBtnSx, FormDialogTitle } from '@/components/DialogUI';
import { softCardSx } from '@/components/TableUI';
import { SALE_RESET_WORD, type SaleResetInfo } from '@shared/pharmacy';
import { money, pharmacyCall, usePharmacyQuery } from './pharmacyApi';

const billsText = (n: number): string => `${n} ${n === 1 ? 'bill' : 'bills'}`;

function BackupPath({ path }: { path: string }): React.JSX.Element {
  return <Typography variant="body2" sx={{ userSelect: 'text', overflowWrap: 'anywhere' }}>{path}</Typography>;
}

/** The Pharmacy tab of the admin's settings: starts the sales from zero, after a backup. */
export function SaleReset(): React.JSX.Element {
  const qc = useQueryClient();
  const { data: info, error, refetch } = usePharmacyQuery('sales.resetInfo', undefined);
  /** The numbers the admin confirms: they do not change while the window is open. */
  const [asked, setAsked] = useState<SaleResetInfo | null>(null);
  const [word, setWord] = useState('');
  const reset = useMutation({
    mutationFn: (i: SaleResetInfo) => pharmacyCall('sales.reset', { word, bills: i.bills, total: i.total }),
    onSuccess: () => {
      setAsked(null);
      // Bills are also in the billing, the reports and the prescriptions.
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
    if (data) setAsked(data);
  };
  const confirm = (): void => {
    if (asked) reset.mutate(asked, { onSuccess: () => setDone(true) });
  };

  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5, maxWidth: 520 }}>
      <Typography fontWeight={700}>Reset sale data</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Deletes all bills and puts the medicines sold in the pharmacy back into the stock. A backup is saved first.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error.message}</Alert>}
      {!info && !error && <Skeleton variant="rounded" height={40} />}
      {info && (
        <Stack direction="row" spacing={2} alignItems="center">
          <Button
            variant="outlined" color="error" startIcon={<DeleteSweepOutlinedIcon />} disabled={info.bills === 0}
            onClick={() => void open()} sx={dialogSubmitBtnSx}
          >
            Reset sale data
          </Button>
          <Typography variant="body2" color="text.secondary">
            {info.bills > 0 ? `${billsText(info.bills)}, ${money(info.total)}` : 'No bills'}
          </Typography>
        </Stack>
      )}
      {info?.last && (
        <Stack sx={{ mt: 2, color: 'text.secondary' }}>
          <Typography variant="body2">
            Last reset {new Date(info.last.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
            {info.last.by && ` by ${info.last.by}`}: {billsText(info.last.bills)}. Backup:
          </Typography>
          <BackupPath path={info.last.backup} />
        </Stack>
      )}

      <ConfirmDialog
        open={asked !== null}
        title="Reset sale data"
        subtitle={asked && `${billsText(asked.bills)}, ${money(asked.total)}`}
        confirmLabel="Back up and reset"
        maxWidth="sm"
        loading={reset.isPending}
        onClose={() => !reset.isPending && setAsked(null)}
        onConfirm={confirm}
        message={
          <Stack spacing={2}>
            <Stack component="ul" spacing={0.75} sx={{ m: 0, pl: 2.5, typography: 'body2' }}>
              <li>All bills, returns and daily cash counts are deleted, on every PC of the clinic.</li>
              {asked && asked.oldBills > 0 && (
                <li>{asked.oldBills === asked.bills ? 'These bills are' : `${asked.oldBills} of these bills ${asked.oldBills === 1 ? 'is' : 'are'}`} from the old Billing page, which took nothing from the stock.</li>
              )}
              <li>The medicines sold in the pharmacy go back into the stock.</li>
              {asked && asked.labBills > 0 && <li>{billsText(asked.labBills)} with lab tests: the lab money stays, only the rest goes.</li>}
              <li>Products, suppliers, Stock In, patients and consultation money stay.</li>
              <li>If the backup fails, nothing is deleted.</li>
            </Stack>
            <TextField
              autoFocus fullWidth label={`Type ${SALE_RESET_WORD} to confirm`} value={word} disabled={reset.isPending} autoComplete="off"
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && confirm()}
            />
          </Stack>
        }
        error={reset.error && <Alert severity="error" sx={{ mt: 2 }}>{reset.error.message}</Alert>}
      />

      <Dialog open={done && Boolean(reset.data)} onClose={() => setDone(false)} fullWidth maxWidth="sm" PaperProps={dialogPaperProps}>
        <FormDialogTitle title="Sale data reset" subtitle={reset.data && `${billsText(reset.data.bills)} deleted, ${money(reset.data.total)}`} />
        <DialogContent sx={dialogContentSx}>
          <Typography variant="body2" color="text.secondary" gutterBottom>Backup saved here. Keep this file: it can bring the sales back.</Typography>
          <BackupPath path={reset.data?.backup ?? ''} />
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button variant="contained" onClick={() => setDone(false)} sx={dialogSubmitBtnSx}>Done</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
