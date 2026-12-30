import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, FormControlLabel, Paper, Stack, Switch, TableBody, TableCell,
  TableHead, TableRow, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import type { ClinicTest } from '@shared/clinicTests';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
} from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { chipSx, softCardSx, tableSx } from '@/components/TableUI';
import { FormNumber, FormText } from '@/features/pharmacy/FormFields';
import { money, num } from '@/features/pharmacy/pharmacyApi';
import { CardTable, EmptyRow, Figure, RowAction } from '@/features/pharmacy/PharmacyTable';
import { numberText, onSubmit, requiredText, useZodForm } from '@/features/pharmacy/zodForm';
import { testsCall, useTestsQuery } from './testsApi';

const schema = z.object({
  name: requiredText('Enter the name of the test.').max(80, 'Too long.'),
  price: numberText((n) => n > 0, 'Enter the price.'),
  isActive: z.boolean(),
});

function TestDialog({ test, onClose }: { test: ClinicTest | null; onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const form = useZodForm<z.infer<typeof schema>>(schema, {
    name: test?.name ?? '',
    price: test ? String(test.price) : '',
    isActive: test?.isActive ?? true,
  });
  const mutation = useMutation({
    mutationFn: (v: z.infer<typeof schema>) => testsCall('list.save', { id: test?.id, name: v.name, price: num(v.price), isActive: v.isActive }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['tests'] });
      onClose();
    },
    meta: { toast: 'Test saved', errorToast: false },
  });
  return (
    <Dialog open onClose={() => !mutation.isPending && onClose()} fullWidth maxWidth="xs" PaperProps={dialogPaperProps}>
      <FormDialogTitle icon={<MonitorHeartOutlinedIcon />} title={test ? 'Edit test' : 'Add test'} subtitle="A new price counts for new tokens only." />
      <Box component="form" noValidate onSubmit={onSubmit(form, (v) => mutation.mutate(v))} sx={dialogFormSx}>
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.error && <Alert severity="error">{mutation.error.message}</Alert>}
            <FormText control={form.control} name="name" label="Test name" placeholder="Ultrasound" autoFocus fullWidth />
            <FormNumber control={form.control} name="price" label="Price" money fullWidth />
            <FormControlLabel
              control={<Switch checked={form.watch('isActive')} onChange={(_, on) => form.setValue('isActive', on)} />}
              label="Offered at the desk"
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending}>Save test</SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** The Tests tab of the admin's settings: what the desk can give a test token for. */
export function TestListSettings(): React.JSX.Element {
  const { data: tests, error } = useTestsQuery('list.get', undefined);
  const [editing, setEditing] = useState<ClinicTest | 'new' | null>(null);
  return (
    <Paper elevation={0} sx={{ ...softCardSx, p: 2.5, maxWidth: 720 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} sx={{ mb: 1.5 }}>
        <Box>
          <Typography fontWeight={700}>Tests done in the clinic</Typography>
          <Typography variant="body2" color="text.secondary">The desk takes the fee for these and prints a test token.</Typography>
        </Box>
        <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => setEditing('new')} sx={{ borderRadius: 2, fontWeight: 700, whiteSpace: 'nowrap' }}>
          Add test
        </Button>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error.message}</Alert>}
      <CardTable>
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Test</TableCell>
            <TableCell align="right">Price</TableCell>
            <TableCell>Status</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {!tests && !error && <TableRowsSkeleton cols={4} rows={2} />}
          {tests?.length === 0 && <EmptyRow cols={4}>No tests yet. Add the ones the clinic does, such as ECG and Ultrasound.</EmptyRow>}
          {tests?.map((t) => (
            <TableRow key={t.id} sx={tableSx.row}>
              <TableCell><Typography fontSize={13.5} fontWeight={600}>{t.name}</Typography></TableCell>
              <TableCell align="right"><Figure value={money(t.price)} /></TableCell>
              <TableCell><Chip size="small" color={t.isActive ? 'success' : 'default'} label={t.isActive ? 'ON' : 'OFF'} sx={chipSx} /></TableCell>
              <TableCell align="right"><RowAction label={`Edit ${t.name}`} icon={<EditOutlinedIcon />} onClick={() => setEditing(t)} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </CardTable>
      {editing && <TestDialog test={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Paper>
  );
}
