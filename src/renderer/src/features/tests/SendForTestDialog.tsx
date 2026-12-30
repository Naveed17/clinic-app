import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, FormControlLabel, Stack, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { TEST_REQUEST_DAYS, testTokenNumber, type TestRequest } from '@shared/clinicTests';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { chipSx } from '@/components/TableUI';
import { useAuth } from '@/features/auth/AuthContext';
import { money } from '@/features/pharmacy/pharmacyApi';
import { RowAction } from '@/features/pharmacy/PharmacyTable';
import { testsCall, useTestsQuery } from './testsApi';

function RequestChip({ request: r }: { request: TestRequest }): React.JSX.Element {
  if (r.status === 'DONE') return <Chip size="small" color="success" label={r.tokenNumber ? `PAID ${testTokenNumber(r.tokenNumber)}` : 'PAID'} sx={chipSx} />;
  if (r.status === 'REMOVED') return <Chip size="small" label="REMOVED" sx={chipSx} />;
  return <Chip size="small" color="warning" label="FEE DUE" sx={chipSx} />;
}

/** The doctor asks for tests of the clinic's own list. The desk then takes the fee and gives the token. */
export function SendForTestDialog({
  patientId, patientName, onClose,
}: { patientId: string; patientName: string; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [chosen, setChosen] = useState<string[]>([]);
  const { data: list, error: listError } = useTestsQuery('list.get', undefined);
  const { data: requests = [], error: requestsError } = useTestsQuery('requests.forPatient', { patientId });
  const tests = (list ?? []).filter((t) => t.isActive);
  const isDue = (testId: string): boolean => requests.some((r) => r.testId === testId && r.status === 'PENDING');
  const reload = (): Promise<void> => qc.invalidateQueries({ queryKey: ['tests'] });

  const send = useMutation({
    mutationFn: () => testsCall('requests.create', { patientId, testIds: chosen }),
    onSuccess: async () => {
      await reload();
      onClose();
    },
    onError: reload,
    meta: { toast: 'Sent to the desk', errorToast: false },
  });
  const remove = useMutation({
    mutationFn: (id: string) => testsCall('requests.remove', { ids: [id] }),
    onSettled: reload,
    meta: { toast: 'Test removed', errorToast: false },
  });
  const problem = listError ?? requestsError ?? send.error ?? remove.error;

  return (
    <Dialog open onClose={() => !send.isPending && onClose()} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<MonitorHeartOutlinedIcon />} title="Send for test" subtitle={`${patientName} — the desk takes the fee and gives a test token.`} />
      <DialogContent sx={dialogContentSx}>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {problem && <Alert severity="error">{problem.message}</Alert>}
          {list && tests.length === 0 && <Alert severity="info">No tests to choose yet. The admin adds them in Settings, Tests.</Alert>}
          <Box>
            {tests.map((t) => (
              <Box key={t.id} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <FormControlLabel
                  label={t.name}
                  disabled={isDue(t.id)}
                  control={
                    <Checkbox
                      checked={chosen.includes(t.id)}
                      onChange={(_, on) => setChosen(on ? [...chosen, t.id] : chosen.filter((id) => id !== t.id))}
                    />
                  }
                />
                <Typography fontSize={13.5} fontWeight={700} color="text.secondary">{isDue(t.id) ? 'Already sent' : money(t.price)}</Typography>
              </Box>
            ))}
          </Box>
          {requests.length > 0 && (
            <Box>
              <Typography variant="body2" fontWeight={700} sx={{ mb: 1 }}>Last {TEST_REQUEST_DAYS} days</Typography>
              <Stack spacing={1}>
                {requests.map((r) => (
                  <Stack key={r.id} direction="row" alignItems="center" spacing={1} sx={{ minHeight: 32 }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography fontSize={13.5} fontWeight={600} noWrap>{r.name}</Typography>
                      <Typography fontSize={11.5} color="text.secondary">
                        {new Date(r.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </Typography>
                    </Box>
                    <RequestChip request={r} />
                    {r.status === 'PENDING' && r.doctorId === user?.id && (
                      <RowAction label={`Remove ${r.name}`} danger icon={<CloseOutlinedIcon />} disabled={remove.isPending} onClick={() => remove.mutate(r.id)} />
                    )}
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={send.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
        <SubmitButton disabled={chosen.length === 0} loading={send.isPending} onClick={() => send.mutate()}>Send to desk</SubmitButton>
      </DialogActions>
    </Dialog>
  );
}
