import { ButtonBase, Popover, Stack, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { money } from './pharmacyApi';
import { Figure, NameCell, RowAction } from './PharmacyTable';
import type { Draft, HeldBill } from './posDraft';

const whenOf = (iso: string): string => {
  const at = new Date(iso);
  const time = { hour: '2-digit', minute: '2-digit' } as const;
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString('en-GB', today ? time : { day: 'numeric', month: 'short', ...time });
};
const nameOf = ({ patient }: Draft): string => [patient?.firstName, patient?.lastName].filter(Boolean).join(' ') || 'No patient yet';

/** The bills on hold. Opening one puts the bill on the screen on hold in its place. */
export function HeldBills({
  anchor, held, totalOf, onOpen, onRemove, onClose,
}: {
  anchor: HTMLElement | null;
  held: HeldBill[];
  totalOf: (draft: Draft) => number;
  onOpen: (bill: HeldBill) => void;
  onRemove: (bill: HeldBill) => void;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Popover
      open={Boolean(anchor) && held.length > 0} anchorEl={anchor} onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { sx: { mt: 1, p: 1, width: 380, maxWidth: '100%', maxHeight: 420, borderRadius: 2 } } }}
    >
      <Typography fontWeight={700} fontSize={14} sx={{ px: 1, py: 0.75 }}>Bills on hold</Typography>
      {held.map((h) => (
        <Stack key={h.draft.id} direction="row" alignItems="center" spacing={1} sx={{ pr: 1 }}>
          <ButtonBase
            onClick={() => onOpen(h)}
            sx={{ flex: 1, minWidth: 0, p: 1, borderRadius: 1.5, justifyContent: 'space-between', textAlign: 'left', '&:hover, &:focus-visible': { bgcolor: 'action.hover' } }}
          >
            <NameCell wrap name={nameOf(h.draft)} sub={`${h.draft.lines.length} ${h.draft.lines.length === 1 ? 'item' : 'items'} · ${whenOf(h.at)}`} />
            <Figure value={money(totalOf(h.draft))} />
          </ButtonBase>
          <RowAction label="Remove" danger icon={<DeleteOutlineIcon />} onClick={() => onRemove(h)} />
        </Stack>
      ))}
    </Popover>
  );
}
