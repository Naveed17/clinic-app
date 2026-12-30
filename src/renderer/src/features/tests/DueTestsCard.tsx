import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import { Alert, Box, Button, Paper, Stack, TableBody, TableCell, TableRow, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { DueTests } from '@shared/clinicTests';
import { ConfirmDialog } from '@/components/DialogUI';
import { softCardSx, tableSx } from '@/components/TableUI';
import { money } from '@/features/pharmacy/pharmacyApi';
import { CardTable, Figure, RowAction } from '@/features/pharmacy/PharmacyTable';
import { testsCall, useTestsQuery } from './testsApi';

const sentText = (iso: string): string => {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
};

/** Patients a doctor sent for a test who have not paid yet. Nothing is shown when there are none. */
export function DueTestsCard({ onTakeFee }: { onTakeFee: (due: DueTests) => void }): React.JSX.Element | null {
  const qc = useQueryClient();
  const { data: due = [], error } = useTestsQuery('requests.due', undefined);
  const [removing, setRemoving] = useState<DueTests | null>(null);
  const remove = useMutation({
    mutationFn: (d: DueTests) => testsCall('requests.remove', { ids: d.items.map((i) => i.id) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['tests'] });
      setRemoving(null);
    },
    meta: { toast: 'Removed from the list', errorToast: false },
  });
  if (error) return <Alert severity="error">{error.message}</Alert>;
  if (due.length === 0) return null;
  return (
    <Paper elevation={0} sx={{ ...softCardSx, px: 2, py: 1.5, borderLeft: '4px solid', borderLeftColor: 'warning.main' }}>
      <Typography fontWeight={800} sx={{ px: 0.5 }}>Fee due ({due.length})</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ px: 0.5 }}>Sent by a doctor. Take the fee to give the test token.</Typography>
      <CardTable sx={{ maxHeight: 280 }}>
        <TableBody>
          {due.map((d) => {
            const offered = d.items.filter((i) => i.price !== null);
            return (
              <TableRow key={`${d.patient.id} ${d.doctorId}`} sx={tableSx.row}>
                <TableCell><Figure value={d.patient.name} sub={[d.patient.mrNumber, d.patient.phone].filter(Boolean).join(' · ')} /></TableCell>
                <TableCell>{d.items.map((i) => (i.price === null ? `${i.name} (off)` : i.name)).join(' + ')}</TableCell>
                <TableCell><Figure value={d.doctorName} sub={sentText(d.sentAt)} /></TableCell>
                <TableCell align="right"><Figure value={money(offered.reduce((sum, i) => sum + (i.price ?? 0), 0))} /></TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center">
                    <Button size="small" variant="contained" disabled={offered.length === 0} onClick={() => onTakeFee(d)} sx={{ borderRadius: 2, fontWeight: 700, whiteSpace: 'nowrap' }}>
                      Take fee
                    </Button>
                    <RowAction label="Remove" danger icon={<CloseOutlinedIcon />} onClick={() => { remove.reset(); setRemoving(d); }} />
                  </Stack>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </CardTable>
      <ConfirmDialog
        open={removing !== null}
        title="Remove from the list?"
        message={removing ? `${removing.patient.name} will not have: ${removing.items.map((i) => i.name).join(' + ')}. The doctor sees it as removed.` : ''}
        confirmLabel="Remove"
        loading={remove.isPending}
        error={remove.error && <Box sx={{ mt: 2 }}><Alert severity="error">{remove.error.message}</Alert></Box>}
        onConfirm={() => removing && remove.mutate(removing)}
        onClose={() => !remove.isPending && setRemoving(null)}
      />
    </Paper>
  );
}
