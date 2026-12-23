import { useState } from 'react';
import { Alert, Box, Button, Chip, MenuItem, TextField, Typography } from '@mui/material';
import { DoctorAvatar } from '@/components/DoctorAvatar';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TableRow, chipSx, tableSx,
} from '@/components/TableUI';
import { EmptyRow, NameCell } from './PharmacyTable';
import type { PrescriptionItem } from '@shared/pharmacy';
import { todayYmd, usePharmacyQuery } from './pharmacyApi';

type Show = 'PENDING' | 'DISPENSED' | 'all';

/** The day's prescriptions. Used by the Prescriptions page and inside the POS. */
export function PrescriptionTable({
  onBill,
  onOpenBill,
}: {
  onBill: (rx: PrescriptionItem) => void;
  onOpenBill: (invoiceId: string) => void;
}): React.JSX.Element {
  const [date, setDate] = useState(todayYmd);
  const [show, setShow] = useState<Show>('PENDING');
  const [search, setSearch] = useState('');
  const { data = [], isLoading, isFetching, error } = usePharmacyQuery('pos.prescriptions', { date });
  const q = search.trim().toLowerCase();
  const rows = data.filter(
    (p) =>
      (show === 'all' || p.pharmacyStatus === show) &&
      [p.patientName, p.patientMrNumber, p.doctorName, String(p.tokenNumber)].some((v) => v?.toLowerCase().includes(q)),
  );

  return (
    <TablePageShell
      title="Doctor's prescriptions"
      subtitle="What the doctors wrote for today's patients. Make bill puts those medicines on a new bill."
      toolbar={
        <>
          <SearchField value={search} onChange={setSearch} placeholder="Search patient, doctor or token" sx={{ flex: 1, maxWidth: 340 }} />
          <TextField
            size="small" type="date" label="Date" value={date}
            onChange={(e) => setDate(e.target.value || todayYmd())}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayYmd() } }}
          />
          <TextField select size="small" label="Show" value={show} sx={{ minWidth: 150 }} onChange={(e) => setShow(e.target.value as Show)}>
            <MenuItem value="PENDING">Waiting</MenuItem>
            <MenuItem value="DISPENSED">Given</MenuItem>
            <MenuItem value="all">All</MenuItem>
          </TextField>
        </>
      }
      error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
      fetching={isFetching && !isLoading}
    >
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Token</TableCell>
          <TableCell>Patient</TableCell>
          <TableCell>Doctor</TableCell>
          <TableCell>Medicines</TableCell>
          <TableCell>Status</TableCell>
          <TableCell align="right">Actions</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {isLoading ? (
          <TableRowsSkeleton cols={6} rows={4} />
        ) : rows.length === 0 ? (
          <EmptyRow cols={6}>
              {data.length === 0 ? 'No prescriptions on this day.' : show === 'PENDING' ? 'No prescription is waiting.' : 'No prescriptions found.'}
          </EmptyRow>
        ) : (
          rows.map((p) => (
            <TableRow key={p.prescriptionId} sx={tableSx.row}>
              <TableCell>
                <Chip label={`#${String(p.tokenNumber).padStart(3, '0')}`} size="small" color="primary" variant="outlined" sx={{ fontWeight: 700, fontFamily: 'monospace' }} />
              </TableCell>
              <TableCell><NameCell name={p.patientName} sub={p.patientMrNumber} /></TableCell>
              <TableCell>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, whiteSpace: 'nowrap' }}>
                  <DoctorAvatar name={p.doctorName} size={34} />
                  <Typography fontSize={13.5} fontWeight={500}>{p.doctorName}</Typography>
                </Box>
              </TableCell>
              <TableCell>
                {p.medicines.filter((m) => m.name?.trim()).map((m, i) => (
                  <Typography key={i} fontSize={13}>
                    {m.name}
                    <Typography component="span" fontSize={11.5} color="text.secondary"> {[m.dosage, m.duration].filter(Boolean).join(' · ')}</Typography>
                  </Typography>
                ))}
              </TableCell>
              <TableCell>
                <Chip size="small" sx={chipSx} color={p.pharmacyStatus === 'DISPENSED' ? 'success' : 'warning'} label={p.pharmacyStatus === 'DISPENSED' ? 'Given' : 'Waiting'} />
              </TableCell>
              <TableCell align="right">
                {p.pharmacyStatus === 'PENDING' ? (
                  <Button size="small" variant="contained" sx={{ whiteSpace: 'nowrap' }} onClick={() => onBill(p)}>Make bill</Button>
                ) : (
                  p.invoiceId && <Button size="small" sx={{ whiteSpace: 'nowrap' }} onClick={() => onOpenBill(p.invoiceId ?? '')}>View bill</Button>
                )}
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </TablePageShell>
  );
}
